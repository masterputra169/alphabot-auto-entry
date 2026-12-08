import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '../../src/config.js';
import { scoreProject } from '../../src/research/scoring.js';
import { isEligibleForRefresh, SmartRefresher } from '../../src/research/smart-refresh.js';
import { ResearchStore } from '../../src/research/store.js';
import type { ResearchReport, SocialSnapshot } from '../../src/research/types.js';

function makeConfig(overrides: Partial<AppConfig['research']> = {}): AppConfig {
  return {
    poll: {
      enabled: true,
      intervalSeconds: 600,
      pageSize: 50,
      resolveDiscordRequirements: true,
      maxResolvesPerCycle: 10,
      reconcileWinsHours: 0.5,
    },
    entry: {
      delayMs: 700,
      dryRun: false,
      skipCaptcha: false,
      skipNftHolding: true,
      skipTokenGated: true,
      allowedBlockchains: [],
      excludeKeywords: [],
      minWinnerCount: 0,
      retryHours: 6,
      maxRetryHours: 24,
    },
    notify: { blockerDigestHours: 24, blockerDigestSize: 5 },
    discord: { requireGuildWhitelist: false, guildMatchMode: 'any', guildIds: [], refreshHours: 6 },
    submission: { mintAddress: null, discordId: null, twitterId: null, telegramId: null },
    research: {
      enabled: true,
      autoResearchWins: true,
      radarEnabled: true,
      radarIntervalHours: 6,
      radarMaxProjectsPerCycle: 5,
      radarMinEntries: 25,
      cacheHours: 72,
      smartRefreshEnabled: true,
      smartRefreshIntervalHours: 12,
      smartRefreshMaxPerCycle: 5,
      smartRefreshMaxFullPerDay: 4,
      watchedKols: [],
      ecosystemBuilders: [],
      investigatorAccounts: [],
      alphaCallers: [],
      preferredChains: ['ETH', 'SOL', 'BASE'],
      ...overrides,
    },
    env: {
      alphabotApiKey: 'test',
      port: 3000,
      dataDir: './data',
      publicBaseUrl: null,
      discordClientId: null,
      discordClientSecret: null,
      notifyWebhookUrl: null,
      winWebhookUrl: null,
      winMention: null,
      rafflePassword: null,
      researchWebhookUrl: null,
      mintWebhookUrl: null,
      pinWebhookUrl: null,
      researchPin: null,
      researchPinRotateHours: 24,
      llmProvider: null,
      llmApiKey: null,
      llmBaseUrl: null,
      llmModel: null,
      sorsaApiKey: null,
      twitterApiIoKey: null,
    },
  };
}

function makeSocial(over: Partial<SocialSnapshot> = {}): SocialSnapshot {
  return {
    handle: 'alphamint',
    followers: 4_000,
    following: 50,
    tweetCount: 120,
    bio: 'Web3 NFT collection',
    createdAt: '2024-01-01',
    verified: true,
    sorsaScore: 620,
    smartFollowers: 18,
    topFollowers: ['jessepollak'],
    usernameChanges: 0,
    recentTweets: [{ text: 'Minting soon', likes: 80, retweets: 10, replies: 5, views: 2000 }],
    avgEngagementRate: 2.38,
    matchedKols: ['waleswoosh'],
    matchedBuilders: ['jessepollak'],
    sources: ['fxtwitter', 'ethos', 'sorsa', 'twitterapi.io'],
    websiteUrl: 'https://alphamint.xyz',
    ethosScore: 1450,
    ethosReviews: { positive: 3, neutral: 0, negative: 0 },
    accountAgeDays: 450,
    ...over,
  };
}

