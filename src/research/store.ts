import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { log } from '../logger.js';
import type { MarketSnapshot, ResearchReport, ResearchTrigger, ResearchVerdict } from './types.js';

const FILE_NAME = 'research.json';

export interface ResearchListOptions {
  trigger?: ResearchTrigger;
  verdict?: ResearchVerdict;
  limit?: number;
}

/** Durable store for NFT research reports, keyed by `report.id` (`DATA_DIR/research.json`). */
export class ResearchStore {
  private writeSeq = 0;

  private constructor(
    private readonly filePath: string,
    private readonly reports: Map<string, ResearchReport>,
  ) {}

  static async open(dataDir: string): Promise<ResearchStore> {
    const filePath = join(dataDir, FILE_NAME);
    const reports = new Map<string, ResearchReport>();

    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, ResearchReport>;
      for (const [id, report] of Object.entries(parsed)) {
        reports.set(id, report);
      }
      log.info(`Loaded ${reports.size} cached research reports`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        log.warn('research.json was unreadable and will be rebuilt');
      }
    }

    return new ResearchStore(filePath, reports);
  }

  get size(): number {
    return this.reports.size;
  }

  get(id: string): ResearchReport | undefined {
    return this.reports.get(id);
  }

  isFresh(id: string, cacheHours: number, now: number = Date.now()): boolean {
    const report = this.reports.get(id);
    if (!report) return false;
    return now - report.researchedAt < cacheHours * 3_600_000;
  }

  list(opts: ResearchListOptions = {}): ResearchReport[] {
    let items = [...this.reports.values()];
    if (opts.trigger) items = items.filter((r) => r.trigger === opts.trigger);
    if (opts.verdict) items = items.filter((r) => r.verdict === opts.verdict);
    items.sort((a, b) => b.researchedAt - a.researchedAt);
    if (opts.limit && opts.limit > 0) items = items.slice(0, opts.limit);
    return items;
  }

  async saveReport(report: ResearchReport): Promise<void> {
    const prev = this.reports.get(report.id);
    const merged: ResearchReport = {
      ...report,
      ...(report.bookmarked !== undefined ? {} : (prev?.bookmarked !== undefined ? { bookmarked: prev.bookmarked } : {})),
      ...(report.reminded24hAt !== undefined ? {} : (prev?.reminded24hAt !== undefined ? { reminded24hAt: prev.reminded24hAt } : {})),
      ...(report.reminded1hAt !== undefined ? {} : (prev?.reminded1hAt !== undefined ? { reminded1hAt: prev.reminded1hAt } : {})),
      ...(report.market !== undefined ? {} : (prev?.market !== undefined ? { market: prev.market } : {})),
      ...(report.preMintRefreshedAt !== undefined ? {} : (prev?.preMintRefreshedAt !== undefined ? { preMintRefreshedAt: prev.preMintRefreshedAt } : {})),
    };
    this.reports.set(report.id, merged);
    await this.save();
  }

  async setBookmark(id: string, bookmarked: boolean): Promise<ResearchReport | null> {
    const existing = this.reports.get(id);
    if (!existing) return null;
    const updated: ResearchReport = { ...existing, bookmarked };
    this.reports.set(id, updated);
    await this.save();
    return updated;
  }

  async deleteReport(id: string): Promise<boolean> {
    if (!this.reports.delete(id)) return false;
    await this.save();
    return true;
  }

  async setMarket(id: string, market: MarketSnapshot | null): Promise<ResearchReport | null> {
    const existing = this.reports.get(id);
    if (!existing) return null;
    const updated: ResearchReport = { ...existing, market };
    this.reports.set(id, updated);
    await this.save();
    return updated;
  }

  async setMintDate(id: string, mintDate: number): Promise<ResearchReport | null> {
    const existing = this.reports.get(id);
    if (!existing || existing.project.mintDate === mintDate) return existing ?? null;
    const updated: ResearchReport = {
      ...existing,
      project: { ...existing.project, mintDate },
    };
    this.reports.set(id, updated);
    await this.save();
    return updated;
  }

  async markReminded(id: string, window: '24h' | '1h', ts: number): Promise<void> {
    const existing = this.reports.get(id);
    if (!existing) return;
    const updated: ResearchReport = window === '24h'
      ? { ...existing, reminded24hAt: ts }
      : { ...existing, reminded1hAt: ts };
    this.reports.set(id, updated);
    await this.save();
  }

  private async save(): Promise<void> {
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      const payload = JSON.stringify(Object.fromEntries(this.reports));
      const tmpPath = `${this.filePath}.${process.pid}.${this.writeSeq++}.tmp`;
      await writeFile(tmpPath, payload, 'utf8');
      await rename(tmpPath, this.filePath);
    } catch (error) {
      log.warn('Could not persist research.json; continuing from memory', {
        message: (error as Error).message,
      });
    }
  }
}
