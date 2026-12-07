import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WinAnnouncer } from '../../src/notify/win-announcer.js';
import { EntryStore } from '../../src/core/store.js';
import type { RaffleForList } from '../../src/api/types.js';

const raffle = { _id: '1', slug: 'r1', name: 'R1', status: 'active' } as RaffleForList;

async function make(won = vi.fn(async () => true), winners: unknown[] = []) {
  const store = await EntryStore.open(mkdtempSync(join(tmpdir(), 'abwin-')));
  const get = vi.fn(async () => ({ raffles: winners }));
  const announcer = new WinAnnouncer({
    store,
    notifier: { won } as never,
    client: { get } as never,
    intervalSeconds: 600,
    reconcileHours: 6,
    pageSize: 50,
  });
  return { store, announcer, won, get };
}

describe('WinAnnouncer', () => {
  it('announces a win and remembers that it landed', async () => {
    const { store, announcer, won } = await make();

    await announcer.announce(raffle, { mintAddress: '0x1' });

    expect(won).toHaveBeenCalledWith(raffle, { mintAddress: '0x1' });
    expect(store.wonCount).toBe(1);
    expect(store.pendingWins()).toHaveLength(0);
  });

  it('ignores a redelivery once the alert has landed', async () => {
    const { announcer, won } = await make();

    await announcer.announce(raffle, undefined);
    await announcer.announce(raffle, undefined);

    expect(won).toHaveBeenCalledOnce();
  });

  it('keeps the win recorded when its alert fails', async () => {
    const { store, announcer } = await make(vi.fn(async () => false));

    await announcer.announce(raffle, undefined);

    // The win happened whether or not anyone was told, and /health must say so.
    expect(store.wonCount).toBe(1);
    expect(store.isBlocked('r1')).toBe(true);
    expect(store.pendingWins().map((r) => r.slug)).toEqual(['r1']);
  });

  it('retries a win whose alert never landed', async () => {
    const won = vi.fn(async () => false);
    const { store, announcer } = await make(won);
    await announcer.announce(raffle, undefined);

    won.mockImplementation(async () => true);
    expect(await announcer.retryPending()).toBe(1);

    expect(store.pendingWins()).toHaveLength(0);
  });

  it('has nothing to retry once every alert has landed', async () => {
    const { announcer } = await make();
    await announcer.announce(raffle, undefined);

    expect(await announcer.retryPending()).toBe(0);
  });

  it('still announces a win whose redelivery collided with a failing attempt', async () => {
    // The failure both reviewers flagged: Alphabot redelivers while the first
    // attempt is still retrying, the redelivery is dropped as a duplicate, and
    // the first attempt then fails. Nothing may be lost by that pairing.
    let release: ((delivered: boolean) => void) | undefined;
    const won = vi.fn()
      .mockImplementationOnce(() => new Promise<boolean>((r) => { release = r; }))
      .mockImplementation(async () => true);
    const { store, announcer } = await make(won as never);

    const first = announcer.announce(raffle, undefined);
    // Let the first attempt actually reach Discord before the redelivery lands.
    await vi.waitFor(() => expect(won).toHaveBeenCalledOnce());

    await announcer.announce(raffle, undefined);
    release?.(false);
    await first;

    expect(won).toHaveBeenCalledOnce();
    expect(store.pendingWins()).toHaveLength(1);
    expect(await announcer.retryPending()).toBe(1);
    expect(store.pendingWins()).toHaveLength(0);
  });

  it('announces once when two deliveries arrive together', async () => {
    const { announcer, won } = await make();

    await Promise.all([
      announcer.announce(raffle, undefined),
      announcer.announce(raffle, undefined),
    ]);

    expect(won).toHaveBeenCalledOnce();
  });

  it('never replays a win recorded before announcements were tracked', async () => {
    const { store, announcer, won } = await make();
    await store.record({
      slug: 'legacy', name: 'Legacy', at: 1, success: true, entries: 1, reason: null, won: true,
    });

    expect(await announcer.retryPending()).toBe(0);
    await announcer.announce({ ...raffle, slug: 'legacy', name: 'Legacy' }, undefined);

    expect(won).not.toHaveBeenCalled();
  });

  it('stops its timer when asked', async () => {
    const { announcer } = await make();
    announcer.start();
    expect(() => announcer.stop()).not.toThrow();
  });

  it('announces a win whose webhook never arrived', async () => {
    // The container was restarting when Alphabot delivered raffle:won, so
    // nothing ever heard about it. Only asking the API can find that.
    const { store, announcer, won } = await make(vi.fn(async () => true), [
      { _id: '9', slug: 'missed', name: 'Missed One', status: 'ended' },
    ]);
    await store.record({
      slug: 'missed', name: 'Missed One', at: 1, success: true, entries: 1, reason: null,
      retryAfter: null,
    });

    expect(await announcer.reconcile()).toBe(1);

    expect(won).toHaveBeenCalledOnce();
    expect(store.wonCount).toBe(1);
  });

  it('does not announce a win for a raffle it never entered', async () => {
    // Older than the bot, or entered by hand. Remember it, stay quiet.
    const { store, announcer, won } = await make(vi.fn(async () => true), [
      { _id: '9', slug: 'not-mine', name: 'Before The Bot', status: 'ended' },
    ]);

    expect(await announcer.reconcile()).toBe(0);

    expect(won).not.toHaveBeenCalled();
    expect(store.wonCount).toBe(1);
    expect(store.pendingWins()).toHaveLength(0);
  });

  it('does not re-announce a win it already knows about', async () => {
    const { store, announcer, won } = await make(vi.fn(async () => true), [
      { _id: '1', slug: 'r1', name: 'R1', status: 'ended' },
    ]);
    await announcer.announce(raffle, undefined);
    won.mockClear();

    expect(await announcer.reconcile()).toBe(0);

    expect(won).not.toHaveBeenCalled();
    expect(store.wonCount).toBe(1);
  });

  it('survives alphabot being unavailable', async () => {
    const { announcer, get } = await make();
    get.mockRejectedValue(new Error('offline'));

    await expect(announcer.reconcile()).resolves.toBe(0);
  });

  it('announces a missed win when the raffle was still pending verification', async () => {
    const { store, announcer, won } = await make(vi.fn(async () => true), [
      { _id: '10', slug: 'pending-win', name: 'Pending Win', status: 'ended' },
    ]);
    await store.record({
      slug: 'pending-win',
      name: 'Pending Win',
      at: Date.now(),
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: Date.now() + 60_000,
      pendingRegistration: true,
    });

    expect(await announcer.reconcile()).toBe(1);
    expect(won).toHaveBeenCalledOnce();
    expect(store.wonCount).toBe(1);
  });

  it('triggers onWin callback for newly announced wins without blocking delivery', async () => {
    const store = await EntryStore.open(mkdtempSync(join(tmpdir(), 'abwinhook-')));
    const onWin = vi.fn(async () => {});
    const announcer = new WinAnnouncer({
      store,
      notifier: { won: vi.fn(async () => true) } as never,
      client: { get: vi.fn(async () => ({ raffles: [] })) } as never,
      intervalSeconds: 600,
      reconcileHours: 6,
      pageSize: 50,
      onWin,
    });

    await announcer.announce(raffle, { mintAddress: '0x1' });
    expect(onWin).toHaveBeenCalledOnce();
    expect(onWin).toHaveBeenCalledWith(raffle, { mintAddress: '0x1' });
  });

  it('announces pending_unconfirmed, raw pending-message, and recent 24h wins during reconcile', async () => {
    const now = 1_700_000_000_000;
    const winners = [
      { _id: '11', slug: 'expired-unconfirmed', name: 'Expired Unconfirmed', status: 'ended', entry: { mintAddress: '0xA', entries: 2 } },
      { _id: '12', slug: 'raw-pending', name: 'Raw Pending', status: 'ended' },
      { _id: '13', slug: 'recent-manual', name: 'Recent Manual', status: 'ended', endDate: now - 3_600_000 },
      { _id: '14', slug: 'old-manual', name: 'Old Manual', status: 'ended', endDate: now - 48 * 3_600_000 },
    ] as RaffleForList[];

    const store = await EntryStore.open(mkdtempSync(join(tmpdir(), 'abwinrec-')));
    await store.record({
      slug: 'expired-unconfirmed',
      name: 'Expired Unconfirmed',
      at: now - 48 * 3_600_000,
      success: false,
      entries: null,
      reason: 'pending_unconfirmed',
      retryAfter: now + 3_600_000,
      pendingRegistration: false,
    });
    await store.record({
      slug: 'raw-pending',
      name: 'Raw Pending',
      at: now - 48 * 3_600_000,
      success: false,
      entries: null,
      reason: "Alphabot request failed: User's registration is pending",
      retryAfter: now + 3_600_000,
      pendingRegistration: false,
    });

    const won = vi.fn(async () => true);
    const announcer = new WinAnnouncer({
      store,
      notifier: { won } as never,
      client: { get: vi.fn(async () => ({ raffles: winners })) } as never,
      intervalSeconds: 600,
      reconcileHours: 0.5,
      pageSize: 50,
      now: () => now,
    });

    expect(await announcer.reconcile()).toBe(3);
    expect(won).toHaveBeenCalledTimes(3);
    expect(won).toHaveBeenCalledWith(winners[0], { mintAddress: '0xA', entries: 2 });
    expect(store.wonCount).toBe(4);
    expect(store.get('old-manual')?.won).toBe(true);
    expect(store.pendingWins()).toHaveLength(0);
  });
});
