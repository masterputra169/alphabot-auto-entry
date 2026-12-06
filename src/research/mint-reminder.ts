import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { ResearchStore } from './store.js';

const DEFAULT_CHECK_INTERVAL_MS = 10 * 60_000;
const ONE_HOUR_MS = 3_600_000;
const TWENTY_FOUR_HOURS_MS = 24 * 3_600_000;

export interface MintReminderDeps {
  store: Pick<ResearchStore, 'list' | 'markReminded'>;
  notifier: Pick<DiscordNotifier, 'mintReminder'>;
  checkIntervalMs?: number;
  now?: () => number;
}

/**
 * Periodically checks won or watchlisted NFT projects for upcoming mint dates
 * and sends H-24h / H-1h Discord reminders so whitelist spots do not expire.
 */
export class MintReminder {
  private timer: NodeJS.Timeout | null = null;
  private readonly checkIntervalMs: number;
  private readonly now: () => number;

  constructor(private readonly deps: MintReminderDeps) {
    this.checkIntervalMs = deps.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
    this.now = deps.now ?? Date.now;
  }

  async check(): Promise<{ sent24h: number; sent1h: number }> {
    const now = this.now();
    let sent24h = 0;
    let sent1h = 0;

    for (const report of this.deps.store.list()) {
      if (report.trigger !== 'win' && report.bookmarked !== true) continue;
      const mintDate = report.project.mintDate;
      if (typeof mintDate !== 'number' || !Number.isFinite(mintDate)) continue;

      const msUntil = mintDate - now;
      if (msUntil <= 0) continue;

      if (msUntil <= ONE_HOUR_MS && !report.reminded1hAt) {
        const delivered = await this.deps.notifier.mintReminder(report, '1h');
        if (delivered) {
          await this.deps.store.markReminded(report.id, '1h', now);
          sent1h += 1;
          log.info(`Sent 1h mint reminder for ${report.project.name}`);
        }
      } else if (msUntil <= TWENTY_FOUR_HOURS_MS && msUntil > ONE_HOUR_MS && !report.reminded24hAt) {
        const delivered = await this.deps.notifier.mintReminder(report, '24h');
        if (delivered) {
          await this.deps.store.markReminded(report.id, '24h', now);
          sent24h += 1;
          log.info(`Sent 24h mint reminder for ${report.project.name}`);
        }
      }
    }

    return { sent24h, sent1h };
  }

  start(): void {
    if (this.timer || this.checkIntervalMs <= 0) return;
    this.timer = setInterval(() => {
      void this.check().catch((error: Error) => {
        log.warn('Mint reminder check failed', { message: error.message });
      });
    }, this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
