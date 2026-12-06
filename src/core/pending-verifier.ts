import { AuthError, BudgetExhaustedError, type AlphabotClient } from '../api/client.js';
import { listPendingEntries } from '../api/raffles.js';
import type { RaffleForList } from '../api/types.js';
import { log } from '../logger.js';
import type { DiscordNotifier } from '../notify/discord.js';
import type { EntryStore } from './store.js';

/** Reserve GETs for the poller's active-raffle scan. */
const BUDGET_RESERVE = 2;
const EXTRA_PAGE_RESERVE = 5;
const DEFAULT_TIMEOUT_MS = 30 * 60_000;

export interface PendingVerifierDeps {
  client: Pick<AlphabotClient, 'get' | 'budgetRemaining'>;
  store: Pick<EntryStore, 'pendingRegistrations' | 'confirmPending' | 'clearPending'>;
  notifier: Pick<DiscordNotifier, 'entered'>;
  intervalSeconds: number;
  pageSize: number;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Verifies raffles where Alphabot answered `"User's registration is pending"`.
 *
 * Alphabot often completes these registrations asynchronously seconds or
 * minutes later. Checking `GET /raffles?filter=pending` confirms which ones
 * actually entered so Discord receives accurate `Entered` alerts without false
 * positives, while timed-out records fall back to normal retry tracking.
 */
export class PendingVerifier {
  private timer: NodeJS.Timeout | null = null;
  private halted = false;

  constructor(private readonly deps: PendingVerifierDeps) {}

  get stopped(): boolean {
    return this.halted;
  }

  async verify(): Promise<{ confirmed: number; expired: number }> {
    const pending = this.deps.store.pendingRegistrations();
    if (pending.length === 0) return { confirmed: 0, expired: 0 };

    if (this.deps.client.budgetRemaining <= BUDGET_RESERVE) {
      log.warn('Pending verification skipped to protect the hourly GET budget');
      return { confirmed: 0, expired: 0 };
    }

    let entered: RaffleForList[];
    try {
      entered = await listPendingEntries(this.deps.client as AlphabotClient, {
        pageSize: this.deps.pageSize,
      });
    } catch (error) {
      if (error instanceof AuthError) {
        this.halted = true;
        this.stop();
        log.error('Pending verifier halted: Alphabot rejected the API key');
        return { confirmed: 0, expired: 0 };
      }
      if (error instanceof BudgetExhaustedError) {
        log.warn('Pending verification skipped: hourly GET budget exhausted');
        return { confirmed: 0, expired: 0 };
      }
      log.warn('Pending verification cycle failed', { message: (error as Error).message });
      return { confirmed: 0, expired: 0 };
    }

    const bySlug = new Map(entered.map((raffle) => [raffle.slug, raffle]));
    if (
      entered.length >= this.deps.pageSize
      && pending.some((r) => !bySlug.has(r.slug))
      && this.deps.client.budgetRemaining > EXTRA_PAGE_RESERVE
    ) {
      try {
        const page1 = await listPendingEntries(this.deps.client as AlphabotClient, {
          pageSize: this.deps.pageSize,
          pageNum: 1,
        });
        for (const raffle of page1) {
          if (!bySlug.has(raffle.slug)) bySlug.set(raffle.slug, raffle);
        }
      } catch (error) {
        if (error instanceof AuthError) {
          this.halted = true;
          this.stop();
          log.error('Pending verifier halted: Alphabot rejected the API key');
          return { confirmed: 0, expired: 0 };
        }
        if (!(error instanceof BudgetExhaustedError)) {
          log.warn('Pending verification page 1 fetch failed', {
            message: (error as Error).message,
          });
        }
      }
    }

    const now = this.deps.now ?? Date.now;
    const timeoutMs = this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    let confirmed = 0;
    let expired = 0;

    for (const record of pending) {
      const matched = bySlug.get(record.slug);
      const entryStatus = matched?.entry?.status;
      if (matched && entryStatus !== 'invalid' && entryStatus !== 'failed') {
        const entries = matched.entry?.entries ?? null;
        const promoted = await this.deps.store.confirmPending(record.slug, entries);
        if (promoted) {
          confirmed += 1;
          log.info(`Confirmed pending entry ${record.slug}`, {
            name: matched.name,
            entries,
          });
          void this.deps.notifier.entered(matched, {
            success: true,
            entries,
            reason: null,
            resultMd: null,
            blockers: [],
          }).catch((error: Error) => log.warn(`Could not announce confirmed entry ${record.slug}`, {
            message: error.message,
          }));
        }
        continue;
      }

      if (now() - record.at >= timeoutMs) {
        await this.deps.store.clearPending(record.slug);
        expired += 1;
        log.info(`Pending registration expired without confirmation for ${record.slug}`, {
          name: record.name,
        });
      }
    }

    return { confirmed, expired };
  }

  start(): void {
    if (this.timer || this.deps.intervalSeconds <= 0) return;
    this.timer = setInterval(() => {
      void this.verify().catch((error: Error) => {
        log.warn('Pending verification failed', { message: error.message });
      });
    }, this.deps.intervalSeconds * 1000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
