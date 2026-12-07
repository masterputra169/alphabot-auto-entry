import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RaffleForList } from '../../src/api/types.js';
import type { AppConfig } from '../../src/config.js';
import { ProjectResearcher } from '../../src/research/engine.js';
import { AlphaRadar } from '../../src/research/radar.js';
import { ResearchStore } from '../../src/research/store.js';

const config = (): AppConfig => ({
  poll: {
    enabled: true, intervalSeconds: 600, pageSize: 50,
    resolveDiscordRequirements: true, maxResolvesPerCycle: 10, reconcileWinsHours: 6,
  },
  entry: {
    delayMs: 700, dryRun: false, skipCaptcha: true, skipNftHolding: true,
    skipTokenGated: true, allowedBlockchains: [], excludeKeywords: [], minWinnerCount: 0,
    retryHours: 6, maxRetryHours: 24,
  },
  notify: { blockerDigestHours: 24, blockerDigestSize: 5 },
  discord: { requireGuildWhitelist: false, guildMatchMode: 'any', guildIds: [], refreshHours: 6 },
  submission: { mintAddress: null, discordId: null, twitterId: null, telegramId: null },
  research: {
    enabled: true,
    autoResearchWins: true,
    radarEnabled: true,
    radarIntervalHours: 12,
    radarMaxProjectsPerCycle: 2,
    radarMinEntries: 25,
    cacheHours: 72,
    watchedKols: [],
    preferredChains: ['ETH', 'SOL', 'BASE'],
  },
  env: { alphabotApiKey: 'k' } as AppConfig['env'],
});

