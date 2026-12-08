import type { AppConfig } from '../config.js';
import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { ProjectResearcher } from './engine.js';
import type { LlmAnalysis } from './llm-client.js';
import { scoreProject } from './scoring.js';
import type { SecurityAndPulseClient } from './security-and-pulse.js';
import type { ResearchStore } from './store.js';
import type {
  DiscordPulse,
  ResearchReport,
  SecuritySignals,
  SocialSnapshot,
} from './types.js';
import type { XResearchClient } from './x-client.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const TBA_EXPIRY_PRIORITY_MS = 30 * DAY_MS;
const TBA_EXPIRY_RADAR_MS = 14 * DAY_MS;
const DEFAULT_DELAY_MS = 1_500;

export interface SmartRefresherDeps {
  config: AppConfig;
  store: Pick<ResearchStore, 'list' | 'get' | 'saveReport'>;
  researcher: Pick<ProjectResearcher, 'researchProject'>;
  xClient: Pick<XResearchClient, 'lookup'>;
  pulseClient: Pick<SecurityAndPulseClient, 'fetchDiscordPulse' | 'checkWebsiteSecurity'>;
  notifier: Pick<DiscordNotifier, 'researchUpdate'>;
  delayMs?: number;
  now?: () => number;
}

export interface SmartRefreshResult {
  light: number;
  full: number;
  alerted: number;
}

