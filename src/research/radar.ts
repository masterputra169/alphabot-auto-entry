import { AuthError, BudgetExhaustedError, type AlphabotClient } from '../api/client.js';
import { getRaffleWithRequirements, listNewestActiveRaffles, searchRaffles } from '../api/raffles.js';
import type { AppConfig } from '../config.js';
import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { ProjectResearcher } from './engine.js';
import { aggregateProjectSignals, parseFreeMint } from './scoring.js';
import type { ResearchStore } from './store.js';
import type { ProjectSignals, ResearchReport } from './types.js';
import { extractTwitterHandle } from './x-client.js';

const BUDGET_RESERVE = 5;

export interface AlphaRadarDeps {
  config: AppConfig;
  client: Pick<AlphabotClient, 'get' | 'budgetRemaining'>;
  researcher: Pick<ProjectResearcher, 'researchProject'>;
  store: Pick<ResearchStore, 'isFresh'>;
  notifier: Pick<DiscordNotifier, 'alphaRadar'>;
  now?: () => number;
}

function preliminaryRank(project: ProjectSignals, preferredChains: readonly string[]): number {
  let score = 0;
  if (project.isFreeMint === true) score += 30;
  else if (project.isFreeMint === false) score -= 5;

  const chain = project.blockchain?.toUpperCase();
  if (chain && preferredChains.some((c) => c.toUpperCase() === chain)) score += 15;

  if (project.avgCompetitionRatio !== null) {
    score += Math.min(30, project.avgCompetitionRatio / 3);
  }
  score += Math.min(15, Math.log10(project.totalEntries + 1) * 5);
  if (project.raffleCount >= 8) score -= 20;
  return score;
}

/**
 * Periodically scans active Alphabot raffles to surface promising projects
 * worth chasing for whitelist spots, ranked by preliminary demand & mint signals.
 */
export class AlphaRadar {
  private timer: NodeJS.Timeout | null = null;
  private halted = false;

  constructor(private readonly deps: AlphaRadarDeps) {}

  get stopped(): boolean {
    return this.halted;
  }