function makeReport(over: {
  id?: string;
  trigger?: ResearchReport['trigger'];
  verdict?: ResearchReport['verdict'];
  bookmarked?: boolean;
  researchedAt?: number;
  lastRefreshedAt?: number | null;
  mintDate?: number;
  twitterHandle?: string | null;
  social?: SocialSnapshot | null;
  preMintRefreshedAt?: number | null;
} = {}): ResearchReport {
  const id = over.id ?? 'p1';
  const researchedAt = over.researchedAt ?? 1_700_000_000_000;
  const social = over.social !== undefined ? over.social : makeSocial();
  const scored = scoreProject({
    project: {
      projectKey: id,
      name: `Project ${id}`,
      slug: `proj-${id}`,
      twitterHandle: over.twitterHandle !== undefined ? over.twitterHandle : 'alphamint',
      blockchain: 'BASE',
      supply: '2222',
      wlPrice: '0',
      isFreeMint: true,
      mintDate: over.mintDate,
      raffleCount: 1,
      totalWinnerSlots: 10,
      totalEntries: 400,
      avgCompetitionRatio: 40,
      requirePremium: false,
      sampleRaffleNames: [`Project ${id} GTD`],
    },
    social,
    llm: {
      mutualsAndFounder: { score: 78, summary: 'Solid team' },
      narrativeAndMeta: { score: 76, summary: 'Good fit' },
      techAndUniqueness: { score: 74, summary: 'Clean utility' },
      summary: 'Strong early candidate.',
      greenFlags: ['Strong team'],
      redFlags: [],
    },
    trigger: over.trigger ?? 'win',
    preferredChains: ['ETH', 'SOL', 'BASE'],
    now: researchedAt,
  });

  return {
    ...scored,
    id,
    trigger: over.trigger ?? 'win',
    verdict: over.verdict ?? scored.verdict,
    bookmarked: over.bookmarked,
    lastRefreshedAt: over.lastRefreshedAt,
    preMintRefreshedAt: over.preMintRefreshedAt,
    cachedLlm: {
      mutualsAndFounder: scored.factors.mutualsAndFounder,
      narrativeAndMeta: scored.factors.narrativeAndMeta,
      techAndUniqueness: scored.factors.techAndUniqueness,
      summary: scored.summary,
      greenFlags: ['Strong team'],
      redFlags: [],
    },
  };
}

