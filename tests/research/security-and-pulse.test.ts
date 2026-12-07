import { describe, expect, it, vi } from 'vitest';
import {
  extractDiscordInviteCode,
  extractHostname,
  extractRaffleCandidateUrls,
  registrableDomain,
  SecurityAndPulseClient,
} from '../../src/research/security-and-pulse.js';

describe('SecurityAndPulseClient & helpers', () => {
  it('extracts Discord invite codes and website domains cleanly', () => {
    expect(extractDiscordInviteCode('https://discord.gg/moonterium')).toBe('moonterium');
    expect(extractDiscordInviteCode('https://discord.com/invite/alpha-nft')).toBe('alpha-nft');
    expect(extractDiscordInviteCode('https://discordapp.com/invite/Beta123')).toBe('Beta123');
    expect(extractDiscordInviteCode('https://x.com/moonterium')).toBeNull();

    expect(extractHostname('https://www.app.moonterium.com/mint')).toBe('app.moonterium.com');
    expect(registrableDomain('sub.moonterium.com')).toBe('moonterium.com');
  });

  it('fetches Discord invite stats and calculates onlineRatio', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain('/invites/alpha-club?with_counts=true');
      return new Response(JSON.stringify({
        approximate_member_count: 2000,
        approximate_presence_count: 350,
        guild: { name: 'Alpha Club' },
      }), { status: 200 });
    });

    const client = new SecurityAndPulseClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const pulse = await client.fetchDiscordPulse('https://discord.gg/alpha-club');
    expect(pulse).toEqual({
      inviteCode: 'alpha-club',
      serverName: 'Alpha Club',
      memberCount: 2000,
      onlineCount: 350,
      onlineRatio: 17.5,
    });
  });

  it('detects MetaMask phishing blacklist matches and computes RDAP domain age', async () => {
    const now = Date.parse('2026-12-06T00:00:00Z');
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('eth-phishing-detect')) {
        return new Response(JSON.stringify({ blacklist: ['evil-mint.xyz'] }), { status: 200 });
      }
      if (url.includes('rdap.org/domain/evil-mint.xyz')) {
        return new Response(JSON.stringify({
          events: [{ eventAction: 'registration', eventDate: '2026-12-01T00:00:00Z' }],
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const client = new SecurityAndPulseClient({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
    });
    const sec = await client.checkWebsiteSecurity('https://claim.evil-mint.xyz/connect');
    expect(sec).toEqual({
      websiteDomain: 'claim.evil-mint.xyz',
      phishingBlacklisted: true,
      phishingSource: 'MetaMask eth-phishing-detect',
      domainAgeDays: 5,
    });
  });

  it('extracts non-platform raffle URLs and flags blacklisted phishing domains', async () => {
    const urls = extractRaffleCandidateUrls({
      weblinkUrl: 'https://claim.evil-mint.xyz/mint',
      description: 'Join via https://alphabot.app/r1 and backup https://safeproject.xyz/info.',
    });
    expect(urls).toEqual(['https://claim.evil-mint.xyz/mint', 'https://safeproject.xyz/info']);

    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('eth-phishing-detect')) {
        return new Response(JSON.stringify({ blacklist: ['evil-mint.xyz'] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new SecurityAndPulseClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const hit = await client.checkRafflePhishing({
      weblinkUrl: 'https://claim.evil-mint.xyz/mint',
      description: 'Claim now',
    });
    expect(hit).toEqual({
      blacklisted: true,
      domain: 'claim.evil-mint.xyz',
      source: 'MetaMask eth-phishing-detect',
    });

    const clean = await client.checkRafflePhishing({
      weblinkUrl: 'https://safeproject.xyz',
    });
    expect(clean.blacklisted).toBe(false);
  });
});