  async scan(opts: { forceNotify?: boolean; forceRefresh?: boolean } = {}): Promise<ResearchReport[]> {
    const {
      enabled, radarEnabled, radarMaxProjectsPerCycle, radarMinEntries, cacheHours, preferredChains,
    } = this.deps.config.research;

    if (!opts.forceNotify && (!enabled || !radarEnabled)) return [];

    if (this.deps.client.budgetRemaining <= BUDGET_RESERVE) {
      log.warn('Alpha radar skipped to protect the hourly GET budget');
      return [];
    }

    let raffles;
    try {
      raffles = await listNewestActiveRaffles(this.deps.client as AlphabotClient, {
        pageSize: this.deps.config.poll.pageSize,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        this.halted = true;
        this.stop();
        log.error('Alpha radar halted: Alphabot rejected the API key');
        return [];
      }
      if (error instanceof BudgetExhaustedError) {
        log.warn('Alpha radar skipped: hourly GET budget exhausted');
        return [];
      }
      log.warn('Alpha radar list fetch failed', { message: (error as Error).message });
      return [];
    }

    const now = (this.deps.now ?? Date.now)();
    const aggregated = aggregateProjectSignals(raffles);

    const candidates = aggregated
      .filter((p) => {
        if (!opts.forceRefresh && this.deps.store.isFresh(p.projectKey, cacheHours, now)) {
          return false;
        }
        return p.totalEntries >= radarMinEntries;
      })
      .sort((a, b) => preliminaryRank(b, preferredChains) - preliminaryRank(a, preferredChains))
      .slice(0, radarMaxProjectsPerCycle);

    if (candidates.length === 0) return [];

    const reports: ResearchReport[] = [];
    for (const candidate of candidates) {
      const enriched = await this.enrichCandidate(candidate);
      const report = await this.deps.researcher.researchProject(enriched, 'radar', {
        force: opts.forceRefresh,
        notify: false,
      });
      reports.push(report);
    }

    reports.sort((a, b) => b.overallScore - a.overallScore);

    log.info(`Alpha radar researched ${reports.length} projects`, {
      topProject: reports[0]?.project.name,
      topScore: reports[0]?.overallScore,
      topVerdict: reports[0]?.verdict,
    });

    if (reports.length > 0) {
      void this.deps.notifier.alphaRadar(reports).catch((err: Error) => {
        log.warn('Could not send Alpha radar digest to Discord', { message: err.message });
      });
    }

    return reports;
  }

  private async enrichCandidate(candidate: ProjectSignals): Promise<ProjectSignals> {
    if (this.deps.client.budgetRemaining <= BUDGET_RESERVE) return candidate;

    if (
      candidate.twitterHandle
      && (!candidate.supply || !candidate.wlPrice || candidate.raffleCount <= 1)
    ) {
      try {
        const found = await searchRaffles(
          this.deps.client as AlphabotClient,
          candidate.twitterHandle,
          { pageSize: 25 },
        );
        const lowerHandle = candidate.twitterHandle.toLowerCase();
        const matched = found.filter(
          (r) => extractTwitterHandle(r.twitterUrl)?.toLowerCase() === lowerHandle,
        );
        if (matched.length > 0) {
          const groups = aggregateProjectSignals(matched);
          const merged = groups.find((g) => g.projectKey === candidate.projectKey)
            ?? groups.find((g) => g.twitterHandle?.toLowerCase() === lowerHandle)
            ?? groups[0];
          if (merged) {
            return {
              ...candidate,
              ...merged,
              projectKey: candidate.projectKey,
              supply: merged.supply ?? candidate.supply,
              wlPrice: merged.wlPrice ?? candidate.wlPrice,
              pubPrice: merged.pubPrice ?? candidate.pubPrice,
              isFreeMint: merged.isFreeMint ?? candidate.isFreeMint,
              mintDate: merged.mintDate ?? candidate.mintDate,
              discordUrl: merged.discordUrl ?? candidate.discordUrl,
              blockchain: merged.blockchain ?? candidate.blockchain,
            };
          }
        }
      } catch (error) {
        if (!(error instanceof BudgetExhaustedError)) {
          log.warn(`Alpha radar enrichment search failed for ${candidate.name}`, {
            message: (error as Error).message,
          });
        }
      }
      return candidate;
    }

    if (!candidate.supply && !candidate.wlPrice && candidate.slug) {
      try {
        const full = await getRaffleWithRequirements(
          this.deps.client as AlphabotClient,
          candidate.slug,
        );
        if (full) {
          const handle = candidate.twitterHandle ?? extractTwitterHandle(full.twitterUrl);
          const isFreeMint = candidate.isFreeMint ?? parseFreeMint(full.wlPrice, full.pubPrice);
          return {
            ...candidate,
            supply: candidate.supply ?? full.supply,
            wlPrice: candidate.wlPrice ?? full.wlPrice,
            pubPrice: candidate.pubPrice ?? full.pubPrice,
            isFreeMint,
            mintDate: candidate.mintDate ?? full.mintDate,
            twitterHandle: handle,
            twitterUrl: candidate.twitterUrl ?? full.twitterUrl,
            discordUrl: candidate.discordUrl ?? full.discordUrl,
            blockchain: candidate.blockchain ?? full.blockchain,
          };
        }
      } catch (error) {
        if (!(error instanceof BudgetExhaustedError)) {
          log.warn(`Alpha radar detail lookup failed for ${candidate.slug}`, {
            message: (error as Error).message,
          });
        }
      }
    }

    return candidate;
  }

  start(): void {
    const { enabled, radarEnabled, radarIntervalHours } = this.deps.config.research;
    if (!enabled || !radarEnabled || radarIntervalHours <= 0 || this.timer) return;
    this.timer = setInterval(() => {
      void this.scan().catch((error: Error) => {
        log.warn('Alpha radar cycle failed', { message: error.message });
      });
    }, radarIntervalHours * 3_600_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