describe('SmartRefresher', () => {
  it('filters out SKIP and post-mint >24h projects while keeping win, bookmarked, MUST_MINT and CHASE_WL', () => {
    const now = 1_700_100_000_000;
    const oldTs = now - 13 * 3_600_000;

    expect(isEligibleForRefresh(makeReport({ id: 'skip', trigger: 'radar', verdict: 'SKIP', researchedAt: oldTs }), now, 12)).toBe(false);
    expect(isEligibleForRefresh(makeReport({ id: 'watch', trigger: 'radar', verdict: 'WATCH', researchedAt: oldTs }), now, 12)).toBe(false);
    expect(isEligibleForRefresh(makeReport({ id: 'postmint', trigger: 'win', researchedAt: oldTs, mintDate: now - 25 * 3_600_000 }), now, 12)).toBe(false);
    expect(isEligibleForRefresh(makeReport({ id: 'fresh', trigger: 'win', researchedAt: now - 3 * 3_600_000 }), now, 12)).toBe(false);

    expect(isEligibleForRefresh(makeReport({ id: 'win-due', trigger: 'win', researchedAt: oldTs }), now, 12)).toBe(true);
    expect(isEligibleForRefresh(makeReport({ id: 'bm-watch', trigger: 'radar', verdict: 'WATCH', bookmarked: true, researchedAt: oldTs }), now, 12)).toBe(true);
    expect(isEligibleForRefresh(makeReport({ id: 'chase', trigger: 'radar', verdict: 'CHASE_WL', researchedAt: oldTs }), now, 12)).toBe(true);
  });

  it('runs free Tier-1 Light Refresh without paid providers or LLM when no material change occurs, preserving paid metrics', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sr-light-'));
    const store = await ResearchStore.open(dir);
    let now = 1_700_000_000_000 + 13 * 3_600_000;

    await store.saveReport(makeReport({
      id: 'won-1',
      trigger: 'win',
      researchedAt: 1_700_000_000_000,
    }));

    const lookup = vi.fn(async () => makeSocial({
      followers: 4_150,
      ethosScore: 1460,
      sorsaScore: null,
      recentTweets: [],
      sources: ['fxtwitter', 'ethos'],
    }));
    const researchProject = vi.fn();
    const researchUpdate = vi.fn(async () => true);

    const refresher = new SmartRefresher({
      config: makeConfig(),
      store,
      researcher: { researchProject },
      xClient: { lookup },
      pulseClient: {
        fetchDiscordPulse: vi.fn(async () => null),
        checkWebsiteSecurity: vi.fn(async () => ({
          websiteDomain: 'alphamint.xyz',
          phishingBlacklisted: false,
          phishingSource: null,
          domainAgeDays: 200,
        })),
      },
      notifier: { researchUpdate },
      delayMs: 0,
      now: () => now,
    });

    const res = await refresher.refreshDue();
    expect(res).toEqual({ light: 1, full: 0, alerted: 0 });
    expect(lookup).toHaveBeenCalledWith('alphamint', { includePaidProviders: false });
    expect(researchProject).not.toHaveBeenCalled();
    expect(researchUpdate).not.toHaveBeenCalled();

    const saved = store.get('won-1');
    expect(saved?.lastRefreshedAt).toBe(now);
    expect(saved?.lastRefreshKind).toBe('light');
    expect(saved?.social?.sorsaScore).toBe(620);
    expect(saved?.social?.followers).toBe(4_150);
    expect(saved?.social?.recentTweets).toHaveLength(1);
  });

  it('triggers Tier-2 Full Refresh on H-24h pre-mint check once, enforces daily cap, and sends anti-spam Discord alerts only on big shifts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-sr-full-'));
    const store = await ResearchStore.open(dir);
    const now = 1_700_100_000_000;

    // 1. Pre-Mint H-24h won project -> triggers Full Refresh + marks preMintRefreshedAt + alerts on verdict/score jump.
    await store.saveReport(makeReport({
      id: 'premint',
      trigger: 'win',
      verdict: 'CHASE_WL',
      researchedAt: now - 4 * 3_600_000,
      mintDate: now + 10 * 3_600_000,
    }));
    // 2. Bookmarked project with massive follower surge & newly blacklisted domain -> exceeds cap after 1 full -> falls back to Light + critical Discord alert!
    await store.saveReport(makeReport({
      id: 'capped-phish',
      trigger: 'radar',
      verdict: 'CHASE_WL',
      bookmarked: true,
      researchedAt: now - 15 * 3_600_000,
    }));

    const lookup = vi.fn(async () => makeSocial({
      followers: 10_000,
      ethosScore: 1450,
      sorsaScore: null,
      recentTweets: [],
      sources: ['fxtwitter', 'ethos'],
    }));
    const researchProject = vi.fn(async (project) => {
      const base = store.get(project.projectKey)!;
      return {
        ...base,
        overallScore: 88,
        verdict: 'MUST_MINT' as const,
      };
    });
    const researchUpdate = vi.fn(async () => true);

    const refresher = new SmartRefresher({
      config: makeConfig({ smartRefreshMaxFullPerDay: 1 }),
      store,
      researcher: { researchProject },
      xClient: { lookup },
      pulseClient: {
        fetchDiscordPulse: vi.fn(async () => null),
        checkWebsiteSecurity: vi.fn(async () => ({
          websiteDomain: 'alphamint.xyz',
          phishingBlacklisted: true,
          phishingSource: 'metamask-eth-phishing-detect',
          domainAgeDays: 10,
        })),
      },
      notifier: { researchUpdate },
      delayMs: 0,
      now: () => now,
    });

    const res = await refresher.refreshDue();
    expect(res).toEqual({ light: 1, full: 1, alerted: 2 });
    expect(researchProject).toHaveBeenCalledTimes(1);
    expect(store.get('premint')?.lastRefreshKind).toBe('full');
    expect(store.get('premint')?.preMintRefreshedAt).toBe(now);

    expect(store.get('capped-phish')?.lastRefreshKind).toBe('light');
    expect(store.get('capped-phish')?.verdict).toBe('SKIP');
    expect(researchUpdate).toHaveBeenCalledTimes(2);
  });
});
