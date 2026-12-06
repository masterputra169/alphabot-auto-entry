import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ResearchPinRotator } from '../../src/webhook/pin-rotator.js';

describe('ResearchPinRotator', () => {
  it('generates an 8-char alphanumeric password on first open, persists, verifies, and notifies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abpin-'));
    const notify = vi.fn(async () => true);
    let now = 1_700_000_000_000;

    const rotator = await ResearchPinRotator.open(dir, {
      rotateHours: 24,
      notify,
      now: () => now,
    });

    expect(rotator.required).toBe(true);
    expect(rotator.expiresAt).toBe(now + 24 * 3_600_000);
    expect(notify).toHaveBeenCalledTimes(1);

    const [sentPin, sentExpiry] = notify.mock.calls[0] as unknown as [string, number];
    expect(sentPin).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(sentExpiry).toBe(rotator.expiresAt);
    expect(rotator.verify(sentPin)).toBe(true);
    expect(rotator.verify('WRONG999')).toBe(false);
    expect(rotator.verify('')).toBe(false);

    const saved = JSON.parse(readFileSync(join(dir, 'research-pin.json'), 'utf8')) as {
      pin: string;
      notifiedAt: number | null;
    };
    expect(saved.pin).toBe(sentPin);
    expect(saved.notifiedAt).toBe(now);

    // Reopening before expiry reuses existing password without re-notifying.
    now += 3_600_000;
    const reopened = await ResearchPinRotator.open(dir, {
      rotateHours: 24,
      notify,
      now: () => now,
    });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(reopened.verify(sentPin)).toBe(true);
  });

  it('rotates automatically after 24h, invalidates old password, invokes onRotate, and notifies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abpin-rot-'));
    const notify = vi.fn(async () => true);
    let now = 1_700_000_000_000;

    const rotator = await ResearchPinRotator.open(dir, {
      rotateHours: 24,
      notify,
      now: () => now,
    });
    const firstPin = (notify.mock.calls[0] as unknown as [string])[0];
    const onRotate = vi.fn();
    rotator.onRotate(onRotate);

    // Before 24h -> no rotation.
    now += 23 * 3_600_000;
    await expect(rotator.checkAndRotate()).resolves.toBe(false);
    expect(onRotate).not.toHaveBeenCalled();
    expect(rotator.verify(firstPin)).toBe(true);

    // At/after 24h -> rotates, calls onRotate, notifies with new password.
    now += 2 * 3_600_000;
    await expect(rotator.checkAndRotate()).resolves.toBe(true);
    expect(onRotate).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(2);

    const secondPin = (notify.mock.calls[1] as unknown as [string])[0];
    expect(secondPin).not.toBe(firstPin);
    expect(rotator.verify(firstPin)).toBe(false);
    expect(rotator.verify(secondPin)).toBe(true);
  });

  it('retries notification when previous Discord delivery failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'abpin-retry-'));
    const notify = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    let now = 1_700_000_000_000;

    const rotator = await ResearchPinRotator.open(dir, {
      rotateHours: 24,
      notify,
      now: () => now,
    });
    const pin = (notify.mock.calls[0] as unknown as [string])[0];
    let saved = JSON.parse(readFileSync(join(dir, 'research-pin.json'), 'utf8')) as {
      notifiedAt: number | null;
    };
    expect(saved.notifiedAt).toBeNull();

    now += 60_000;
    await expect(rotator.checkAndRotate()).resolves.toBe(false);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls[1]?.[0]).toBe(pin);

    saved = JSON.parse(readFileSync(join(dir, 'research-pin.json'), 'utf8')) as {
      notifiedAt: number | null;
    };
    expect(saved.notifiedAt).toBe(now);

    // Corrupt state triggers clean rotation on open.
    writeFileSync(join(dir, 'research-pin.json'), '{not-json');
    const recovered = await ResearchPinRotator.open(dir, {
      rotateHours: 24,
      notify: vi.fn(async () => true),
      now: () => now,
    });
    expect(recovered.required).toBe(true);
  });
});
