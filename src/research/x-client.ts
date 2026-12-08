import { log } from '../logger.js';
import type { SocialSnapshot, SocialSource, TweetSample } from './types.js';

const SORSA_BASE_URL = 'https://api.sorsa.io/v3';
const TWITTERAPI_IO_BASE_URL = 'https://api.twitterapi.io';
const FXTWITTER_BASE_URL = 'https://api.fxtwitter.com';
const ETHOS_BASE_URL = 'https://api.ethos.network/api/v2';
const REQUEST_TIMEOUT_MS = 10_000;
const TWITTERAPI_TIMEOUT_MS = 16_000;
const WEBSITE_TIMEOUT_MS = 6_000;
const WEBSITE_MAX_BYTES = 65_536;

const SKIPPED_WEBSITE_HOSTS = new Set([
  'localhost', '127.0.0.1', '0.0.0.0', '::1',
  't.co', 'x.com', 'www.x.com', 'twitter.com', 'www.twitter.com',
  'discord.gg', 'discord.com', 't.me', 'linktr.ee',
]);

const RESERVED_PATH_SEGMENTS = new Set([
  'i', 'intent', 'search', 'home', 'explore', 'notifications',
  'messages', 'settings', 'compose', 'hashtag', 'share', 'status',
]);

/** Extracts a normalized X/Twitter handle (without `@`) from a URL or handle string. */
export function extractTwitterHandle(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed) || /^(twitter\.com|x\.com)\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
      if (!/^(www\.|mobile\.)?(twitter\.com|x\.com)$/i.test(url.hostname)) return null;
      const parts = url.pathname.split('/').filter(Boolean);
      const first = parts[0];
      if (!first || RESERVED_PATH_SEGMENTS.has(first.toLowerCase())) return null;
      const cleaned = first.replace(/^@/, '');
      return /^[A-Za-z0-9_]{1,15}$/.test(cleaned) ? cleaned : null;
    } catch {
      return null;
    }
  }

  const bare = trimmed.replace(/^@/, '');
  if (RESERVED_PATH_SEGMENTS.has(bare.toLowerCase())) return null;
  return /^[A-Za-z0-9_]{1,15}$/.test(bare) ? bare : null;
}

