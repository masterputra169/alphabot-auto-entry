import { BudgetExhaustedError, type AlphabotClient } from '../api/client.js';
import { getRaffleWithRequirements, searchRaffles } from '../api/raffles.js';
import type { RaffleForList } from '../api/types.js';
import type { AppConfig } from '../config.js';
import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { LlmResearchClient } from './llm-client.js';
import {
  aggregateProjectSignals, normalizeProjectName, scoreProject, signalsFromSingleRaffle,
} from './scoring.js';
import type { ResearchStore } from './store.js';
import type { SecurityAndPulseClient } from './security-and-pulse.js';
import type { ProjectSignals, ResearchReport, ResearchTrigger } from './types.js';
import { extractTwitterHandle, type XResearchClient } from './x-client.js';

const BUDGET_RESERVE = 5;

export interface ProjectResearcherDeps {
  config: AppConfig;
  client: Pick<AlphabotClient, 'get' | 'budgetRemaining'>;
  store: ResearchStore;
  xClient: XResearchClient;
  pulseClient?: Pick<SecurityAndPulseClient, 'fetchDiscordPulse' | 'checkWebsiteSecurity'>;
  llmClient: LlmResearchClient;
  notifier: Pick<DiscordNotifier, 'researchReport'>;
  now?: () => number;
}

