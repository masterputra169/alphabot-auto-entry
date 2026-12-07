import { log } from '../logger.js';
import type { ResearchStore } from './store.js';
import type { MarketSnapshot, ResearchReport } from './types.js';

const COINGECKO_API = 'https://api.coingecko.com/api/v3';
const MAGIC_EDEN_API = 'https://api-mainnet.magiceden.dev/v2';
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_INTERVAL_HOURS = 6;
const DEFAULT_CACHE_HOURS = 6;
const DEFAULT_MAX_PER_CYCLE = 6;
const DEFAULT_DELAY_MS = 1_500;

const NOISE_WORDS = /\b(gtd|fcfs|wl|whitelist|allowlist|raffle|giveaway|spots?|phase\s*\d+|round\s*\d+|pass|x\d+)\b/gi;

export function cleanCollectionQuery(rawName: string): string {
  const withoutNoise = rawName
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(NOISE_WORDS, ' ')
    .replace(/[+|:/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return withoutNoise || rawName.trim();
}

export function parseNumericPrice(raw: string | undefined): number | null {
  if (!raw) return null;
  const match = raw.replace(/,/g, '.').match(/(\d+(?:\.\d+)?)/);
  if (!match?.[1]) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
}

export function computeRoi(
  report: ResearchReport,
  floorNative: number | null,
): { roiMultiple: number | null; roiLabel: string | null } {
  if (floorNative === null || !Number.isFinite(floorNative)) {
    return { roiMultiple: null, roiLabel: null };
  }
  if (report.project.isFreeMint === true) {
    return {
      roiMultiple: null,
      roiLabel: floorNative > 0 ? 'FREE -> Profit' : 'FREE',
    };
  }
  const mintPrice = parseNumericPrice(report.project.wlPrice)
    ?? parseNumericPrice(report.project.pubPrice);
  if (!mintPrice || mintPrice <= 0) {
    return { roiMultiple: null, roiLabel: null };
  }
  const roiMultiple = Number((floorNative / mintPrice).toFixed(2));
  const pct = Math.round((roiMultiple - 1) * 100);
  const sign = pct >= 0 ? '+' : '';
  return {
    roiMultiple,
    roiLabel: `${roiMultiple}x (${sign}${pct}%)`,
  };
}

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function isCloseCollectionMatch(query: string, slug: string, candidateName: string, candidateId: string): boolean {
  const cleanQuery = query.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanName = candidateName.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanId = candidateId.toLowerCase().replace(/[^a-z0-9]/g, '');
  const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (!cleanQuery || !cleanName) return false;
  if (cleanQuery === cleanName || cleanQuery === cleanId || (cleanSlug && cleanSlug === cleanId)) {
    return true;
  }

  const qTokens = normalizeTokens(query);
  const cTokens = new Set(normalizeTokens(candidateName));
  if (qTokens.length === 0 || cTokens.size === 0) return false;

  const overlap = qTokens.filter((t) => cTokens.has(t)).length;
  if (qTokens.length === 1) {
    return cleanName === cleanQuery || (cTokens.size <= 2 && overlap === 1 && (cleanQuery.length >= 5));
  }
  return overlap === qTokens.length && overlap >= 2;
}

export interface MarketTrackerOptions {
  store: Pick<ResearchStore, 'list' | 'get' | 'setMarket'>;
  fetchImpl?: typeof fetch;
  intervalHours?: number;
  cacheHours?: number;
  maxPerCycle?: number;
  delayMs?: number;
  now?: () => number;
}

/**
 * Fetches secondary-market floor price & 24h volume for won and bookmarked NFT
 * collections using CoinGecko (EVM / multi-chain) and Magic Eden (Solana).
 */
export class MarketTracker {
  private readonly store: Pick<ResearchStore, 'list' | 'get' | 'setMarket'>;
  private readonly fetchImpl: typeof fetch;
  private readonly intervalHours: number;
  private readonly cacheHours: number;
  private readonly maxPerCycle: number;
  private readonly delayMs: number;
  private readonly now: () => number;
  private timer: NodeJS.Timeout | null = null;

  constructor(opts: MarketTrackerOptions) {
    this.store = opts.store;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.intervalHours = opts.intervalHours ?? DEFAULT_INTERVAL_HOURS;
    this.cacheHours = opts.cacheHours ?? DEFAULT_CACHE_HOURS;
    this.maxPerCycle = opts.maxPerCycle ?? DEFAULT_MAX_PER_CYCLE;
    this.delayMs = opts.delayMs ?? DEFAULT_DELAY_MS;
    this.now = opts.now ?? Date.now;
  }

  async refreshOne(id: string): Promise<{ report: ResearchReport | null; found: boolean }> {
    const existing = this.store.get(id);
    if (!existing) return { report: null, found: false };

    const market = await this.lookupFloor(existing);
    if (!market) return { report: existing, found: false };

    const updated = await this.store.setMarket(id, market);
    return { report: updated ?? existing, found: true };
  }

  async refreshDue(): Promise<number> {
    const cutoff = this.now() - this.cacheHours * 3_600_000;
    const candidates = this.store.list().filter(
      (r) => (r.trigger === 'win' || Boolean(r.bookmarked))
        && (!r.market || r.market.fetchedAt < cutoff),
    );
    const batch = candidates.slice(0, this.maxPerCycle);
    let updated = 0;

    for (let i = 0; i < batch.length; i += 1) {
      if (i > 0 && this.delayMs > 0) {
        await new Promise((r) => setTimeout(r, this.delayMs));
      }
      const res = await this.refreshOne(batch[i]!.id);
      if (res.found) updated += 1;
    }

    if (updated > 0) log.info(`Refreshed market floor data for ${updated} projects`);
    return updated;
  }

  async lookupFloor(report: ResearchReport): Promise<MarketSnapshot | null> {
    const cg = await this.fetchCoinGeckoFloor(report);
    if (cg) return cg;

    const chain = (report.project.blockchain ?? '').toUpperCase();
    if (chain === 'SOL' || chain === 'SOLANA') {
      return this.fetchMagicEdenFloor(report);
    }
    return null;
  }

  start(): void {
    if (this.timer || this.intervalHours <= 0) return;
    this.timer = setInterval(() => {
      void this.refreshDue().catch((err: Error) => {
        log.warn('Market tracker cycle failed', { message: err.message });
      });
    }, this.intervalHours * 3_600_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async fetchCoinGeckoFloor(report: ResearchReport): Promise<MarketSnapshot | null> {
    const query = cleanCollectionQuery(report.project.name);
    if (query.length < 3) return null;

    const searchData = await this.getJson<{
      nfts?: { id?: string; name?: string; symbol?: string }[];
    }>(`${COINGECKO_API}/search?query=${encodeURIComponent(query)}`);
    const candidates = searchData?.nfts ?? [];
    const match = candidates.find(
      (c) => c.id && c.name && isCloseCollectionMatch(query, report.project.slug, c.name, c.id),
    );
    if (!match?.id) return null;

    const detail = await this.getJson<{
      id?: string;
      native_currency_symbol?: string;
      floor_price?: { native_currency?: number; usd?: number };
      volume_24h?: { usd?: number };
      floor_price_in_usd_24h_percentage_change?: number;
    }>(`${COINGECKO_API}/nfts/${encodeURIComponent(match.id)}`);
    if (!detail) return null;

    const floorNative = typeof detail.floor_price?.native_currency === 'number'
      ? Number(detail.floor_price.native_currency.toFixed(4))
      : null;
    if (floorNative === null) return null;

    const roi = computeRoi(report, floorNative);
    return {
      collectionId: detail.id ?? match.id,
      marketplace: 'coingecko',
      floorNative,
      nativeSymbol: (detail.native_currency_symbol ?? report.project.blockchain ?? 'ETH').toUpperCase(),
      floorUsd: typeof detail.floor_price?.usd === 'number' ? Math.round(detail.floor_price.usd) : null,
      volume24hUsd: typeof detail.volume_24h?.usd === 'number' ? Math.round(detail.volume_24h.usd) : null,
      change24hPct: typeof detail.floor_price_in_usd_24h_percentage_change === 'number'
        ? Number(detail.floor_price_in_usd_24h_percentage_change.toFixed(1))
        : null,
      listedCount: null,
      roiMultiple: roi.roiMultiple,
      roiLabel: roi.roiLabel,
      fetchedAt: this.now(),
    };
  }

  private async fetchMagicEdenFloor(report: ResearchReport): Promise<MarketSnapshot | null> {
    const symbolCandidate = (report.project.slug || cleanCollectionQuery(report.project.name))
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    if (!symbolCandidate) return null;

    const data = await this.getJson<{
      symbol?: string;
      floorPrice?: number;
      listedCount?: number;
    }>(`${MAGIC_EDEN_API}/collections/${encodeURIComponent(symbolCandidate)}/stats`);
    if (!data || typeof data.floorPrice !== 'number' || data.floorPrice <= 0) return null;

    const floorNative = Number((data.floorPrice / 1e9).toFixed(4));
    const roi = computeRoi(report, floorNative);
    return {
      collectionId: data.symbol ?? symbolCandidate,
      marketplace: 'magiceden',
      floorNative,
      nativeSymbol: 'SOL',
      floorUsd: null,
      volume24hUsd: null,
      change24hPct: null,
      listedCount: typeof data.listedCount === 'number' ? data.listedCount : null,
      roiMultiple: roi.roiMultiple,
      roiLabel: roi.roiLabel,
      fetchedAt: this.now(),
    };
  }

  private async getJson<T>(url: string): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'alphabot-research/1.0' },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return (await res.json().catch(() => null)) as T | null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
