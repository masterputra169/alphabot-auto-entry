import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { log } from '../logger.js';

const FILE_NAME = 'research-pin.json';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (power of 2) — no 0/O/1/I
const DEFAULT_PIN_LENGTH = 8;
const DEFAULT_ROTATE_HOURS = 24;
const DEFAULT_CHECK_INTERVAL_MS = 60_000;

interface PinState {
  pin: string;
  createdAt: number;
  expiresAt: number;
  notifiedAt: number | null;
}

export interface PinRotatorOptions {
  rotateHours?: number;
  notify: (pin: string, expiresAt: number) => Promise<boolean>;
  now?: () => number;
  checkIntervalMs?: number;
}

function generatePassword(length = DEFAULT_PIN_LENGTH): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHABET[(bytes[i] as number) & 31];
  }
  return out;
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function isValidState(raw: unknown): raw is PinState {
  if (typeof raw !== 'object' || raw === null) return false;
  const r = raw as Record<string, unknown>;
  return typeof r.pin === 'string'
    && r.pin.length >= 4
    && typeof r.createdAt === 'number'
    && Number.isFinite(r.createdAt)
    && typeof r.expiresAt === 'number'
    && Number.isFinite(r.expiresAt)
    && (r.notifiedAt === null || (typeof r.notifiedAt === 'number' && Number.isFinite(r.notifiedAt)));
}

/**
 * Manages a daily-rotating Research Console password persisted in `DATA_DIR/research-pin.json`
 * and delivered to Discord via `DISCORD_PIN_WEBHOOK_URL` whenever rotated.
 */
export class ResearchPinRotator {
  private timer: NodeJS.Timeout | null = null;
  private inflight: Promise<boolean> | null = null;
  private readonly rotateListeners: (() => void)[] = [];
  private readonly rotateMs: number;
  private readonly checkIntervalMs: number;
  private readonly now: () => number;
  private readonly notify: (pin: string, expiresAt: number) => Promise<boolean>;

  private constructor(
    private readonly filePath: string,
    private state: PinState,
    opts: PinRotatorOptions,
  ) {
    const hours = opts.rotateHours ?? DEFAULT_ROTATE_HOURS;
    this.rotateMs = Math.max(1, hours) * 3_600_000;
    this.checkIntervalMs = opts.checkIntervalMs ?? DEFAULT_CHECK_INTERVAL_MS;
    this.now = opts.now ?? Date.now;
    this.notify = opts.notify;
  }

  static async open(dataDir: string, opts: PinRotatorOptions): Promise<ResearchPinRotator> {
    const filePath = join(dataDir, FILE_NAME);
    const now = opts.now ?? Date.now;
    const rotateMs = Math.max(1, opts.rotateHours ?? DEFAULT_ROTATE_HOURS) * 3_600_000;

    let loaded: PinState | null = null;
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (isValidState(parsed)) {
        loaded = parsed;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        log.warn('research-pin.json was unreadable and will be rotated');
      }
    }

    const currentTime = now();
    if (loaded && currentTime < loaded.expiresAt) {
      const rotator = new ResearchPinRotator(filePath, loaded, opts);
      if (loaded.notifiedAt === null) {
        await rotator.retryNotification();
      }
      return rotator;
    }

    const createdAt = currentTime;
    const expiresAt = createdAt + rotateMs;
    const pin = generatePassword();
    const initial: PinState = { pin, createdAt, expiresAt, notifiedAt: null };
    const rotator = new ResearchPinRotator(filePath, initial, opts);
    await rotator.persistAndNotify();
    return rotator;
  }

  get required(): boolean {
    return true;
  }

  get expiresAt(): number {
    return this.state.expiresAt;
  }

  verify(candidate: string): boolean {
    const trimmed = candidate.trim();
    if (!trimmed) return false;
    return timingSafeEqual(sha256(trimmed), sha256(this.state.pin));
  }

  onRotate(listener: () => void): void {
    this.rotateListeners.push(listener);
  }

  async checkAndRotate(): Promise<boolean> {
    if (this.inflight) return this.inflight;
    this.inflight = this.doCheckAndRotate().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async doCheckAndRotate(): Promise<boolean> {
    const currentTime = this.now();
    if (currentTime >= this.state.expiresAt) {
      const createdAt = currentTime;
      this.state = {
        pin: generatePassword(),
        createdAt,
        expiresAt: createdAt + this.rotateMs,
        notifiedAt: null,
      };
      for (const listener of this.rotateListeners) {
        try {
          listener();
        } catch {
          // Listener failure must not abort rotation persistence.
        }
      }
      await this.persistAndNotify();
      return true;
    }

    if (this.state.notifiedAt === null) {
      await this.retryNotification();
    }
    return false;
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.filePath);
  }

  private async retryNotification(): Promise<void> {
    let delivered = false;
    try {
      delivered = await this.notify(this.state.pin, this.state.expiresAt);
    } catch (error) {
      log.warn('Failed to deliver research password to Discord', {
        message: (error as Error).message,
      });
    }
    if (delivered) {
      this.state = { ...this.state, notifiedAt: this.now() };
      await this.persist();
      log.info('Delivered pending research password notification', {
        expiresAt: new Date(this.state.expiresAt).toISOString(),
      });
    }
  }

  private async persistAndNotify(): Promise<void> {
    await this.persist();
    let delivered = false;
    try {
      delivered = await this.notify(this.state.pin, this.state.expiresAt);
    } catch (error) {
      log.warn('Failed to send rotated research password to Discord', {
        message: (error as Error).message,
      });
    }
    if (delivered) {
      this.state = { ...this.state, notifiedAt: this.now() };
      await this.persist();
    }
    log.info('Research password rotated', {
      expiresAt: new Date(this.state.expiresAt).toISOString(),
      delivered,
    });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.checkAndRotate().catch((error: Error) => {
        log.warn('Research password rotation check failed', { message: error.message });
      });
    }, this.checkIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
