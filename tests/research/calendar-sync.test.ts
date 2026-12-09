import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CalendarSync, parseAlphabotIcs } from '../../src/research/calendar-sync.js';
import { ResearchStore } from '../../src/research/store.js';
import type { ResearchReport } from '../../src/research/types.js';

function toIcsUtc(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function makeReport(over: Partial<ResearchReport> & { twitterHandle?: string | null; name?: string } = {}): ResearchReport {
  const id = over.id ?? '6ae4a2357c124c49de4875e4';
  return {
    id,
    trigger: over.trigger ?? 'win',
    researchedAt: 1_700_000_000_000,
    project: {
      projectKey: id,
      projectId: id,
      name: over.name ?? 'Spike',
      slug: 'spike-gtd',
      twitterHandle: over.twitterHandle ?? 'spike__wtf',
      isFreeMint: true,
      raffleCount: 1,
      totalWinnerSlots: 10,
      totalEntries: 300,
      avgCompetitionRatio: 30,
      requirePremium: false,
      sampleRaffleNames: ['Spike GTD'],
      mintDate: over.project?.mintDate,
    },
    social: null,
    overallScore: 76,
    confidence: 'HIGH',
    confidenceReasons: [],
    verdict: over.verdict ?? 'CHASE_WL',
    summary: 'Strong mint.',
    redFlags: [],
    greenFlags: ['Free mint'],
    factors: {
      mutualsAndFounder: { score: 75, summary: 'Good' },
      narrativeAndMeta: { score: 75, summary: 'Good' },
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

describe('CalendarSync', () => {
  it('parses Alphabot ICS VEVENTs including projectId, mintDate, and twitterHandle', () => {
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:6ae4a2357c124c49de4875e4@alphabot.app',
      'DTSTART:20261215T140000Z',
      'SUMMARY:Spike\\, Edition',
      'URL:https://alphabot.app/_/spike__wtf',
      'X-ALPHABOT-PROJECT-URL:https://alphabot.app/_/spike__wtf',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const events = parseAlphabotIcs(ics);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      uid: '6ae4a2357c124c49de4875e4@alphabot.app',
      projectId: '6ae4a2357c124c49de4875e4',
      name: 'Spike, Edition',
      mintDate: Date.UTC(2026, 11, 15, 14, 0, 0),
      twitterHandle: 'spike__wtf',
      projectUrl: 'https://alphabot.app/_/spike__wtf',
    });
  });

  it('updates missing mintDate on ResearchStore, skips SKIP/won duplicates, and sends non-duplicate reminders once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ab-calsync-'));
    const store = await ResearchStore.open(dir);
    const now = 1_796_900_000_000;

    // 1. Won project with TBA mintDate -> should get mintDate synced, but NOT double-notified by CalendarSync (MintReminder handles win).
    await store.saveReport(makeReport({
      id: '6ae4a2357c124c49de4875e4',
      trigger: 'win',
      name: 'Spike',
      twitterHandle: 'spike__wtf',
    }));
    // 2. Radar SKIP project -> should NOT send reminder.
    await store.saveReport(makeReport({
      id: '6aff55c1205596d23d02e83d',
      trigger: 'radar',
      verdict: 'SKIP',
      name: 'SkipMint',
      twitterHandle: 'skipmint',
    }));

    const wonMint = now + 8 * 3_600_000;
    const skipMint = now + 6 * 3_600_000;
    const calOnlyMint = now + 10 * 3_600_000;

    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:6ae4a2357c124c49de4875e4@alphabot.app',
      `DTSTART:${toIcsUtc(wonMint)}`,
      'SUMMARY:Spike',
      'URL:https://alphabot.app/_/spike__wtf',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:6aff55c1205596d23d02e83d@alphabot.app',
      `DTSTART:${toIcsUtc(skipMint)}`,
      'SUMMARY:SkipMint',
      'URL:https://alphabot.app/_/skipmint',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:6afc4c93fad91cefaf7448ea@alphabot.app',
      `DTSTART:${toIcsUtc(calOnlyMint)}`,
      'SUMMARY:CAPTIVEZ',
      'URL:https://alphabot.app/_/captivez',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const calendarMintReminder = vi.fn(async () => true);
    const fetchImpl = vi.fn(async () => new Response(ics, { status: 200 }));

    const sync = new CalendarSync({
      icsUrl: 'https://www.alphabot.app/api/calendar/token/full_events.ics',
      dataDir: dir,
      store,
      notifier: { calendarMintReminder },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
    });

    await expect(sync.sync()).resolves.toEqual({
      events: 3,
      updatedMintDates: 2,
      sent24h: 1,
      sent1h: 0,
    });

    expect(store.get('6ae4a2357c124c49de4875e4')?.project.mintDate).toBe(wonMint);
    expect(calendarMintReminder).toHaveBeenCalledTimes(1);
    expect(calendarMintReminder).toHaveBeenCalledWith(expect.objectContaining({
      name: 'CAPTIVEZ',
      window: '24h',
      twitterHandle: 'captivez',
    }));

    // Reopening from disk preserves reminded24h state and prevents duplicate alert.
    const reopened = new CalendarSync({
      icsUrl: 'https://www.alphabot.app/api/calendar/token/full_events.ics',
      dataDir: dir,
      store,
      notifier: { calendarMintReminder },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now + 60_000,
    });
    await expect(reopened.sync()).resolves.toEqual({
      events: 3,
      updatedMintDates: 0,
      sent24h: 0,
      sent1h: 0,
    });
    expect(calendarMintReminder).toHaveBeenCalledTimes(1);
  });
});
