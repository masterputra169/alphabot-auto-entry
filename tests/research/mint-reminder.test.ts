import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MintReminder } from '../../src/research/mint-reminder.js';
import { ResearchStore } from '../../src/research/store.js';
import type { ResearchReport } from '../../src/research/types.js';

function makeReport(over: Partial<ResearchReport> & { mintDate?: number } = {}): ResearchReport {
  return {
    id: over.id ?? 'p1',
    trigger: over.trigger ?? 'win',
    researchedAt: 1_700_000_000_000,
    project: {
      projectKey: over.id ?? 'p1',
      name: over.project?.name ?? 'AlphaMint',
      slug: 'alpha-mint',
      twitterHandle: 'alphamint',
      isFreeMint: true,
      raffleCount: 1,
      totalWinnerSlots: 10,
      totalEntries: 500,
      avgCompetitionRatio: 50,
      requirePremium: false,
      sampleRaffleNames: ['AlphaMint GTD'],
      mintDate: over.mintDate,
    },
    social: null,
    overallScore: 78,
    confidence: 'HIGH',
    confidenceReasons: [],
    verdict: 'MUST_MINT',
    summary: 'Strong mint candidate.',
    redFlags: [],
    greenFlags: ['Free mint'],
    factors: {
      mutualsAndFounder: { score: 80, summary: 'Good' },
      narrativeAndMeta: { score: 80, summary: 'Good' },
      wlScarcity: { score: 80, summary: 'Good' },
      techAndUniqueness: { score: 75, summary: 'Good' },
      chainFit: { score: 80, summary: 'Good' },
      mintPricing: { score: 88, summary: 'Free' },
    },
    usedLlm: false,
    dataSources: ['alphabot'],
    bookmarked: over.bookmarked,
  };
}

describe('MintReminder', () => {
  it('sends 24h and 1h reminders once for won and bookmarked projects, and skips plain radar/past mints', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abmint-'));
    const store = await ResearchStore.open(dir);
    let now = 1_700_000_000_000;

    // Eligible: won project minting in 12h (24h window -> then 1h window later).
    await store.saveReport(makeReport({ id: 'won-soon', trigger: 'win', mintDate: now + 12 * 3_600_000 }));
    // Eligible: bookmarked radar project minting in 30m (1h window immediately).
    await store.saveReport(makeReport({
      id: 'bm-1h', trigger: 'radar', bookmarked: true, mintDate: now + 30 * 60_000,
    }));
    // Ineligible: unbookmarked radar project minting in 2h.
    await store.saveReport(makeReport({ id: 'plain-radar', trigger: 'radar', mintDate: now + 2 * 3_600_000 }));
    // Ineligible: already past mint.
    await store.saveReport(makeReport({ id: 'past-won', trigger: 'win', mintDate: now - 60_000 }));

    const mintReminder = vi.fn(async () => true);
    const reminder = new MintReminder({ store, notifier: { mintReminder }, now: () => now });

    await expect(reminder.check()).resolves.toEqual({ sent24h: 1, sent1h: 1 });
    expect(mintReminder).toHaveBeenCalledTimes(2);
    expect(mintReminder).toHaveBeenCalledWith(expect.objectContaining({ id: 'won-soon' }), '24h');
    expect(mintReminder).toHaveBeenCalledWith(expect.objectContaining({ id: 'bm-1h' }), '1h');

    // Immediate re-check sends nothing again.
    await expect(reminder.check()).resolves.toEqual({ sent24h: 0, sent1h: 0 });
    expect(mintReminder).toHaveBeenCalledTimes(2);

    // Advance 11.5h so `won-soon` enters the 1h window.
    now += 11.5 * 3_600_000;
    await expect(reminder.check()).resolves.toEqual({ sent24h: 0, sent1h: 1 });
    expect(mintReminder).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'won-soon' }), '1h');

    // Bookmarking preserves existing reminder timestamps on saveReport re-save.
    await store.setBookmark('won-soon', true);
    expect(store.get('won-soon')?.reminded1hAt).toBe(now);
  });
});