function slugFromInput(query: string): string | null {
  const trimmed = query.trim();
  const urlMatch = trimmed.match(/alphabot\.app\/([a-z0-9-]+)/i);
  if (urlMatch?.[1]) return urlMatch[1];
  if (!/\s/.test(trimmed) && trimmed.includes('-') && /^[a-z0-9-]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/** Runs end-to-end project research (Alphabot signals + X data + LLM analysis -> scored report). */
export class ProjectResearcher {
  private readonly inFlight = new Map<string, Promise<ResearchReport>>();

  constructor(private readonly deps: ProjectResearcherDeps) {}

  private inFlightKeys(project: ProjectSignals): string[] {
    const keys = [`key:${project.projectKey}`];
    if (project.twitterHandle) keys.push(`x:${project.twitterHandle.toLowerCase()}`);
    if (project.projectId) keys.push(`id:${project.projectId}`);
    const norm = normalizeProjectName(project.name).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (norm.length >= 3) keys.push(`name:${norm}`);
    return keys;
  }

  private findFreshReport(
    project: ProjectSignals,
    cacheHours: number,
    nowMs: number,
  ): ResearchReport | null {
    const isFreshTs = (r: ResearchReport) => nowMs - r.researchedAt < cacheHours * 3_600_000;

    const direct = this.deps.store.get(project.projectKey);
    if (direct && isFreshTs(direct)) return direct;

    const targetHandle = project.twitterHandle?.toLowerCase() ?? null;
    const targetNorm = normalizeProjectName(project.name).toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const candidate of this.deps.store.list()) {
      if (!isFreshTs(candidate)) continue;
      if (targetHandle && candidate.project.twitterHandle?.toLowerCase() === targetHandle) {
        return candidate;
      }
      if (targetNorm.length >= 3) {
        const candNorm = normalizeProjectName(candidate.project.name).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (candNorm === targetNorm) return candidate;
      }
    }
    return null;
  }

  async researchProject(
    project: ProjectSignals,
    trigger: ResearchTrigger,
    opts: { force?: boolean; notify?: boolean; notifyOnCacheHit?: boolean } = {},
  ): Promise<ResearchReport> {
    const now = this.deps.now ?? Date.now;
    const { cacheHours, preferredChains } = this.deps.config.research;
    const nowMs = now();

    if (!opts.force) {
      const cached = this.findFreshReport(project, cacheHours, nowMs);
      if (cached) {
        if (opts.notify && opts.notifyOnCacheHit !== false) {
          void this.deps.notifier.researchReport(cached).catch((err: Error) => {
            log.warn(`Could not send cached research report for ${cached.project.name}`, {
              message: err.message,
            });
          });
        }
        return cached;
      }
    }

    const keys = this.inFlightKeys(project);
    if (!opts.force) {
      for (const k of keys) {
        const active = this.inFlight.get(k);
        if (active) return active;
      }
    }

    const task = this.executeResearch(project, trigger, opts, preferredChains, now).finally(() => {
      for (const k of keys) {
        if (this.inFlight.get(k) === task) this.inFlight.delete(k);
      }
    });
    if (!opts.force) {
      for (const k of keys) {
        this.inFlight.set(k, task);
      }
    }
    return task;
  }

  private async executeResearch(
    project: ProjectSignals,
    trigger: ResearchTrigger,
    opts: { force?: boolean; notify?: boolean; notifyOnCacheHit?: boolean },
    preferredChains: string[],
    now: () => number,
  ): Promise<ResearchReport> {
    const social = project.twitterHandle
      ? await this.deps.xClient.lookup(project.twitterHandle)
      : null;

    const [discordPulse, security] = this.deps.pulseClient
      ? await Promise.all([
        this.deps.pulseClient.fetchDiscordPulse(project.discordUrl),
        this.deps.pulseClient.checkWebsiteSecurity(social?.websiteUrl),
      ])
      : [null, null];

    const llm = await this.deps.llmClient.analyze(project, social, { discordPulse, security });

    const report = scoreProject({
      project,
      social,
      llm,
      trigger,
      preferredChains,
      discordPulse,
      security,
      now: now(),
    });
    if (llm) report.cachedLlm = llm;

    await this.deps.store.saveReport(report);

    if (opts.notify) {
      void this.deps.notifier.researchReport(report).catch((err: Error) => {
        log.warn(`Could not send research report for ${report.project.name}`, {
          message: err.message,
        });
      });
    }

    return report;
  }

  /** Phase 1: automatically researches a raffle right after it is recorded as won. */
  async researchWonRaffle(raffle: RaffleForList): Promise<ResearchReport | null> {
    const { enabled, autoResearchWins } = this.deps.config.research;
    if (!enabled || !autoResearchWins) return null;

    let enriched: RaffleForList = raffle;
    const needsEnrich = !raffle.twitterUrl && !raffle.wlPrice && !raffle.supply;
    if (needsEnrich && this.deps.client.budgetRemaining > BUDGET_RESERVE) {
      try {
        const fetched = await getRaffleWithRequirements(
          this.deps.client as AlphabotClient,
          raffle.slug,
        );
        if (fetched) enriched = fetched;
      } catch (error) {
        if (!(error instanceof BudgetExhaustedError)) {
          log.warn(`Could not enrich won raffle ${raffle.slug} for research`, {
            message: (error as Error).message,
          });
        }
      }
    }

    const signals = signalsFromSingleRaffle(enriched);
    const cacheBefore = this.findFreshReport(
      signals,
      this.deps.config.research.cacheHours,
      (this.deps.now ?? Date.now)(),
    );
    const report = await this.researchProject(signals, 'win', {
      notify: true,
      notifyOnCacheHit: false,
    });
    if (cacheBefore) {
      log.debug(`Skipped duplicate win research alert for ${report.project.name}`);
    } else {
      log.info(`Researched won project ${report.project.name}`, {
        score: report.overallScore,
        confidence: report.confidence,
        verdict: report.verdict,
      });
    }
    return report;
  }

  private async searchProjectByHandle(handle: string): Promise<ProjectSignals | null> {
    if (this.deps.client.budgetRemaining <= BUDGET_RESERVE) return null;
    try {
      const raffles = await searchRaffles(this.deps.client as AlphabotClient, handle, { pageSize: 25 });
      if (raffles.length === 0) return null;

      const lowerHandle = handle.toLowerCase();
      let matched = raffles.filter(
        (r) => extractTwitterHandle(r.twitterUrl)?.toLowerCase() === lowerHandle,
      );
      if (matched.length === 0) {
        const normHandle = lowerHandle.replace(/[^a-z0-9]/g, '');
        matched = raffles.filter(
          (r) => normalizeProjectName(r.name).toLowerCase().replace(/[^a-z0-9]/g, '') === normHandle,
        );
      }
      if (matched.length === 0) return null;

      const groups = aggregateProjectSignals(matched);
      if (groups.length === 0) return null;

      const chosen = groups.find((g) => g.twitterHandle?.toLowerCase() === lowerHandle)
        ?? [...groups].sort((a, b) => b.totalEntries - a.totalEntries)[0]!;

      return {
        ...chosen,
        twitterHandle: chosen.twitterHandle ?? handle,
        twitterUrl: chosen.twitterUrl ?? `https://x.com/${handle}`,
      };
    } catch (error) {
      if (!(error instanceof BudgetExhaustedError)) {
        log.warn(`Manual Alphabot handle search failed for @${handle}`, {
          message: (error as Error).message,
        });
      }
      return null;
    }
  }

  private async searchProjectByName(query: string): Promise<ProjectSignals | null> {
    if (this.deps.client.budgetRemaining <= BUDGET_RESERVE) return null;
    try {
      const raffles = await searchRaffles(this.deps.client as AlphabotClient, query, { pageSize: 25 });
      if (raffles.length === 0) return null;

      const groups = aggregateProjectSignals(raffles);
      if (groups.length === 0) return null;

      const lowerQuery = query.toLowerCase();
      return groups.find((g) => g.name.toLowerCase().includes(lowerQuery))
        ?? [...groups].sort((a, b) => b.totalEntries - a.totalEntries)[0]!;
    } catch (error) {
      if (!(error instanceof BudgetExhaustedError)) {
        log.warn(`Manual Alphabot name search failed for "${query}"`, {
          message: (error as Error).message,
        });
      }
      return null;
    }
  }

  /** Phase 2: on-demand research from the web console or API using slug, X handle, or name. */
  async researchManual(
    rawQuery: string,
    opts: { force?: boolean; notify?: boolean } = {},
  ): Promise<ResearchReport> {
    const query = rawQuery.trim();
    if (!query) throw new Error('Research query is required');

    let signals: ProjectSignals | null = null;

    const slug = slugFromInput(query);
    if (slug && this.deps.client.budgetRemaining > BUDGET_RESERVE) {
      try {
        const fetched = await getRaffleWithRequirements(this.deps.client as AlphabotClient, slug);
        if (fetched) signals = signalsFromSingleRaffle(fetched);
      } catch (error) {
        log.warn(`Manual research lookup failed for slug ${slug}`, {
          message: (error as Error).message,
        });
      }
    }

    if (!signals) {
      const handle = extractTwitterHandle(query);
      if (handle) {
        const matched = this.deps.store.list().find(
          (r) => r.project.twitterHandle?.toLowerCase() === handle.toLowerCase(),
        );
        const live = (!matched || opts.force)
          ? await this.searchProjectByHandle(handle)
          : null;
        signals = live
          ?? matched?.project
          ?? {
            projectKey: `x:${handle.toLowerCase()}`,
            name: `@${handle}`,
            slug: handle.toLowerCase(),
            twitterHandle: handle,
            twitterUrl: `https://x.com/${handle}`,
            isFreeMint: null,
            raffleCount: 0,
            totalWinnerSlots: 0,
            totalEntries: 0,
            avgCompetitionRatio: null,
            requirePremium: false,
            sampleRaffleNames: [],
          };
      }
    }

    if (!signals) {
      const lower = query.toLowerCase();
      const matched = this.deps.store.list().find(
        (r) => r.project.name.toLowerCase().includes(lower) || r.project.slug.toLowerCase() === lower,
      );
      const live = (!matched || opts.force)
        ? await this.searchProjectByName(query)
        : null;
      signals = live
        ?? matched?.project
        ?? {
          projectKey: `manual:${lower.replace(/[^a-z0-9]+/g, '-')}`,
          name: query,
          slug: slug ?? lower.replace(/[^a-z0-9]+/g, '-'),
          twitterHandle: null,
          isFreeMint: null,
          raffleCount: 0,
          totalWinnerSlots: 0,
          totalEntries: 0,
          avgCompetitionRatio: null,
          requirePremium: false,
          sampleRaffleNames: [],
        };
    }

    return this.researchProject(signals, 'manual', {
      force: opts.force ?? true,
      notify: opts.notify ?? false,
    });
  }
}
