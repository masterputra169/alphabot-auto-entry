import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { ResearchStore } from './store.js';
import type { ResearchReport } from './types.js';

const FILE_NAME = 'calendar-reminders.json';
const REQUEST_TIMEOUT_MS = 12_000;
const ONE_HOUR_MS = 3_600_000;
const TWENTY_FOUR_HOURS_MS = 24 * ONE_HOUR_MS;
const DEFAULT_SYNC_INTERVAL_MS = 2 * ONE_HOUR_MS;

export interface CalendarMintEvent {
  uid: string;
  projectId: string | null;
  name: string;
  mintDate: number;
  twitterHandle: string | null;
  projectUrl: string | null;
}

interface ReminderState {
  reminded24h: Record<string, number>;
  reminded1h: Record<string, number>;
}

function unfoldIcsLines(raw: string): string[] {
  return raw.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}

function unescapeIcsText(val: string): string {
  return val
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function parseIcsTimestamp(raw: string): number | null {
  const value = raw.trim();
  const utcMatch = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/);
  if (utcMatch) {
    const [, y, m, d, hh, mm, ss] = utcMatch;
    const ms = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
    return Number.isFinite(ms) ? ms : null;
  }
  const dateOnlyMatch = value.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    const ms = Date.UTC(Number(y), Number(m) - 1, Number(d), 0, 0, 0);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function extractHandleFromProjectUrl(url: string | null): string | null {
  if (!url) return null;
  const match = url.match(/alphabot\.app\/_\/([A-Za-z0-9_]{1,15})/i);
  return match?.[1] ?? null;
}

/** Parses Alphabot's public/private `.ics` Mint Calendar feed into structured events. */
export function parseAlphabotIcs(icsText: string): CalendarMintEvent[] {
  const lines = unfoldIcsLines(icsText);
  const events: CalendarMintEvent[] = [];

  let inEvent = false;
  let uid = '';
  let summary = '';
  let dtstart = '';
  let projectUrl: string | null = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      uid = '';
      summary = '';
      dtstart = '';
      projectUrl = null;
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && summary && dtstart) {
        const mintDate = parseIcsTimestamp(dtstart);
        if (mintDate !== null) {
          const cleanUid = uid || `${summary}:${mintDate}`;
          const uidPrefix = cleanUid.split('@')[0]?.trim() ?? '';
          const projectId = /^[a-f0-9]{16,32}$/i.test(uidPrefix) ? uidPrefix : null;
          const twitterHandle = extractHandleFromProjectUrl(projectUrl);
          events.push({
            uid: cleanUid,
            projectId,
            name: unescapeIcsText(summary),
            mintDate,
            twitterHandle,
            projectUrl,
          });
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const propPart = line.slice(0, colonIdx).toUpperCase();
    const propName = propPart.split(';')[0] ?? propPart;
    const propValue = line.slice(colonIdx + 1).trim();

    if (propName === 'UID') uid = propValue;
    else if (propName === 'SUMMARY') summary = propValue;
    else if (propName === 'DTSTART') dtstart = propValue;
    else if (propName === 'URL' || propName === 'X-ALPHABOT-PROJECT-URL') {
      projectUrl = propValue || projectUrl;
    }
  }

  return events;
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findMatchingReports(
  event: CalendarMintEvent,
  reports: readonly ResearchReport[],
): ResearchReport[] {
  const evHandle = event.twitterHandle?.toLowerCase() ?? null;
  const evNorm = normalizeName(event.name);
  const matches: ResearchReport[] = [];

  for (const r of reports) {
    if (event.projectId && (r.id === event.projectId || r.project.projectId === event.projectId)) {
      matches.push(r);
      continue;
    }
    if (evHandle && r.project.twitterHandle?.toLowerCase() === evHandle) {
      matches.push(r);
      continue;
    }
    if (evNorm.length >= 4 && normalizeName(r.project.name) === evNorm) {
      matches.push(r);
    }
  }

  return matches;
}

export interface CalendarSyncDeps {
  icsUrl: string | null;
  dataDir: string;
  store: Pick<ResearchStore, 'list' | 'setMintDate'>;
  notifier: Pick<DiscordNotifier, 'calendarMintReminder'>;
  syncIntervalMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface CalendarSyncResult {
  events: number;
  updatedMintDates: number;
  sent24h: number;
  sent1h: number;
}

/**
 * Periodically fetches the user's Alphabot Mint Calendar `.ics` feed (0 API quota),
 * syncs missing/updated `mintDate` values onto `ResearchStore`, and sends H-24h / H-1h
 * Discord reminders for calendar events not already covered by `MintReminder`.
 */
export class CalendarSync {
  private readonly filePath: string;
  private readonly syncIntervalMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;
  private state: ReminderState = { reminded24h: {}, reminded1h: {} };
  private stateLoaded = false;
  private writeSeq = 0;

  constructor(private readonly deps: CalendarSyncDeps) {
    this.filePath = join(deps.dataDir, FILE_NAME);
    this.syncIntervalMs = deps.syncIntervalMs ?? DEFAULT_SYNC_INTERVAL_MS;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.now = deps.now ?? Date.now;
  }

  private async ensureState(): Promise<void> {
    if (this.stateLoaded) return;
    this.stateLoaded = true;
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ReminderState>;
      this.state = {
        reminded24h: parsed.reminded24h ?? {},
        reminded1h: parsed.reminded1h ?? {},
      };
    } catch {
      this.state = { reminded24h: {}, reminded1h: {} };
    }
  }

  private async saveState(nowMs: number): Promise<void> {
    // Keep only recent reminder keys (48h) so the state file never grows unbounded.
    const cutoff = nowMs - 48 * ONE_HOUR_MS;
    for (const [k, ts] of Object.entries(this.state.reminded24h)) {
      if (ts < cutoff) delete this.state.reminded24h[k];
    }
    for (const [k, ts] of Object.entries(this.state.reminded1h)) {
      if (ts < cutoff) delete this.state.reminded1h[k];
    }

    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tmpPath = `${this.filePath}.${process.pid}.${this.writeSeq++}.tmp`;
      await writeFile(tmpPath, JSON.stringify(this.state), 'utf8');
      await rename(tmpPath, this.filePath);
    } catch (error) {
      log.warn('Could not persist calendar-reminders.json', { message: (error as Error).message });
    }
  }

  async sync(): Promise<CalendarSyncResult> {
    const url = this.deps.icsUrl?.trim();
    if (!url) return { events: 0, updatedMintDates: 0, sent24h: 0, sent1h: 0 };

    await this.ensureState();
    const nowMs = this.now();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let icsText: string;
    try {
      const res = await this.fetchImpl(url, {
        headers: { 'User-Agent': 'alphabot-research/1.0', Accept: 'text/calendar,*/*' },
        signal: controller.signal,
      });
      if (!res.ok) {
        log.warn(`Alphabot calendar ICS fetch returned HTTP ${res.status}`);
        return { events: 0, updatedMintDates: 0, sent24h: 0, sent1h: 0 };
      }
      icsText = await res.text();
    } catch (error) {
      log.warn('Alphabot calendar ICS fetch failed', { message: (error as Error).message });
      return { events: 0, updatedMintDates: 0, sent24h: 0, sent1h: 0 };
    } finally {
      clearTimeout(timer);
    }

    const events = parseAlphabotIcs(icsText);
    const reports = this.deps.store.list();
    let updatedMintDates = 0;
    let sent24h = 0;
    let sent1h = 0;
    let stateDirty = false;

    for (const ev of events) {
      const matches = findMatchingReports(ev, reports);
      for (const report of matches) {
        if (report.project.mintDate !== ev.mintDate) {
          await this.deps.store.setMintDate(report.id, ev.mintDate);
          updatedMintDates += 1;
        }
      }

      const msUntil = ev.mintDate - nowMs;
      if (msUntil <= 0 || msUntil > TWENTY_FOUR_HOURS_MS) continue;

      // Avoid double-sending if MintReminder already handles this win/bookmarked report.
      const coveredByMintReminder = matches.some(
        (r) => r.trigger === 'win' || r.bookmarked === true,
      );
      if (coveredByMintReminder) continue;

      // Respect SKIP verdicts from research unless the user bookmarked/won it.
      const primaryMatch = matches[0] ?? null;
      if (primaryMatch?.verdict === 'SKIP') continue;

      const reminderKey = `${ev.uid}:${ev.mintDate}`;
      if (msUntil <= ONE_HOUR_MS && !this.state.reminded1h[reminderKey]) {
        const delivered = await this.deps.notifier.calendarMintReminder({
          name: ev.name,
          mintDate: ev.mintDate,
          twitterHandle: ev.twitterHandle,
          projectUrl: ev.projectUrl,
          window: '1h',
          matchedReport: primaryMatch,
        });
        if (delivered) {
          this.state.reminded1h[reminderKey] = nowMs;
          stateDirty = true;
          sent1h += 1;
          log.info(`Sent 1h calendar mint reminder for ${ev.name}`);
        }
      } else if (
        msUntil <= TWENTY_FOUR_HOURS_MS
        && msUntil > ONE_HOUR_MS
        && !this.state.reminded24h[reminderKey]
      ) {
        const delivered = await this.deps.notifier.calendarMintReminder({
          name: ev.name,
          mintDate: ev.mintDate,
          twitterHandle: ev.twitterHandle,
          projectUrl: ev.projectUrl,
          window: '24h',
          matchedReport: primaryMatch,
        });
        if (delivered) {
          this.state.reminded24h[reminderKey] = nowMs;
          stateDirty = true;
          sent24h += 1;
          log.info(`Sent 24h calendar mint reminder for ${ev.name}`);
        }
      }
    }

    if (stateDirty) await this.saveState(nowMs);
    if (updatedMintDates > 0 || sent24h > 0 || sent1h > 0) {
      log.info('Alphabot calendar ICS synced', {
        events: events.length,
        updatedMintDates,
        sent24h,
        sent1h,
      });
    }

    return { events: events.length, updatedMintDates, sent24h, sent1h };
  }

  start(): void {
    if (this.timer || !this.deps.icsUrl || this.syncIntervalMs <= 0) return;
    this.timer = setInterval(() => {
      void this.sync().catch((err: Error) => {
        log.warn('Calendar sync cycle failed', { message: err.message });
      });
    }, this.syncIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