export interface XClientOptions {
  sorsaApiKey?: string | null;
  twitterApiIoKey?: string | null;
  watchedKols?: string[];
  ecosystemBuilders?: string[];
  investigatorAccounts?: string[];
  alphaCallers?: string[];
  enableFreeProviders?: boolean;
  fetchImpl?: typeof fetch;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function asBool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function isSafePublicHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      SKIPPED_WEBSITE_HOSTS.has(host)
    ) {
      return false;
    }
    // Reject IPv4/IPv6 literals (including bracketed IPv6 and mapped/private ranges).
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractWebsiteMeta(html: string): string | null {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = html.match(
    /<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=["']([\s\S]*?)["']/i,
  ) ?? html.match(
    /<meta[^>]+content=["']([\s\S]*?)["'][^>]+(?:name|property)=["'](?:description|og:description)["']/i,
  );
  const title = titleMatch?.[1] ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')) : '';
  const desc = descMatch?.[1] ? decodeHtmlEntities(descMatch[1]) : '';
  const combined = [title, desc].filter(Boolean).join(' — ').trim();
  return combined ? combined.slice(0, 280) : null;
}

function normalizeSet(list: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const item of list ?? []) {
    const clean = item.replace(/^@/, '').trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

/** Fetches public X/Twitter intelligence via free open-source providers plus optional Sorsa/twitterapi.io. */
export class XResearchClient {
  private readonly sorsaApiKey: string | null;
  private readonly twitterApiIoKey: string | null;
  private readonly watchedKolSet: Set<string>;
  private readonly ecosystemBuilderSet: Set<string>;
  private readonly investigatorSet: Set<string>;
  private readonly alphaCallerSet: Set<string>;
  private readonly enableFreeProviders: boolean;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: XClientOptions = {}) {
    this.sorsaApiKey = opts.sorsaApiKey?.trim() || null;
    this.twitterApiIoKey = opts.twitterApiIoKey?.trim() || null;
    this.watchedKolSet = normalizeSet(opts.watchedKols);
    this.ecosystemBuilderSet = normalizeSet(opts.ecosystemBuilders);
    this.investigatorSet = normalizeSet(opts.investigatorAccounts);
    this.alphaCallerSet = normalizeSet(opts.alphaCallers);
    this.enableFreeProviders = opts.enableFreeProviders ?? true;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  get hasFreeProviders(): boolean {
    return this.enableFreeProviders;
  }

  get hasSorsa(): boolean {
    return this.sorsaApiKey !== null;
  }

  get hasTwitterApiIo(): boolean {
    return this.twitterApiIoKey !== null;
  }

  get enabled(): boolean {
    return this.hasFreeProviders || this.hasSorsa || this.hasTwitterApiIo;
  }

  async lookup(
    rawHandle: string,
    opts: { includePaidProviders?: boolean } = {},
  ): Promise<SocialSnapshot | null> {
    const includePaid = opts.includePaidProviders !== false;
    const handle = extractTwitterHandle(rawHandle);
    if (!handle || !this.enabled) return null;
    if (!includePaid && !this.hasFreeProviders) return null;

    const snapshot: SocialSnapshot = {
      handle,
      followers: null,
      following: null,
      tweetCount: null,
      bio: null,
      createdAt: null,
      verified: null,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      communityMentions: [],
      avgEngagementRate: null,
      matchedKols: [],
      sources: [],
      websiteUrl: null,
      websiteSummary: null,
      ethosScore: null,
      ethosInfluence: null,
      ethosInfluencePercentile: null,
      ethosReviews: null,
      ethosVouches: null,
      accountAgeDays: null,
    };

    if (this.enableFreeProviders) {
      await Promise.all([
        this.enrichFromFxTwitter(handle, snapshot),
        this.enrichFromEthos(handle, snapshot),
      ]);
      if (snapshot.websiteUrl && isSafePublicHttpsUrl(snapshot.websiteUrl)) {
        snapshot.websiteSummary = await this.fetchWebsiteSummary(snapshot.websiteUrl);
      }
    }

    if (includePaid && this.sorsaApiKey) {
      await this.enrichFromSorsa(handle, snapshot);
    }
    if (includePaid && this.twitterApiIoKey) {
      await this.enrichFromTwitterApiIo(handle, snapshot);
    }

    if (snapshot.sources.length === 0) return null;

    this.computeDerivedMetrics(snapshot);
    return snapshot;
  }

  private async enrichFromFxTwitter(handle: string, snapshot: SocialSnapshot): Promise<void> {
    const data = await this.getJson(
      `${FXTWITTER_BASE_URL}/${encodeURIComponent(handle)}`,
      { 'User-Agent': 'alphabot-research/1.0', Accept: 'application/json' },
    );
    const user = data?.user && typeof data.user === 'object'
      ? (data.user as Record<string, unknown>)
      : null;
    if (!user) return;

    snapshot.followers ??= asNumber(user.followers);
    snapshot.following ??= asNumber(user.following);
    snapshot.tweetCount ??= asNumber(user.tweets);
    snapshot.bio ??= asString(user.description);
    snapshot.createdAt ??= asString(user.joined);
    if (snapshot.createdAt && snapshot.accountAgeDays === null) {
      const joinedMs = Date.parse(snapshot.createdAt);
      if (Number.isFinite(joinedMs)) {
        snapshot.accountAgeDays = Math.max(0, Math.floor((Date.now() - joinedMs) / 86_400_000));
      }
    }
    const verif = user.verification && typeof user.verification === 'object'
      ? (user.verification as Record<string, unknown>)
      : null;
    snapshot.verified ??= asBool(verif?.verified);

    const websiteObj = user.website && typeof user.website === 'object'
      ? (user.website as Record<string, unknown>)
      : null;
    snapshot.websiteUrl ??= asString(websiteObj?.url);

    this.addSource(snapshot, 'fxtwitter');
  }

  private async enrichFromEthos(handle: string, snapshot: SocialSnapshot): Promise<void> {
    const data = await this.getJson(
      `${ETHOS_BASE_URL}/user/by/x/${encodeURIComponent(handle)}`,
      { 'X-Ethos-Client': 'alphabot-research', Accept: 'application/json' },
    );
    if (!data) return;

    const score = asNumber(data.score);
    if (score === null) return;

    snapshot.ethosScore = score;
    snapshot.ethosInfluence = asNumber(data.influenceFactor);
    snapshot.ethosInfluencePercentile = asNumber(data.influenceFactorPercentile);

    const stats = data.stats && typeof data.stats === 'object'
      ? (data.stats as Record<string, unknown>)
      : null;
    const reviewObj = stats?.review && typeof stats.review === 'object'
      ? (stats.review as Record<string, unknown>)
      : null;
    const received = reviewObj?.received && typeof reviewObj.received === 'object'
      ? (reviewObj.received as Record<string, unknown>)
      : null;
    if (received) {
      snapshot.ethosReviews = {
        positive: asNumber(received.positive) ?? 0,
        neutral: asNumber(received.neutral) ?? 0,
        negative: asNumber(received.negative) ?? 0,
      };
    }

    if (Array.isArray(stats?.vouchTotals)) {
      let vouches = 0;
      for (const item of stats.vouchTotals) {
        if (item && typeof item === 'object') {
          const countObj = (item as Record<string, unknown>).count;
          if (countObj && typeof countObj === 'object') {
            vouches += asNumber((countObj as Record<string, unknown>).received) ?? 0;
          }
        }
      }
      snapshot.ethosVouches = vouches;
    }

    this.addSource(snapshot, 'ethos');
  }

  private async fetchWebsiteSummary(url: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WEBSITE_TIMEOUT_MS);
    try {
      let currentUrl = url;
      let response: Response | null = null;
      for (let hop = 0; hop <= 2; hop += 1) {
        if (!isSafePublicHttpsUrl(currentUrl)) return null;
        const candidate = await this.fetchImpl(currentUrl, {
          headers: { 'User-Agent': 'alphabot-research/1.0', Accept: 'text/html' },
          redirect: 'manual',
          signal: controller.signal,
        });
        if (candidate.status >= 300 && candidate.status < 400) {
          const location = candidate.headers.get('location');
          if (!location || hop === 2) return null;
          currentUrl = new URL(location, currentUrl).toString();
          continue;
        }
        response = candidate;
        break;
      }
      if (!response || !response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType && !contentType.toLowerCase().includes('text/html')) return null;

      const reader = response.body?.getReader();
      if (!reader) {
        const text = await response.text();
        return extractWebsiteMeta(text.slice(0, WEBSITE_MAX_BYTES));
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < WEBSITE_MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const remaining = WEBSITE_MAX_BYTES - total;
        chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
        total += Math.min(value.byteLength, remaining);
      }
      void reader.cancel().catch(() => {});
      const html = Buffer.concat(chunks).toString('utf8');
      return extractWebsiteMeta(html);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async enrichFromSorsa(handle: string, snapshot: SocialSnapshot): Promise<void> {
    const headers = { ApiKey: this.sorsaApiKey as string, Accept: 'application/json' };
    const q = `username=${encodeURIComponent(handle)}`;
    let ok = false;

    const scoreData = await this.getJson(`${SORSA_BASE_URL}/score?${q}`, headers);
    if (scoreData) {
      ok = true;
      snapshot.sorsaScore = asNumber(scoreData.score ?? scoreData.sorsaScore);
    }

    const infoData = await this.getJson(`${SORSA_BASE_URL}/info?${q}`, headers);
    if (infoData) {
      ok = true;
      const user = (infoData.user as Record<string, unknown> | undefined) ?? infoData;
      snapshot.followers ??= asNumber(user.followers_count ?? user.followersCount ?? user.followers);
      snapshot.following ??= asNumber(user.friends_count ?? user.followingCount ?? user.following);
      snapshot.tweetCount ??= asNumber(user.statuses_count ?? user.tweetsCount ?? user.statusesCount);
      snapshot.bio ??= asString(user.description ?? user.bio);
      snapshot.createdAt ??= asString(user.created_at ?? user.createdAt);
      snapshot.verified ??= asBool(user.verified ?? user.isBlueVerified ?? user.blue_verified);
    }

    const aboutData = await this.getJson(`${SORSA_BASE_URL}/about?${q}`, headers);
    if (aboutData) {
      ok = true;
      const changes = aboutData.username_changes ?? aboutData.usernameChanges ?? aboutData.screen_name_changes;
      if (typeof changes === 'number') {
        snapshot.usernameChanges = changes;
      } else if (Array.isArray(changes)) {
        snapshot.usernameChanges = changes.length;
      }
    }

    const statsData = await this.getJson(`${SORSA_BASE_URL}/followers-stats?${q}`, headers);
    if (statsData) {
      ok = true;
      snapshot.smartFollowers ??= asNumber(
        statsData.smart_followers ?? statsData.smartFollowers ?? statsData.influencers_count,
      );
      const topRaw = statsData.top_followers ?? statsData.topFollowers ?? statsData.notable_followers;
      if (Array.isArray(topRaw)) {
        snapshot.topFollowers = topRaw
          .map((item) => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object') {
              const obj = item as Record<string, unknown>;
              return asString(obj.username ?? obj.screen_name ?? obj.name);
            }
            return null;
          })
          .filter((v): v is string => v !== null)
          .slice(0, 8);
      }
    }

    if (ok) this.addSource(snapshot, 'sorsa');
  }

  private parseTweetList(rawTweets: unknown, limit: number): TweetSample[] {
    if (!Array.isArray(rawTweets)) return [];
    return rawTweets
      .slice(0, limit)
      .map((t): TweetSample | null => {
        if (!t || typeof t !== 'object') return null;
        const item = t as Record<string, unknown>;
        const text = asString(item.text ?? item.fullText);
        if (!text) return null;
        const authorObj = item.author && typeof item.author === 'object'
          ? (item.author as Record<string, unknown>)
          : null;
        const author = asString(authorObj?.userName ?? authorObj?.username ?? authorObj?.screen_name);
        return {
          text: text.slice(0, 280),
          likes: asNumber(item.likeCount ?? item.favorite_count) ?? 0,
          retweets: asNumber(item.retweetCount ?? item.retweet_count) ?? 0,
          replies: asNumber(item.replyCount ?? item.reply_count) ?? 0,
          views: asNumber(item.viewCount ?? item.views) ?? 0,
          createdAt: asString(item.createdAt) ?? undefined,
          ...(author ? { author } : {}),
        };
      })
      .filter((t): t is TweetSample => t !== null);
  }

  private async enrichFromTwitterApiIo(handle: string, snapshot: SocialSnapshot): Promise<void> {
    const headers = { 'X-API-Key': this.twitterApiIoKey as string, Accept: 'application/json' };
    let ok = false;

    // Skip user/info when free FxTwitter already populated followers and bio.
    if (snapshot.followers === null || snapshot.bio === null) {
      const infoData = await this.getJson(
        `${TWITTERAPI_IO_BASE_URL}/twitter/user/info?userName=${encodeURIComponent(handle)}`,
        headers,
      );
      if (infoData) {
        const user = (infoData.data as Record<string, unknown> | undefined) ?? infoData;
        if (user && typeof user === 'object') {
          ok = true;
          snapshot.followers ??= asNumber(user.followers ?? user.followersCount);
          snapshot.following ??= asNumber(user.following ?? user.followingCount);
          snapshot.tweetCount ??= asNumber(user.statusesCount ?? user.tweetCount);
          snapshot.bio ??= asString(user.description ?? user.bio);
          snapshot.createdAt ??= asString(user.createdAt);
          snapshot.verified ??= asBool(user.isBlueVerified ?? user.verified);
        }
      }
    }

    const fetchLastTweets = async (): Promise<Record<string, unknown> | null> => {
      const url = `${TWITTERAPI_IO_BASE_URL}/twitter/user/last_tweets?userName=${encodeURIComponent(handle)}&includeReplies=false`;
      const first = await this.getJson(url, headers, TWITTERAPI_TIMEOUT_MS);
      if (first) return first;
      return this.getJson(url, headers, TWITTERAPI_TIMEOUT_MS);
    };

    const [tweetsData, mentionsData] = await Promise.all([
      fetchLastTweets(),
      this.getJson(
        `${TWITTERAPI_IO_BASE_URL}/twitter/tweet/advanced_search?query=${encodeURIComponent(`@${handle} -from:${handle}`)}&queryType=Top`,
        headers,
        TWITTERAPI_TIMEOUT_MS,
      ),
    ]);

    if (tweetsData) {
      const rawTweets = (tweetsData.tweets
        ?? (tweetsData.data as Record<string, unknown> | undefined)?.tweets) as unknown;
      if (Array.isArray(rawTweets)) {
        ok = true;
        snapshot.recentTweets = this.parseTweetList(rawTweets, 10);
      }
    }

    if (mentionsData) {
      const rawMentions = (mentionsData.tweets
        ?? (mentionsData.data as Record<string, unknown> | undefined)?.tweets) as unknown;
      if (Array.isArray(rawMentions)) {
        ok = true;
        snapshot.communityMentions = this.parseTweetList(rawMentions, 5);
      }
    }

    if (ok) this.addSource(snapshot, 'twitterapi.io');
  }

  private computeDerivedMetrics(snapshot: SocialSnapshot): void {
    if (snapshot.recentTweets.length > 0 && snapshot.followers && snapshot.followers > 0) {
      const avgInteractions = snapshot.recentTweets.reduce(
        (sum, t) => sum + t.likes + t.retweets + t.replies,
        0,
      ) / snapshot.recentTweets.length;
      snapshot.avgEngagementRate = Number(((avgInteractions / snapshot.followers) * 100).toFixed(2));
    }

    const viewedTweets = snapshot.recentTweets.filter((t) => t.views > 0);
    if (viewedTweets.length > 0) {
      const totalViews = viewedTweets.reduce((sum, t) => sum + t.views, 0);
      snapshot.avgViews = Math.round(totalViews / viewedTweets.length);
      if (snapshot.followers && snapshot.followers > 0) {
        snapshot.viewToFollowerRatio = Number(((snapshot.avgViews / snapshot.followers) * 100).toFixed(2));
      }
    }

    const mentions = snapshot.communityMentions ?? [];
    if (mentions.length > 0) {
      const giveawayPattern = /giveaway|drop\s+(?:your\s+)?(?:eth|evm|sol|wallet)|like\s*[+&]\s*rt|repost|fcfs|gtd\s+spots?/i;
      const hits = mentions.filter((m) => giveawayPattern.test(m.text)).length;
      snapshot.giveawayMentionRatio = Math.round((hits / mentions.length) * 100);
    }

    const extractAtHandles = (text: string): string[] => {
      const found: string[] = [];
      for (const m of text.toLowerCase().matchAll(/(?:^|[^a-z0-9_])@([a-z0-9_]{1,15})\b/g)) {
        if (m[1]) found.push(m[1]);
      }
      return found;
    };

    const topFollowerHandles = new Set(snapshot.topFollowers.map((h) => h.replace(/^@/, '').trim().toLowerCase()));
    const mentionAuthors = new Set(
      mentions.map((m) => (m.author ?? '').replace(/^@/, '').trim().toLowerCase()).filter(Boolean),
    );
    const allAtMentions = new Set<string>([
      ...extractAtHandles(snapshot.bio ?? ''),
      ...snapshot.recentTweets.flatMap((t) => extractAtHandles(t.text)),
      ...mentions.flatMap((m) => extractAtHandles(m.text)),
    ]);
    const communityAtMentions = new Set<string>(
      mentions.flatMap((m) => extractAtHandles(m.text)),
    );

    if (this.watchedKolSet.size > 0) {
      const haystack = [
        snapshot.bio ?? '',
        ...snapshot.topFollowers,
        ...snapshot.recentTweets.map((t) => t.text),
        ...mentions.flatMap((t) => [t.author ?? '', t.text]),
      ].join(' ').toLowerCase();
      const tokens = new Set(haystack.match(/[a-z0-9_]{2,15}/g) ?? []);
      const matched: string[] = [];
      for (const kol of this.watchedKolSet) {
        if (tokens.has(kol) || allAtMentions.has(kol) || topFollowerHandles.has(kol) || mentionAuthors.has(kol)) {
          matched.push(kol);
        }
      }
      snapshot.matchedKols = matched;
    }

    if (this.ecosystemBuilderSet.size > 0) {
      const matchedBuilders: string[] = [];
      for (const builder of this.ecosystemBuilderSet) {
        if (topFollowerHandles.has(builder) || mentionAuthors.has(builder) || allAtMentions.has(builder)) {
          matchedBuilders.push(builder);
        }
      }
      if (matchedBuilders.length > 0) snapshot.matchedBuilders = matchedBuilders;
    }

    if (this.alphaCallerSet.size > 0) {
      const matchedAlphaCallers: string[] = [];
      for (const caller of this.alphaCallerSet) {
        if (topFollowerHandles.has(caller) || mentionAuthors.has(caller) || allAtMentions.has(caller)) {
          matchedAlphaCallers.push(caller);
        }
      }
      if (matchedAlphaCallers.length > 0) snapshot.matchedAlphaCallers = matchedAlphaCallers;
    }

    if (this.investigatorSet.size > 0) {
      const invHits: string[] = [];
      for (const inv of this.investigatorSet) {
        if (mentionAuthors.has(inv) || communityAtMentions.has(inv)) {
          invHits.push(inv);
        }
      }
      if (invHits.length > 0) snapshot.investigatorMentions = invHits;
    }
  }

  private addSource(snapshot: SocialSnapshot, source: SocialSource): void {
    if (!snapshot.sources.includes(source)) snapshot.sources.push(source);
  }

  private async getJson(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number = REQUEST_TIMEOUT_MS,
  ): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(url, { headers, signal: controller.signal });
      if (!response.ok) return null;
      const body = await response.json().catch(() => null);
      return body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    } catch (error) {
      log.debug('X research request failed', { url, message: (error as Error).message });
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
