import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanCollectionQuery, MarketTracker } from '../../src/research/market-tracker.js';
import { ResearchStore } from '../../src/research/store.js';
import type { ResearchReport } from '../../src/research/types.js';

function makeReport(overrides: Partial<ResearchReport> & { project?: Partial<ResearchReport['project']> } = {}): ResearchReport {
  return {
    id: overrides.id ?? 'kronos-genesis',
    trigger: overrides.trigger ?? 'win',
    researchedAt: overrides.researchedAt ?? 1_000,
    overallScore: 80,
    confidence: 'HIGH',
    confidenceReasons: [],
    verdict: 'MUST_MINT',
    summary: 'Strong project',
    redFlags: [],
    greenFlags: [],
    factors: {
      mutualsAndFounder: { score: 80, summary: 'Good' },
      narrativeAndMeta: { score: 80, summary: 'Good' },
      wlScarcity: { score: 80, summary: 'Good' },
      techAndUniqueness: { score: 80, summary: 'Good' },
      chainFit: { score: 80, summary: 'Good' },
      mintPricing: { score: 80, summary: 'Good' },
    },
    usedLlm: true,
    dataSources: ['alphabot'],
    social: null,
    ...overrides,
    project: {
      projectKey: 'kronos',
      name: 'Kronos Genesis WL Raffle',
      slug: 'kronos-genesis',
      twitterHandle: 'kronosnft',
      blockchain: 'ETH',
      supply: '3333',
      wlPrice: '0.05 ETH',
      isFreeMint: false,
      raffleCount: 1,
      totalWinnerSlots: 10,
      totalEntries: 200,
      avgCompetitionRatio: 20,
      requirePremium: false,
      sampleRaffleNames: ['Kronos Genesis WL Raffle'],
      ...overrides.project,
    },
  };
}

describe('MarketTracker', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    for (const d of dirs.splice(0)) {
      await rm(d, { recursive: true, force: true });
    }
  });

  it('strips raffle noise words cleanly when building collection query', () => {
    expect(cleanCollectionQuery('Kronos Genesis GTD + FCFS WL Raffle [ETH]')).toBe('Kronos Genesis');
    expect(cleanCollectionQuery('Pudgy Penguins (Giveaway x5)')).toBe('Pudgy Penguins');
  });

  it('fetches CoinGecko floor price and calculates ROI multiple for paid and free mints', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'market-test-'));
    dirs.push(dir);
    const store = await ResearchStore.open(dir);

    await store.saveReport(makeReport({ id: 'kronos', project: { name: 'Kronos Genesis WL', wlPrice: '0.05 ETH', isFreeMint: false } }));
    await store.saveReport(makeReport({ id: 'free-p', bookmarked: true, trigger: 'radar', project: { name: 'Free Drop', slug: 'free-drop', isFreeMint: true } }));
    await store.saveReport(makeReport({ id: 'unrelated', trigger: 'win', project: { name: 'Obscure Pixel', slug: 'obscure-pixel' } }));

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('/search?query=Kronos%20Genesis')) {
        return new Response(JSON.stringify({
          nfts: [{ id: 'kronos-genesis', name: 'Kronos Genesis', symbol: 'KRONOS' }],
        }), { status: 200 });
      }
      if (url.endsWith('/nfts/kronos-genesis')) {
        return new Response(JSON.stringify({
          id: 'kronos-genesis',
          native_currency_symbol: 'ETH',
          floor_price: { native_currency: 0.15, usd: 450 },
          volume_24h: { usd: 12500 },
          floor_price_in_usd_24h_percentage_change: 14.2,
        }), { status: 200 });
      }
      if (url.includes('/search?query=Free%20Drop')) {
        return new Response(JSON.stringify({
          nfts: [{ id: 'free-drop', name: 'Free Drop', symbol: 'FREE' }],
        }), { status: 200 });
      }
      if (url.endsWith('/nfts/free-drop')) {
        return new Response(JSON.stringify({
          id: 'free-drop',
          native_currency_symbol: 'ETH',
          floor_price: { native_currency: 0.08, usd: 240 },
          volume_24h: { usd: 3000 },
        }), { status: 200 });
      }
      if (url.includes('/search?query=Obscure%20Pixel')) {
        return new Response(JSON.stringify({
          nfts: [{ id: 'completely-different', name: 'CryptoPunks', symbol: 'PUNK' }],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const tracker = new MarketTracker({
      store,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      delayMs: 0,
      now: () => 50_000,
    });

    const refreshed = await tracker.refreshDue();
    expect(refreshed).toBe(2);

    const paid = store.get('kronos')?.market;
    expect(paid?.marketplace).toBe('coingecko');
    expect(paid?.floorNative).toBe(0.15);
    expect(paid?.roiMultiple).toBe(3);
    expect(paid?.roiLabel).toBe('3x (+200%)');

    const free = store.get('free-p')?.market;
    expect(free?.roiMultiple).toBeNull();
    expect(free?.roiLabel).toBe('FREE -> Profit');

    expect(store.get('unrelated')?.market).toBeUndefined();
  });

  it('falls back to Magic Eden stats for Solana collections when CoinGecko has no match', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'market-sol-'));
    dirs.push(dir);
    const store = await ResearchStore.open(dir);

    await store.saveReport(makeReport({
      id: 'mad_lads',
      project: { name: 'Mad Lads', slug: 'mad_lads', blockchain: 'SOL', wlPrice: '1.5 SOL', isFreeMint: false },
    }));

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('coingecko.com/api/v3/search')) {
        return new Response(JSON.stringify({ nfts: [] }), { status: 200 });
      }
      if (url.includes('magiceden.dev/v2/collections/mad_lads/stats')) {
        return new Response(JSON.stringify({
          symbol: 'mad_lads',
          floorPrice: 3_000_000_000,
          listedCount: 161,
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const tracker = new MarketTracker({
      store,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      delayMs: 0,
      now: () => 60_000,
    });

    const res = await tracker.refreshOne('mad_lads');
    expect(res.found).toBe(true);
    expect(res.report?.market?.marketplace).toBe('magiceden');
    expect(res.report?.market?.floorNative).toBe(3);
    expect(res.report?.market?.nativeSymbol).toBe('SOL');
    expect(res.report?.market?.listedCount).toBe(161);
    expect(res.report?.market?.roiMultiple).toBe(2);
    expect(res.report?.market?.roiLabel).toBe('2x (+100%)');
  });
});
