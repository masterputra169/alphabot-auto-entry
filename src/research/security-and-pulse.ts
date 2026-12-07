import { log } from '../logger.js';
import type { DiscordPulse, SecuritySignals } from './types.js';

const DISCORD_INVITE_URL = 'https://discord.com/api/v9/invites';
const METAMASK_PHISHING_CONFIG_URL = 'https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json';
const RDAP_DOMAIN_URL = 'https://rdap.org/domain';

const DISCORD_TIMEOUT_MS = 6_000;
const PHISHING_TIMEOUT_MS = 12_000;
const RDAP_TIMEOUT_MS = 6_000;
const PHISHING_CACHE_MS = 24 * 3_600_000;
const SAFE_PLATFORM_HOSTS = new Set([
  'alphabot.app',
  'www.alphabot.app',
  'twitter.com',
  'www.twitter.com',
  'x.com',
  'www.x.com',
  'discord.gg',
  'discord.com',
  'www.discord.com',
  't.me',
  'telegram.me',
]);

export function extractRaffleCandidateUrls(
  raffle: { weblinkUrl?: string; description?: string },
): string[] {
  const seen = new Set<string>();
  const add = (raw: string | undefined) => {
    if (!raw) return;
    const host = extractHostname(raw);
    if (!host || SAFE_PLATFORM_HOSTS.has(host)) return;
    seen.add(raw.trim());
  };
  add(raffle.weblinkUrl);
  if (raffle.description) {
    const matches = raffle.description.match(/https?:\/\/[^\s<>)"']+/gi) ?? [];
    for (const url of matches) {
      add(url.replace(/[.,;!?]+$/, ''));
    }
  }
  return [...seen];
}

export function extractDiscordInviteCode(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/(?:discord\.gg|discord(?:app)?\.com\/invite)\/([A-Za-z0-9-]+)/i);
  return match?.[1] ?? null;
}

export function extractHostname(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

export function registrableDomain(host: string): string {
  const clean = host.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  // Handle common 2-level ccTLDs (e.g. .co.uk, .com.au) conservatively.
  const last = parts[parts.length - 1] ?? '';
  const secondLast = parts[parts.length - 2] ?? '';
  if (last.length === 2 && (secondLast === 'co' || secondLast === 'com' || secondLast === 'org' || secondLast === 'net')) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export interface SecurityAndPulseOptions {
  fetchImpl?: typeof fetch;
  enablePhishingFeed?: boolean;
  now?: () => number;
}

/**
 * Fetches free Discord invite community stats (online ratio) and website security signals
 * (MetaMask eth-phishing-detect blacklist + public RDAP domain registration age).
 */
export class SecurityAndPulseClient {
  private readonly fetchImpl: typeof fetch;
  private readonly enablePhishingFeed: boolean;
  private readonly now: () => number;
  private phishingBlacklist: Set<string> | null = null;
  private phishingLoadedAt = 0;

  constructor(opts: SecurityAndPulseOptions = {}) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.enablePhishingFeed = opts.enablePhishingFeed ?? true;
    this.now = opts.now ?? Date.now;
  }

  async fetchDiscordPulse(discordUrl: string | null | undefined): Promise<DiscordPulse | null> {
    const code = extractDiscordInviteCode(discordUrl);
    if (!code) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DISCORD_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(
        `${DISCORD_INVITE_URL}/${encodeURIComponent(code)}?with_counts=true`,
        { headers: { Accept: 'application/json' }, signal: controller.signal },
      );
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!data) return null;

      const memberCount = typeof data.approximate_member_count === 'number'
        ? data.approximate_member_count
        : null;
      const onlineCount = typeof data.approximate_presence_count === 'number'
        ? data.approximate_presence_count
        : null;
      if (memberCount === null || onlineCount === null) return null;

      const guild = data.guild && typeof data.guild === 'object'
        ? (data.guild as Record<string, unknown>)
        : null;
      const serverName = typeof guild?.name === 'string' && guild.name.trim()
        ? guild.name.trim()
        : null;

      const onlineRatio = memberCount > 0
        ? Number(((onlineCount / memberCount) * 100).toFixed(1))
        : 0;

      return {
        inviteCode: code,
        serverName,
        memberCount,
        onlineCount,
        onlineRatio,
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async checkWebsiteSecurity(websiteUrl: string | null | undefined): Promise<SecuritySignals | null> {
    const host = extractHostname(websiteUrl);
    if (!host) return null;

    const domain = registrableDomain(host);
    const [phishingHit, domainAgeDays] = await Promise.all([
      this.checkPhishing(host),
      this.fetchRdapAgeDays(domain),
    ]);

    return {
      websiteDomain: host,
      phishingBlacklisted: phishingHit,
      phishingSource: phishingHit ? 'MetaMask eth-phishing-detect' : null,
      domainAgeDays,
    };
  }

  async checkRafflePhishing(
    raffle: { weblinkUrl?: string; description?: string },
  ): Promise<{ blacklisted: boolean; domain: string | null; source: string | null }> {
    const urls = extractRaffleCandidateUrls(raffle);
    for (const url of urls) {
      const host = extractHostname(url);
      if (!host) continue;
      if (await this.checkPhishing(host)) {
        return {
          blacklisted: true,
          domain: host,
          source: 'MetaMask eth-phishing-detect',
        };
      }
    }
    return { blacklisted: false, domain: null, source: null };
  }

  private async checkPhishing(host: string): Promise<boolean> {
    if (!this.enablePhishingFeed) return false;
    const blacklist = await this.getPhishingBlacklist();
    if (!blacklist || blacklist.size === 0) return false;

    const parts = host.split('.');
    for (let i = 0; i <= Math.max(0, parts.length - 2); i += 1) {
      const candidate = parts.slice(i).join('.');
      if (blacklist.has(candidate)) return true;
    }
    return false;
  }

  private async getPhishingBlacklist(): Promise<Set<string> | null> {
    const now = this.now();
    if (this.phishingBlacklist && now - this.phishingLoadedAt < PHISHING_CACHE_MS) {
      return this.phishingBlacklist;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PHISHING_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(METAMASK_PHISHING_CONFIG_URL, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return this.phishingBlacklist;
      const data = (await res.json().catch(() => null)) as { blacklist?: unknown } | null;
      if (!data || !Array.isArray(data.blacklist)) return this.phishingBlacklist;

      const next = new Set<string>();
      for (const item of data.blacklist) {
        if (typeof item === 'string' && item.trim()) {
          next.add(item.trim().toLowerCase());
        }
      }
      this.phishingBlacklist = next;
      this.phishingLoadedAt = now;
      return next;
    } catch (error) {
      log.debug('Could not refresh MetaMask phishing list', { message: (error as Error).message });
      return this.phishingBlacklist;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchRdapAgeDays(domain: string): Promise<number | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RDAP_TIMEOUT_MS);
    try {
      const res = await this.fetchImpl(
        `${RDAP_DOMAIN_URL}/${encodeURIComponent(domain)}`,
        {
          headers: {
            Accept: 'application/rdap+json, application/json',
            'User-Agent': 'alphabot-research/1.0',
          },
          signal: controller.signal,
        },
      );
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as {
        events?: { eventAction?: string; eventDate?: string }[];
      } | null;
      if (!data || !Array.isArray(data.events)) return null;

      const regEvent = data.events.find((e) => e.eventAction === 'registration' && e.eventDate);
      if (!regEvent?.eventDate) return null;
      const ts = Date.parse(regEvent.eventDate);
      if (!Number.isFinite(ts)) return null;
      return Math.max(0, Math.floor((this.now() - ts) / 86_400_000));
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