describe('ProjectResearcher & AlphaRadar', () => {
  it('researches a won raffle, enriches missing fields, persists, and sends Discord embed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abres-'));
    const store = await ResearchStore.open(dir);
    const get = vi.fn(async () => ({
      raffle: {
        _id: '1', slug: 'win-slug', name: 'Host x AlphaWin (GTD)', status: 'ended',
        projectId: 'p-win', blockchain: 'ETH', supply: '1000', wlPrice: '0',
        twitterUrl: 'https://x.com/alphawin', winnerCount: 5, entryCount: 400,
      },
    }));
    const researchReport = vi.fn(async () => true);

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 20 },
      store,
      xClient: { lookup: vi.fn(async () => null) } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport },
    });

    const report = await researcher.researchWonRaffle({
      _id: '1', slug: 'win-slug', name: 'Host x AlphaWin (GTD)', status: 'ended',
    } as RaffleForList);

    expect(report).not.toBeNull();
    expect(report?.trigger).toBe('win');
    expect(report?.project.isFreeMint).toBe(true);
    expect(researchReport).toHaveBeenCalledOnce();

    // Persists on reopen.
    const reopened = await ResearchStore.open(dir);
    expect(reopened.size).toBe(1);
    expect(reopened.get('p-win')?.project.name).toBe('AlphaWin');
  });

  it('runs AlphaRadar scan, ranks top candidates, skips stale/cached, and sends digest', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abradar-')));
    const get = vi.fn(async () => ({
      raffles: [
        {
          _id: '1', slug: 'free-eth', name: 'Host x GoodProj', status: 'active',
          projectId: 'p-good', blockchain: 'ETH', wlPrice: '0', winnerCount: 5, entryCount: 500,
        },
        {
          _id: '2', slug: 'low-entries', name: 'TinyProj', status: 'active',
          projectId: 'p-tiny', blockchain: 'ETH', wlPrice: '0', winnerCount: 5, entryCount: 5,
        },
        {
          _id: '3', slug: 'paid-sol', name: 'PaidProj', status: 'active',
          projectId: 'p-paid', blockchain: 'SOL', wlPrice: '1 SOL', winnerCount: 10, entryCount: 300,
        },
      ],
    }));

    const researchReport = vi.fn(async () => true);
    const alphaRadar = vi.fn(async () => true);

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 20 },
      store,
      xClient: { lookup: vi.fn(async () => null) } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport },
    });

    const radar = new AlphaRadar({
      config: config(),
      client: { get, budgetRemaining: 20 },
      researcher,
      store,
      notifier: { alphaRadar },
    });

    const reports = await radar.scan();
    expect(reports).toHaveLength(2);
    expect(reports[0]?.project.projectKey).toBe('p-good');
    expect(alphaRadar).toHaveBeenCalledOnce();

    // Second scan within cacheHours returns empty without re-analyzing.
    await expect(radar.scan()).resolves.toEqual([]);
  });

  it('supports manual research by @handle', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abman-')));
    const lookup = vi.fn(async (handle: string) => ({
      handle,
      followers: 25000,
      following: 50,
      tweetCount: 100,
      bio: 'NFT project',
      createdAt: null,
      verified: true,
      sorsaScore: 700,
      smartFollowers: 15,
      topFollowers: [],
      usernameChanges: 0,
      recentTweets: [],
      avgEngagementRate: null,
      matchedKols: [],
      sources: ['sorsa'] as ('sorsa')[],
    }));

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get: vi.fn(), budgetRemaining: 20 },
      store,
      xClient: { lookup } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport: vi.fn(async () => true) },
    });

    const report = await researcher.researchManual('@coolproject');
    expect(report.trigger).toBe('manual');
    expect(report.project.twitterHandle).toBe('coolproject');
    expect(lookup).toHaveBeenCalledWith('coolproject');
  });

  it('searches Alphabot live for manual @handle and aggregates matching raffles', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abman-live-')));
    const get = vi.fn(async () => ({
      raffles: [
        {
          _id: '1', slug: 'cool-gtd', name: 'Host A x CoolProject (GTD)', status: 'active',
          projectId: 'p-cool', blockchain: 'ETH', supply: '2000', wlPrice: '0',
          twitterUrl: 'https://twitter.com/coolproject', winnerCount: 5, entryCount: 400,
        },
        {
          _id: '2', slug: 'cool-fcfs', name: 'CoolProject FCFS', status: 'active',
          projectId: 'p-cool', blockchain: 'ETH', supply: '2000', wlPrice: '0',
          twitterUrl: 'https://x.com/CoolProject', winnerCount: 10, entryCount: 250,
        },
        {
          _id: '3', slug: 'other-proj', name: 'NotRelated', status: 'active',
          projectId: 'p-other', blockchain: 'SOL', wlPrice: '1 SOL',
          twitterUrl: 'https://x.com/otherproj', winnerCount: 10, entryCount: 999,
        },
      ],
    }));
    const lookup = vi.fn(async (handle: string) => ({
      handle,
      followers: 15000,
      following: 30,
      tweetCount: 50,
      bio: 'NFT',
      createdAt: null,
      verified: true,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      avgEngagementRate: null,
      matchedKols: [],
      sources: ['fxtwitter'] as ('fxtwitter')[],
    }));

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 20 },
      store,
      xClient: { lookup } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport: vi.fn(async () => true) },
    });

    const report = await researcher.researchManual('@coolproject');
    expect(get).toHaveBeenCalledWith('raffles', expect.objectContaining({ search: 'coolproject' }));
    expect(report.project.raffleCount).toBe(2);
    expect(report.project.totalEntries).toBe(650);
    expect(report.project.totalWinnerSlots).toBe(15);
    expect(report.project.isFreeMint).toBe(true);
    expect(lookup).toHaveBeenCalledWith('coolproject');
  });

  it('skips live Alphabot search when remaining GET budget is at or below the 5-call reserve', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abman-res-')));
    const get = vi.fn();
    const lookup = vi.fn(async () => null);

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 5 },
      store,
      xClient: { lookup } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport: vi.fn(async () => true) },
    });

    const report = await researcher.researchManual('@coolproject');
    expect(get).not.toHaveBeenCalled();
    expect(report.project.twitterHandle).toBe('coolproject');
    expect(lookup).toHaveBeenCalledWith('coolproject');
  });

  it('searches Alphabot live for plain project name queries when budget allows', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abman-name-')));
    const get = vi.fn(async () => ({
      raffles: [
        {
          _id: '1', slug: 'moonterium-gtd', name: 'Moonterium GTD', status: 'active',
          projectId: 'p-moon', blockchain: 'RH', supply: '2000', wlPrice: '0',
          twitterUrl: 'https://twitter.com/moonterium', winnerCount: 7, entryCount: 871,
        },
      ],
    }));

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 12 },
      store,
      xClient: { lookup: vi.fn(async () => null) } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport: vi.fn(async () => true) },
    });

    const report = await researcher.researchManual('Moonterium');
    expect(get).toHaveBeenCalledWith('raffles', expect.objectContaining({ search: 'Moonterium' }));
    expect(report.project.blockchain).toBe('RH');
    expect(report.project.raffleCount).toBe(1);
    expect(report.project.twitterHandle).toBe('moonterium');
  });

  it('enriches Alpha Radar top candidates with multi-raffle aggregation and single-raffle details', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abradar-enrich-')));
    const get = vi.fn(async (path: string, query?: Record<string, unknown>) => {
      if (path === 'raffles' && query?.search === 'alphaproj') {
        return {
          raffles: [
            {
              _id: '10', slug: 'alpha-1', name: 'AlphaProj GTD', status: 'active',
              projectId: 'p-alpha', blockchain: 'ETH', supply: '3333', wlPrice: '0',
              mintDate: 1_800_000_000_000,
              twitterUrl: 'https://x.com/alphaproj', winnerCount: 10, entryCount: 400,
            },
            {
              _id: '11', slug: 'alpha-2', name: 'AlphaProj FCFS', status: 'active',
              projectId: 'p-alpha', blockchain: 'ETH', supply: '3333', wlPrice: '0',
              twitterUrl: 'https://x.com/alphaproj', winnerCount: 10, entryCount: 200,
            },
          ],
        };
      }
      if (path === 'raffles') {
        return {
          raffles: [
            {
              _id: '10', slug: 'alpha-1', name: 'AlphaProj GTD', status: 'active',
              projectId: 'p-alpha', blockchain: 'ETH',
              twitterUrl: 'https://x.com/alphaproj', winnerCount: 10, entryCount: 400,
            },
            {
              _id: '20', slug: 'beta-detail', name: 'BetaNoTwitter', status: 'active',
              projectId: 'p-beta', blockchain: 'SOL',
              winnerCount: 5, entryCount: 150,
            },
          ],
        };
      }
      if (path === 'raffles/beta-detail') {
        return {
          raffle: {
            _id: '20', slug: 'beta-detail', name: 'BetaNoTwitter', status: 'active',
            projectId: 'p-beta', blockchain: 'SOL', supply: '5000', wlPrice: '0',
          },
        };
      }
      return {};
    });

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get, budgetRemaining: 20 },
      store,
      xClient: { lookup: vi.fn(async () => null) } as never,
      llmClient: { analyze: vi.fn(async () => null) } as never,
      notifier: { researchReport: vi.fn(async () => true) },
    });

    const radar = new AlphaRadar({
      config: config(),
      client: { get, budgetRemaining: 20 },
      researcher,
      store,
      notifier: { alphaRadar: vi.fn(async () => true) },
    });

    const reports = await radar.scan();
    const alpha = reports.find((r) => r.id === 'p-alpha');
    const beta = reports.find((r) => r.id === 'p-beta');

    expect(alpha?.project.raffleCount).toBe(2);
    expect(alpha?.project.supply).toBe('3333');
    expect(alpha?.project.isFreeMint).toBe(true);
    expect(alpha?.project.mintDate).toBe(1_800_000_000_000);

    expect(beta?.project.supply).toBe('5000');
    expect(beta?.project.isFreeMint).toBe(true);
  });

  it('deduplicates concurrent sibling wins and skips Discord alerts when win project is already cached', async () => {
    const store = await ResearchStore.open(mkdtempSync(join(tmpdir(), 'abdupewin-')));
    const lookup = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return null;
    });
    const analyze = vi.fn(async () => null);
    const researchReport = vi.fn(async () => true);

    const researcher = new ProjectResearcher({
      config: config(),
      client: { get: vi.fn(), budgetRemaining: 2 },
      store,
      xClient: { lookup } as never,
      llmClient: { analyze } as never,
      notifier: { researchReport },
    });

    // 3 sibling wins triggered concurrently for the same project.
    await Promise.all([
      researcher.researchWonRaffle({
        _id: '1', slug: 'fido-wl', name: "LIL STARS x FIDO'S FRIENDS - WL", status: 'ended',
        twitterUrl: 'https://x.com/fidosfriends',
      } as RaffleForList),
      researcher.researchWonRaffle({
        _id: '2', slug: 'fido-fcfs', name: "LIL STARS x FIDO'S FRIENDS - FCFS", status: 'ended',
        twitterUrl: 'https://x.com/fidosfriends',
      } as RaffleForList),
      researcher.researchWonRaffle({
        _id: '3', slug: 'fido-fnf', name: "FNF x FIDO'S FRIENDS - WL", status: 'ended',
      } as RaffleForList),
    ]);

    expect(lookup).toHaveBeenCalledOnce();
    expect(analyze).toHaveBeenCalledOnce();
    expect(researchReport).toHaveBeenCalledOnce();

    // Sequential follow-up win for the same already-cached project (even with a new slug) stays silent.
    await researcher.researchWonRaffle({
      _id: '4', slug: 'fido-another', name: "VIP x FIDO'S FRIENDS - GTD", status: 'ended',
    } as RaffleForList);
    expect(researchReport).toHaveBeenCalledOnce();

    // Explicit manual notify on a cached project still delivers to Discord.
    await researcher.researchManual('fido-wl', { force: false, notify: true });
    expect(researchReport).toHaveBeenCalledTimes(2);
  });
});
