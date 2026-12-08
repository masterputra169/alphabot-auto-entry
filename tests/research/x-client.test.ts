import { describe, expect, it, vi } from 'vitest';
import { extractTwitterHandle, XResearchClient } from '../../src/research/x-client.js';

describe('extractTwitterHandle', () => {
  it('extracts handles from x.com, twitter.com, @handles, and rejects non-profile paths', () => {
    expect(extractTwitterHandle('https://twitter.com/moonterium')).toBe('moonterium');
    expect(extractTwitterHandle('https://x.com/Asphodel_NFT?s=20')).toBe('Asphodel_NFT');
    expect(extractTwitterHandle('@SorsaApp')).toBe('SorsaApp');
    expect(extractTwitterHandle('https://x.com/i/communities/123')).toBeNull();
    expect(extractTwitterHandle('')).toBeNull();
  });
});

describe('XResearchClient', () => {
  it('returns null when all providers are disabled', async () => {
    const client = new XResearchClient({ enableFreeProviders: false });
    expect(client.enabled).toBe(false);
    await expect(client.lookup('moonterium')).resolves.toBeNull();
  });

  it('fetches FxTwitter, Ethos Network v2, and project website metadata for free with zero keys', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === 'https://api.fxtwitter.com/Moonterium') {
        return new Response(JSON.stringify({
          user: {
            followers: 1361,
            following: 13,
            tweets: 25,
            description: 'Building a multichain prediction market',
            joined: 'Mon Aug 10 10:12:51 +0000 2020',
            verification: { verified: true },
            website: { url: 'https://moonterium.com' },
          },
        }), { status: 200 });
      }
      if (url === 'https://api.ethos.network/api/v2/user/by/x/Moonterium') {
        return new Response(JSON.stringify({
          score: 1620,
          influenceFactor: 210,
          influenceFactorPercentile: 95,
          stats: {
            review: { received: { positive: 7, neutral: 1, negative: 0 } },
            vouchTotals: [{ count: { received: 4 } }],
          },
        }), { status: 200 });
      }
      if (url === 'https://moonterium.com') {
        return new Response(
          '<html><head><title>Moonterium</title><meta name="description" content="Onchain prediction market protocol"></head></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(client.hasFreeProviders).toBe(true);
    const snap = await client.lookup('https://x.com/Moonterium');

    expect(snap).not.toBeNull();
    expect(snap?.followers).toBe(1361);
    expect(snap?.ethosScore).toBe(1620);
    expect(snap?.ethosReviews?.positive).toBe(7);
    expect(snap?.ethosVouches).toBe(4);
    expect(snap?.websiteUrl).toBe('https://moonterium.com');
    expect(snap?.websiteSummary).toBe('Moonterium — Onchain prediction market protocol');
    expect(snap?.accountAgeDays).toBeGreaterThan(365);
    expect(snap?.sources).toEqual(['fxtwitter', 'ethos']);
  });

  it('skips unsafe or redirector website URLs during free lookup', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.fxtwitter.com/')) {
        return new Response(JSON.stringify({
          user: { followers: 500, website: { url: 'https://t.co/abc' } },
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const snap = await client.lookup('safe_test');
    expect(snap?.websiteSummary).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('combines Sorsa v3 metrics and twitterapi.io recent tweets and watched KOLs', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      if (url.startsWith('https://api.sorsa.io/v3/score')) {
        expect(headers.ApiKey).toBe('sorsa-key');
        return new Response(JSON.stringify({ score: 820 }), { status: 200 });
      }
      if (url.startsWith('https://api.sorsa.io/v3/info')) {
        return new Response(JSON.stringify({ followers_count: 15000, friends_count: 80 }), { status: 200 });
      }
      if (url.startsWith('https://api.sorsa.io/v3/about')) {
        return new Response(JSON.stringify({ username_changes: 1 }), { status: 200 });
      }
      if (url.startsWith('https://api.sorsa.io/v3/followers-stats')) {
        return new Response(JSON.stringify({
          smart_followers: 24,
          top_followers: [{ username: 'AlphaKOL' }],
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/info')) {
        expect(headers['X-API-Key']).toBe('twio-key');
        return new Response(JSON.stringify({
          data: { description: 'Built with @AlphaKOL', isBlueVerified: true },
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/last_tweets')) {
        return new Response(JSON.stringify({
          tweets: [
            { text: 'Free mint details tomorrow!', likeCount: 200, retweetCount: 50, replyCount: 20, viewCount: 5000 },
          ],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({
      sorsaApiKey: 'sorsa-key',
      twitterApiIoKey: 'twio-key',
      watchedKols: ['@alphakol'],
      enableFreeProviders: false,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const snap = await client.lookup('https://x.com/TestProject');
    expect(snap).not.toBeNull();
    expect(snap?.sorsaScore).toBe(820);
    expect(snap?.followers).toBe(15000);
    expect(snap?.smartFollowers).toBe(24);
    expect(snap?.topFollowers).toEqual(['AlphaKOL']);
    expect(snap?.usernameChanges).toBe(1);
    expect(snap?.recentTweets).toHaveLength(1);
    expect(snap?.avgEngagementRate).toBe(1.8);
    expect(snap?.matchedKols).toEqual(['alphakol']);
    expect(snap?.sources).toEqual(['sorsa', 'twitterapi.io']);
  });

  it('skips twitterapi.io user/info when FxTwitter already supplies profile and fetches community mentions', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === 'https://api.fxtwitter.com/Moonterium') {
        return new Response(JSON.stringify({
          user: {
            followers: 2500,
            following: 15,
            tweets: 40,
            description: 'Multichain prediction market',
            joined: 'Mon Aug 10 10:12:51 +0000 2025',
          },
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/info')) {
        throw new Error('Should not call twitter/user/info when FxTwitter populated followers and bio');
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/last_tweets')) {
        return new Response(JSON.stringify({
          tweets: [
            { text: 'Season 1 live', likeCount: 100, retweetCount: 25, replyCount: 10, viewCount: 2000 },
          ],
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/tweet/advanced_search')) {
        return new Response(JSON.stringify({
          tweets: [
            {
              text: 'Watching @Moonterium closely',
              likeCount: 50,
              retweetCount: 10,
              replyCount: 5,
              views: 1200,
              author: { userName: 'WatchedKOL' },
            },
          ],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({
      twitterApiIoKey: 'twio-key',
      watchedKols: ['@watchedkol'],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const snap = await client.lookup('Moonterium');
    expect(snap?.followers).toBe(2500);
    expect(snap?.recentTweets).toHaveLength(1);
    expect(snap?.communityMentions).toHaveLength(1);
    expect(snap?.communityMentions?.[0]?.author).toBe('WatchedKOL');
    expect(snap?.matchedKols).toEqual(['watchedkol']);
    expect(snap?.sources).toEqual(['fxtwitter', 'twitterapi.io']);
  });

  it('blocks SSRF redirects from public HTTPS websites to loopback or private hosts', async () => {
    const calledUrls: string[] = [];
    const fetchImpl = vi.fn(async (input: string) => {
      calledUrls.push(input);
      if (input.startsWith('https://api.fxtwitter.com/')) {
        return new Response(JSON.stringify({
          code: 200,
          user: {
            name: 'RedirectTest',
            followers: 500,
            following: 20,
            tweets: 10,
            description: 'Test',
            website: { url: 'https://safeproject.xyz' },
          },
        }), { status: 200 });
      }
      if (input === 'https://safeproject.xyz') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/latest/meta-data' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const snap = await client.lookup('RedirectTest');
    expect(snap?.websiteUrl).toBe('https://safeproject.xyz');
    expect(snap?.websiteSummary).toBeNull();
    expect(calledUrls.some((u) => u.includes('127.0.0.1'))).toBe(false);
  });

  it('matches ecosystem builders and security investigators across community mentions', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.fxtwitter.com/')) {
        return new Response(JSON.stringify({
          code: 200,
          user: {
            name: 'BaseBuild',
            followers: 4000,
            following: 100,
            tweets: 50,
            description: 'Built by @jessepollak on Base',
          },
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/last_tweets')) {
        return new Response(JSON.stringify({ tweets: [] }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/tweet/advanced_search')) {
        return new Response(JSON.stringify({
          tweets: [
            { text: 'Check @zachxbt on this drainer!', likeCount: 30, retweetCount: 5, replyCount: 2, author: { userName: 'alice' } },
            { text: 'Cool mint', likeCount: 20, retweetCount: 4, replyCount: 1, author: { userName: 'keoneHD' } },
          ],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({
      twitterApiIoKey: 'twio-key',
      ecosystemBuilders: ['@jessepollak', '@keonehd'],
      investigatorAccounts: ['@zachxbt'],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const snap = await client.lookup('BaseBuild');
    expect(snap?.matchedBuilders).toEqual(['jessepollak', 'keonehd']);
    expect(snap?.investigatorMentions).toEqual(['zachxbt']);
  });

  it('matches curated alpha callers strictly via @handle, author, or topFollowers (no prose false positives)', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.fxtwitter.com/')) {
        return new Response(JSON.stringify({
          code: 200,
          user: {
            name: 'AlphaMint',
            followers: 3000,
            following: 50,
            tweets: 20,
            description: 'Organic alpha caller group and zenacademy prose word without @',
          },
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/user/last_tweets')) {
        return new Response(JSON.stringify({
          tweets: [
            { text: 'Collab with @cookerflips soon', likeCount: 10, retweetCount: 2, replyCount: 1, viewCount: 200 },
          ],
        }), { status: 200 });
      }
      if (url.startsWith('https://api.twitterapi.io/twitter/tweet/advanced_search')) {
        return new Response(JSON.stringify({
          tweets: [
            { text: 'Early alpha mint worth watching', likeCount: 25, retweetCount: 4, replyCount: 2, author: { userName: 'PastelAlpha' } },
          ],
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({
      twitterApiIoKey: 'twio-key',
      alphaCallers: ['@zenacademy', '@cookerflips', '@pastelalpha'],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const snap = await client.lookup('AlphaMint');
    expect(snap?.matchedAlphaCallers).toEqual(['cookerflips', 'pastelalpha']);
  });

  it('skips Sorsa and twitterapi.io when includePaidProviders is false (Light Refresh)', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.sorsa.io/') || url.startsWith('https://api.twitterapi.io/')) {
        throw new Error(`Paid provider should be skipped on Light Refresh: ${url}`);
      }
      if (url === 'https://api.fxtwitter.com/Moonterium') {
        return new Response(JSON.stringify({
          user: { followers: 2200, following: 10, tweets: 30, description: 'Free check' },
        }), { status: 200 });
      }
      if (url === 'https://api.ethos.network/api/v2/user/by/x/Moonterium') {
        return new Response(JSON.stringify({ score: 1510 }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    });

    const client = new XResearchClient({
      sorsaApiKey: 'sorsa-key',
      twitterApiIoKey: 'twio-key',
      enableFreeProviders: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const snap = await client.lookup('Moonterium', { includePaidProviders: false });
    expect(snap?.followers).toBe(2200);
    expect(snap?.ethosScore).toBe(1510);
    expect(snap?.sources).toEqual(['fxtwitter', 'ethos']);
  });
});
