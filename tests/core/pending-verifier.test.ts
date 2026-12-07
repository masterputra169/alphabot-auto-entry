import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthError, BudgetExhaustedError } from '../../src/api/client.js';
import type { RaffleForList } from '../../src/api/types.js';
import { PendingVerifier } from '../../src/core/pending-verifier.js';
import { EntryStore } from '../../src/core/store.js';

interface HarnessOpts {
  pendingList?: RaffleForList[];
  budget?: number;
  timeoutMs?: number;
  now?: () => number;
  getImpl?: ReturnType<typeof vi.fn>;
}

async function make(opts: HarnessOpts = {}) {
  const store = await EntryStore.open(mkdtempSync(join(tmpdir(), 'abpending-')));
  const get = opts.getImpl ?? vi.fn(async () => ({ raffles: opts.pendingList ?? [] }));
  const entered = vi.fn(async () => true);

  const verifier = new PendingVerifier({
    client: { get, budgetRemaining: opts.budget ?? 20 } as never,
    store,
    notifier: { entered } as never,
    intervalSeconds: 600,
    pageSize: 50,
    timeoutMs: opts.timeoutMs,
    now: opts.now,
  });

  return { store, verifier, get, entered };
}

describe('PendingVerifier', () => {
  it('spends zero GETs when no pending registrations exist', async () => {
    const { verifier, get, entered } = await make();

    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(get).not.toHaveBeenCalled();
    expect(entered).not.toHaveBeenCalled();
  });

  it('confirms pending entries found in filter=pending and notifies Discord once', async () => {
    const pendingRaffle = {
      _id: '1',
      slug: 'mega-x-asphodel',
      name: 'MEGA x Asphodel',
      status: 'active',
      winnerCount: 5,
      blockchain: 'ETH',
      entry: { status: 'active', entries: 1, overflow: true },
    } as RaffleForList;

    const { store, verifier, entered } = await make({ pendingList: [pendingRaffle] });
    await store.record({
      slug: 'mega-x-asphodel',
      name: 'MEGA x Asphodel',
      at: Date.now() - 60_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 6 * 3_600_000,
      pendingRegistration: true,
    });

    await expect(verifier.verify()).resolves.toEqual({ confirmed: 1, expired: 0 });
    expect(store.get('mega-x-asphodel')?.success).toBe(true);
    expect(store.get('mega-x-asphodel')?.entries).toBe(1);
    expect(store.get('mega-x-asphodel')?.pendingRegistration).toBe(false);
    expect(store.pendingRegistrationCount).toBe(0);
    expect(entered).toHaveBeenCalledOnce();
    expect(entered).toHaveBeenCalledWith(pendingRaffle, {
      success: true,
      entries: 1,
      reason: null,
      resultMd: null,
      blockers: [],
    });

    // Second run spends 0 GETs and never notifies again.
    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(entered).toHaveBeenCalledOnce();
  });

  it('ignores entries marked invalid or failed in filter=pending', async () => {
    const invalidRaffle = {
      _id: '2',
      slug: 'bad-entry',
      name: 'Bad Entry',
      status: 'active',
      entry: { status: 'invalid', entries: 0 },
    } as RaffleForList;

    let clock = 10_000;
    const { store, verifier, entered } = await make({
      pendingList: [invalidRaffle],
      timeoutMs: 30 * 60_000,
      now: () => clock,
    });

    await store.record({
      slug: 'bad-entry',
      name: 'Bad Entry',
      at: 9_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: 9_000 + 6 * 3_600_000,
      pendingRegistration: true,
    });

    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(entered).not.toHaveBeenCalled();
    expect(store.get('bad-entry')?.pendingRegistration).toBe(true);
  });

  it('keeps young unconfirmed entries pending and expires them after timeoutMs', async () => {
    let clock = 100_000;
    const { store, verifier, entered } = await make({
      pendingList: [],
      timeoutMs: 30 * 60_000,
      now: () => clock,
    });

    await store.record({
      slug: 'nylum-gtd',
      name: 'Nylum - GTD',
      at: 100_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: 100_000 + 6 * 3_600_000,
      pendingRegistration: true,
    });

    // Within 30 minutes: stays pending.
    clock = 100_000 + 10 * 60_000;
    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(store.pendingRegistrationCount).toBe(1);

    // Past 30 minutes: cleared without alerting Discord.
    clock = 100_000 + 30 * 60_000;
    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 1 });
    expect(store.pendingRegistrationCount).toBe(0);
    expect(store.get('nylum-gtd')?.success).toBe(false);
    expect(entered).not.toHaveBeenCalled();
  });

  it('respects the reserved GET budget', async () => {
    const { store, verifier, get } = await make({ budget: 2 });
    await store.record({
      slug: 'r1',
      name: 'R1',
      at: Date.now(),
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 60_000,
      pendingRegistration: true,
    });

    await expect(verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(get).not.toHaveBeenCalled();
  });

  it('stops permanently on AuthError and survives transient errors', async () => {
    const getImpl = vi.fn().mockRejectedValueOnce(new BudgetExhaustedError('spent'));
    const first = await make({ getImpl });
    await first.store.record({
      slug: 'r1',
      name: 'R1',
      at: Date.now(),
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 60_000,
      pendingRegistration: true,
    });
    await expect(first.verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(first.verifier.stopped).toBe(false);

    const authGet = vi.fn().mockRejectedValue(new AuthError('bad key'));
    const second = await make({ getImpl: authGet });
    await second.store.record({
      slug: 'r2',
      name: 'R2',
      at: Date.now(),
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 60_000,
      pendingRegistration: true,
    });
    second.verifier.start();
    await expect(second.verifier.verify()).resolves.toEqual({ confirmed: 0, expired: 0 });
    expect(second.verifier.stopped).toBe(true);
    second.verifier.stop();
  });

  it('fetches page 1 of pending entries when page 0 is full and pending records remain unmatched', async () => {
    const page0 = Array.from({ length: 50 }, (_, i) => ({
      _id: String(i), slug: `other-${i}`, name: `Other ${i}`, status: 'active',
      entry: { status: 'active', entries: 1 },
    })) as RaffleForList[];
    const target = {
      _id: '51', slug: 'page-1-hit', name: 'Page 1 Hit', status: 'active',
      entry: { status: 'active', entries: 2 },
    } as RaffleForList;

    const getImpl = vi.fn(async (_path: string, query?: Record<string, unknown>) => ({
      raffles: query?.pageNum === 1 ? [target] : page0,
    }));

    const { store, verifier, entered } = await make({ getImpl, budget: 15 });
    await store.record({
      slug: 'page-1-hit',
      name: 'Page 1 Hit',
      at: Date.now() - 60_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 6 * 3_600_000,
      pendingRegistration: true,
    });

    await expect(verifier.verify()).resolves.toEqual({ confirmed: 1, expired: 0 });
    expect(getImpl).toHaveBeenCalledTimes(2);
    expect(getImpl).toHaveBeenNthCalledWith(2, 'raffles', expect.objectContaining({ filter: 'pending', pageNum: 1 }));
    expect(store.get('page-1-hit')?.success).toBe(true);
    expect(entered).toHaveBeenCalledOnce();
  });

  it('reconciles older pending_unconfirmed entries when found in filter=pending list', async () => {
    const confirmedRaffle = {
      _id: 'old-p',
      slug: 'old-unconfirmed',
      name: 'Old Unconfirmed',
      status: 'active',
      entry: { status: 'active', entries: 3 },
    } as RaffleForList;

    const { store, verifier, entered } = await make({
      pendingList: [confirmedRaffle],
      budget: 15,
    });

    await store.record({
      slug: 'old-unconfirmed',
      name: 'Old Unconfirmed',
      at: Date.now() - 3 * 3_600_000,
      success: false,
      entries: null,
      reason: 'pending_unconfirmed',
      retryAfter: Date.now() + 3_600_000,
      pendingRegistration: false,
    });

    // Still needs at least one active pending record to trigger the pending GET call.
    await store.record({
      slug: 'fresh-pending',
      name: 'Fresh Pending',
      at: Date.now() - 10_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 6 * 3_600_000,
      pendingRegistration: true,
    });

    const result = await verifier.verify();
    expect(result.confirmed).toBe(1);
    expect(store.get('old-unconfirmed')?.success).toBe(true);
    expect(store.get('old-unconfirmed')?.entries).toBe(3);
    expect(entered).toHaveBeenCalledOnce();
  });
});