function utcDayKey(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function isPriorityTier(report: ResearchReport): boolean {
  return (
    report.trigger === 'win'
    || Boolean(report.bookmarked)
    || report.verdict === 'MUST_MINT'
    || report.verdict === 'CHASE_WL'
  );
}

function hasAnyRefreshTarget(report: ResearchReport): boolean {
  return Boolean(
    report.project.twitterHandle
    || report.project.discordUrl
    || report.social?.websiteUrl,
  );
}

function checkPreMintDue(report: ResearchReport, nowMs: number): boolean {
  if (report.trigger !== 'win' && !report.bookmarked) return false;
  const mintDate = report.project.mintDate;
  if (typeof mintDate !== 'number') return false;
  if (mintDate <= nowMs) return false;
  if (mintDate - nowMs > DAY_MS) return false;
  return !report.preMintRefreshedAt;
}

export function isEligibleForRefresh(
  report: ResearchReport,
  nowMs: number,
  intervalHours: number,
): boolean {
  if (!isPriorityTier(report)) return false;
  if (!hasAnyRefreshTarget(report)) return false;

  const mintDate = report.project.mintDate;
  if (typeof mintDate === 'number') {
    if (nowMs >= mintDate + DAY_MS) return false;
  } else {
    const expiryMs = (report.trigger === 'win' || Boolean(report.bookmarked))
      ? TBA_EXPIRY_PRIORITY_MS
      : TBA_EXPIRY_RADAR_MS;
    if (nowMs - report.researchedAt >= expiryMs) return false;
  }

  if (checkPreMintDue(report, nowMs)) return true;

  const lastChecked = report.lastRefreshedAt ?? report.researchedAt;
  return nowMs - lastChecked >= intervalHours * HOUR_MS;
}

function priorityRank(report: ResearchReport, nowMs: number): number {
  if (checkPreMintDue(report, nowMs)) return 0;
  if (report.trigger === 'win') return 1;
  if (report.bookmarked) return 2;
  if (report.verdict === 'MUST_MINT') return 3;
  return 4;
}

function mergeSocialSnapshots(
  prev: SocialSnapshot | null,
  freshFree: SocialSnapshot | null,
): SocialSnapshot | null {
  if (!prev && !freshFree) return null;
  if (!prev) return freshFree;
  if (!freshFree) return prev;

  const mergedSources = [...prev.sources];
  for (const src of freshFree.sources) {
    if (!mergedSources.includes(src)) mergedSources.push(src);
  }

  return {
    ...prev,
    followers: freshFree.followers ?? prev.followers,
    following: freshFree.following ?? prev.following,
    tweetCount: freshFree.tweetCount ?? prev.tweetCount,
    bio: freshFree.bio ?? prev.bio,
    createdAt: freshFree.createdAt ?? prev.createdAt,
    verified: freshFree.verified ?? prev.verified,
    websiteUrl: freshFree.websiteUrl ?? prev.websiteUrl,
    websiteSummary: freshFree.websiteSummary ?? prev.websiteSummary,
    ethosScore: freshFree.ethosScore ?? prev.ethosScore,
    ethosInfluence: freshFree.ethosInfluence ?? prev.ethosInfluence,
    ethosInfluencePercentile: freshFree.ethosInfluencePercentile ?? prev.ethosInfluencePercentile,
    ethosReviews: freshFree.ethosReviews ?? prev.ethosReviews,
    ethosVouches: freshFree.ethosVouches ?? prev.ethosVouches,
    accountAgeDays: freshFree.accountAgeDays ?? prev.accountAgeDays,
    sources: mergedSources,
  };
}

function reconstructLlm(report: ResearchReport): LlmAnalysis | null {
  if (report.cachedLlm) return report.cachedLlm;
  if (!report.usedLlm) return null;
  return {
    mutualsAndFounder: report.factors.mutualsAndFounder,
    narrativeAndMeta: report.factors.narrativeAndMeta,
    techAndUniqueness: report.factors.techAndUniqueness,
    summary: report.summary,
    greenFlags: [],
    redFlags: [],
  };
}

function detectMaterialReasons(opts: {
  prev: ResearchReport;
  lightReport: ResearchReport;
  freshFree: SocialSnapshot | null;
  freshSecurity: SecuritySignals | null;
  isPreMintDue: boolean;
}): string[] {
  const { prev, lightReport, freshFree, freshSecurity, isPreMintDue } = opts;
  const reasons: string[] = [];

  if (isPreMintDue) {
    reasons.push('Pre-Mint H-24h final check');
  }

  const prevFollowers = prev.social?.followers ?? null;
  const freshFollowers = freshFree?.followers ?? null;
  if (
    prevFollowers !== null
    && freshFollowers !== null
    && prevFollowers >= 200
  ) {
    const pctChange = ((freshFollowers - prevFollowers) / prevFollowers) * 100;
    if (Math.abs(pctChange) >= 30) {
      const sign = pctChange >= 0 ? '+' : '';
      reasons.push(`Followers berubah ${sign}${Math.round(pctChange)}% (${prevFollowers} -> ${freshFollowers})`);
    }
  }

  const prevEthos = prev.social?.ethosScore ?? null;
  const freshEthos = freshFree?.ethosScore ?? null;
  if (prevEthos !== null && freshEthos !== null && Math.abs(freshEthos - prevEthos) >= 100) {
    reasons.push(`Ethos score berubah (${prevEthos} -> ${freshEthos})`);
  }

  const prevNeg = prev.social?.ethosReviews?.negative ?? 0;
  const freshNeg = freshFree?.ethosReviews?.negative ?? 0;
  if (freshNeg > prevNeg) {
    reasons.push(`Review negatif Ethos bertambah (${prevNeg} -> ${freshNeg})`);
  }

  if (!prev.security?.phishingBlacklisted && freshSecurity?.phishingBlacklisted) {
    reasons.push('Website baru terdeteksi di phishing blacklist');
  }

  const scoreDiff = lightReport.overallScore - prev.overallScore;
  if (Math.abs(scoreDiff) >= 8) {
    const sign = scoreDiff >= 0 ? '+' : '';
    reasons.push(`Skor kuantitatif bergeser signifikan (${sign}${scoreDiff})`);
  }

  if (lightReport.verdict !== prev.verdict) {
    reasons.push(`Verdict bergeser (${prev.verdict} -> ${lightReport.verdict})`);
  }

  return reasons;
}

function hasNewCriticalRedFlag(prev: ResearchReport, updated: ResearchReport): boolean {
  if (!prev.security?.phishingBlacklisted && updated.security?.phishingBlacklisted) {
    return true;
  }
  const prevInv = new Set(prev.social?.investigatorMentions ?? []);
  const nextInv = updated.social?.investigatorMentions ?? [];
  return nextInv.some((handle) => !prevInv.has(handle));
}

function shouldSendDiffAlert(prev: ResearchReport, updated: ResearchReport): boolean {
  if (updated.verdict !== prev.verdict) return true;
  if (Math.abs(updated.overallScore - prev.overallScore) >= 10) return true;
  if (hasNewCriticalRedFlag(prev, updated)) return true;
  return false;
}

/**
 * 2-tier Smart Refresher for high-priority research reports:
 * Tier 1: Free periodic Light Refresh (0 LLM tokens, 0 twitterapi.io credits).
 * Tier 2: Event-driven Full Refresh (H-24h pre-mint or material change), hard-capped per day.
 */
export class SmartRefresher {
  private readonly delayMs: number;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private fullDayKey = '';
  private fullCountToday = 0;

  constructor(private readonly deps: SmartRefresherDeps) {
    this.delayMs = deps.delayMs ?? DEFAULT_DELAY_MS;
    this.now = deps.now ?? Date.now;
  }

  private refreshDailyCounter(nowMs: number): void {
    const key = utcDayKey(nowMs);
    if (key !== this.fullDayKey) {
      this.fullDayKey = key;
      this.fullCountToday = 0;
    }
  }

  async refreshDue(): Promise<SmartRefreshResult> {
    const {
      enabled,
      smartRefreshEnabled,
      smartRefreshIntervalHours,
      smartRefreshMaxPerCycle,
      smartRefreshMaxFullPerDay,
      preferredChains,
    } = this.deps.config.research;

    if (!enabled || !smartRefreshEnabled) {
      return { light: 0, full: 0, alerted: 0 };
    }

    const nowMs = this.now();
    this.refreshDailyCounter(nowMs);

    const eligible = this.deps.store
      .list()
      .filter((r) => isEligibleForRefresh(r, nowMs, smartRefreshIntervalHours))
      .sort((a, b) => {
        const rankDiff = priorityRank(a, nowMs) - priorityRank(b, nowMs);
        if (rankDiff !== 0) return rankDiff;
        return (a.lastRefreshedAt ?? a.researchedAt) - (b.lastRefreshedAt ?? b.researchedAt);
      })
      .slice(0, smartRefreshMaxPerCycle);

    if (eligible.length === 0) {
      return { light: 0, full: 0, alerted: 0 };
    }

    let light = 0;
    let full = 0;
    let alerted = 0;

    for (let i = 0; i < eligible.length; i += 1) {
      if (i > 0 && this.delayMs > 0) {
        await new Promise((r) => setTimeout(r, this.delayMs));
      }

      const prev = eligible[i]!;
      const itemNow = this.now();
      this.refreshDailyCounter(itemNow);
      const isPreMintDue = checkPreMintDue(prev, itemNow);

      const freshFree = prev.project.twitterHandle
        ? await this.deps.xClient.lookup(prev.project.twitterHandle, { includePaidProviders: false })
        : null;

      const targetWebsite = freshFree?.websiteUrl ?? prev.social?.websiteUrl;
      const [freshDiscord, freshSecurity]: [DiscordPulse | null, SecuritySignals | null] = await Promise.all([
        this.deps.pulseClient.fetchDiscordPulse(prev.project.discordUrl),
        this.deps.pulseClient.checkWebsiteSecurity(targetWebsite),
      ]);

      const mergedSocial = mergeSocialSnapshots(prev.social, freshFree);
      const cachedLlm = reconstructLlm(prev);

      const lightReport = scoreProject({
        project: prev.project,
        social: mergedSocial,
        llm: cachedLlm,
        trigger: prev.trigger,
        preferredChains,
        discordPulse: freshDiscord ?? prev.discordPulse,
        security: freshSecurity ?? prev.security,
        now: prev.researchedAt,
      });

      const reasons = detectMaterialReasons({
        prev,
        lightReport,
        freshFree,
        freshSecurity,
        isPreMintDue,
      });

      let savedReport: ResearchReport;
      let kind: 'light' | 'full' = 'light';

      if (reasons.length > 0 && this.fullCountToday < smartRefreshMaxFullPerDay) {
        kind = 'full';
        const fullReport = await this.deps.researcher.researchProject(prev.project, prev.trigger, {
          force: true,
          notify: false,
        });
        this.fullCountToday += 1;
        full += 1;

        savedReport = {
          ...fullReport,
          id: prev.id,
          researchedAt: prev.researchedAt,
          lastRefreshedAt: itemNow,
          lastRefreshKind: 'full',
          scoreDelta: fullReport.overallScore - prev.overallScore,
          previousVerdict: fullReport.verdict !== prev.verdict ? prev.verdict : null,
          preMintRefreshedAt: isPreMintDue ? itemNow : prev.preMintRefreshedAt,
        };
      } else {
        light += 1;
        savedReport = {
          ...lightReport,
          id: prev.id,
          researchedAt: prev.researchedAt,
          cachedLlm: prev.cachedLlm ?? cachedLlm ?? null,
          lastRefreshedAt: itemNow,
          lastRefreshKind: 'light',
          scoreDelta: lightReport.overallScore - prev.overallScore,
          previousVerdict: lightReport.verdict !== prev.verdict ? prev.verdict : null,
          preMintRefreshedAt: prev.preMintRefreshedAt,
        };
      }

      await this.deps.store.saveReport(savedReport);

      if (shouldSendDiffAlert(prev, savedReport)) {
        const alertReasons = [...reasons];
        if (!prev.security?.phishingBlacklisted && savedReport.security?.phishingBlacklisted) {
          if (!alertReasons.some((r) => r.toLowerCase().includes('phishing'))) {
            alertReasons.push('Website baru terdeteksi di phishing blacklist');
          }
        }
        const prevInv = new Set(prev.social?.investigatorMentions ?? []);
        const newInv = (savedReport.social?.investigatorMentions ?? []).filter((h) => !prevInv.has(h));
        if (newInv.length > 0) {
          alertReasons.push(`Investigator baru menyebut project: ${newInv.map((h) => `@${h}`).join(', ')}`);
        }

        alerted += 1;
        void this.deps.notifier.researchUpdate({
          prev,
          updated: savedReport,
          kind,
          reasons: alertReasons,
        }).catch((err: Error) => {
          log.warn(`Could not send Smart Refresh alert for ${savedReport.project.name}`, {
            message: err.message,
          });
        });
      }
    }

    log.info(`Smart refresh completed (${light} light, ${full} full, ${alerted} Discord alerts)`);
    return { light, full, alerted };
  }

  start(): void {
    const hours = this.deps.config.research.smartRefreshIntervalHours;
    if (this.timer || !this.deps.config.research.smartRefreshEnabled || hours <= 0) return;

    this.timer = setInterval(() => {
      void this.refreshDue().catch((err: Error) => {
        log.warn('Smart refresh cycle failed', { message: err.message });
      });
    }, hours * HOUR_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
