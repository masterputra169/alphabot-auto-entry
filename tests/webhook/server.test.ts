import { describe, expect, it, vi, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createServer, type ServerDeps } from '../../src/webhook/server.js';
import type { AppConfig } from '../../src/config.js';

const KEY = 'server-test-key';

const config = (envOver: Partial<AppConfig['env']> = {}): AppConfig => ({
  poll: {
    enabled: false, intervalSeconds: 600, pageSize: 50,
    resolveDiscordRequirements: true, maxResolvesPerCycle: 10,
  },
  entry: {
    delayMs: 700, dryRun: false, skipCaptcha: true, skipNftHolding: true,
    skipTokenGated: true, allowedBlockchains: [], excludeKeywords: [], minWinnerCount: 0,
    retryHours: 6,
  },
  discord: {
    requireGuildWhitelist: true, guildMatchMode: 'any',
    guildIds: [], refreshHours: 6,
  },
  submission: { mintAddress: null, discordId: null, twitterId: null, telegramId: null },
  env: {
    alphabotApiKey: KEY, port: 0, dataDir: './data', publicBaseUrl: 'https://app.test',
    discordClientId: 'cid', discordClientSecret: 'csecret',
    notifyWebhookUrl: null, winWebhookUrl: null, winMention: null,
    rafflePassword: null, ...envOver,
  },
});

let server: Server | null = null;

function start(over: Partial<ServerDeps> = {}) {
  const submit = vi.fn();
  const saveTokens = vi.fn(async () => {});
  server = createServer({
    config: config(),
    queue: { submit, depth: 0 },
    wins: { announce: vi.fn(async () => {}) } as never,
    guilds: { connected: true, lastRefreshedAt: 1, saveTokens } as never,
    store: { size: 3, enteredCount: 2, wonCount: 1, 
      blockedByReason: () => ({ opportunity_ended: 1 }),
      blockedByTask: () => ({ discord: 4 }) },
    client: { budgetRemaining: 27 },
    blockers: { ranked: [{ id: 'g1', label: 'ZeroLabs', raffles: 5, invite: null, roles: [] }], pending: 2 },
    startedAt: Date.now(),
    ...over,
  } as ServerDeps);
  server.listen(0);
  const { port } = server.address() as AddressInfo;
  return { base: `http://127.0.0.1:${port}`, submit, saveTokens };
}

afterEach(() => {
  server?.close();
  server = null;
});

function signedBody(event: string, data: unknown = {}) {
  const timestamp = Date.now();
  const hash = createHmac('sha256', KEY).update(`${event}\n${timestamp}`).digest('hex');
  return JSON.stringify({ event, timestamp, hash, data });
}

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('server', () => {
  it('answers GET /health with status json', async () => {
    const { base } = start();
    const response = await fetch(`${base}/health`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.attempted).toBe(3);
    expect(body.entered).toBe(2);
    expect(body.won).toBe(1);
    expect(body.pendingVerification).toBe(0);
    expect(body.blockedBy).toEqual({ opportunity_ended: 1 });
    expect(body.blockedByTask).toEqual({ discord: 4 });
    expect(body.blockingServers).toEqual([
      { id: 'g1', label: 'ZeroLabs', raffles: 5, invite: null, roles: [] },
    ]);
    expect(body.blockingServersPending).toBe(2);
    expect(body.getBudgetRemaining).toBe(27);
    expect(body.discordConnected).toBe(true);
  });

  it('accepts a correctly signed raffle:active and queues it', async () => {
    const { base, submit } = start();
    const response = await fetch(`${base}/alphabot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: signedBody('raffle:active', { raffle: { slug: 'r1', name: 'R1', status: 'active' } }),
    });
    expect(response.status).toBe(200);
    await settle();
    expect(submit).toHaveBeenCalledOnce();
  });

  it('answers 200 to a signed webhook:test so alphabot saves the url', async () => {
    const { base } = start();
    const response = await fetch(`${base}/alphabot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: signedBody('webhook:test'),
    });
    expect(response.status).toBe(200);
  });

  it('answers 200 but ignores a badly signed webhook', async () => {
    const { base, submit } = start();
    const response = await fetch(`${base}/alphabot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'raffle:active', timestamp: 1, hash: 'nope', data: {} }),
    });
    expect(response.status).toBe(200);
    await settle();
    expect(submit).not.toHaveBeenCalled();
  });

  it('answers 200 to malformed json', async () => {
    const { base } = start();
    const response = await fetch(`${base}/alphabot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect(response.status).toBe(200);
  });

  it('redirects /discord/connect to discord', async () => {
    const { base } = start();
    const response = await fetch(`${base}/discord/connect`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') as string);
    expect(location.host).toBe('discord.com');
    expect(location.searchParams.get('scope')).toBe('identify guilds');
    expect(location.searchParams.get('redirect_uri')).toBe('https://app.test/discord/callback');
  });

  it('reports 503 on /discord/connect when oauth is not configured', async () => {
    const { base } = start({ config: config({ discordClientId: null }) });
    const response = await fetch(`${base}/discord/connect`, { redirect: 'manual' });
    expect(response.status).toBe(503);
  });

  it('rejects a callback with an invalid state', async () => {
    const { base } = start();
    const response = await fetch(`${base}/discord/callback?code=x&state=bogus`);
    expect(response.status).toBe(400);
  });

  it('rejects a callback with no code', async () => {
    const { base } = start();
    expect((await fetch(`${base}/discord/callback`)).status).toBe(400);
  });

  it('saves tokens when the callback succeeds', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      access_token: 'at', refresh_token: 'rt', expires_in: 604800,
    }), { status: 200 }));

    // Reuse the server's own state generator by hitting /discord/connect first.
    const { base, saveTokens } = start({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const redirect = await fetch(`${base}/discord/connect`, { redirect: 'manual' });
    const state = new URL(redirect.headers.get('location') as string).searchParams.get('state');

    const response = await fetch(`${base}/discord/callback?code=abc&state=${state}`);

    expect(response.status).toBe(200);
    expect(saveTokens).toHaveBeenCalledOnce();
  });

  it('reports 502 when discord rejects the code exchange', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"invalid_grant"}', { status: 400 }));
    const { base } = start({ fetchImpl: fetchImpl as unknown as typeof fetch });
    const redirect = await fetch(`${base}/discord/connect`, { redirect: 'manual' });
    const state = new URL(redirect.headers.get('location') as string).searchParams.get('state');

    const response = await fetch(`${base}/discord/callback?code=bad&state=${state}`);
    expect(response.status).toBe(502);
  });

  it('returns 404 for unknown routes', async () => {
    const { base } = start();
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('serves /research and protects /api/research when RESEARCH_PIN is set', async () => {
    const researchManual = vi.fn(async (query: string) => ({
      id: 'manual-1',
      project: { name: query },
      overallScore: 72,
      verdict: 'CHASE_WL',
    }));
    const scan = vi.fn(async () => []);
    const { base } = start({
      config: config({ researchPin: '123456' }),
      research: {
        researcher: { researchManual } as never,
        radar: { scan } as never,
        store: { list: () => [], size: 0 } as never,
        capabilities: {
          freeX: true, llm: true, llmModel: 'gemini:gemini-2.5-flash', sorsa: true, twitterApiIo: false,
        },
      },
    });

    const html = await (await fetch(`${base}/research`)).text();
    expect(html).toContain('Security PIN');

    expect((await fetch(`${base}/api/research`)).status).toBe(401);

    const loginRes = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: '123456' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';

    const listRes = await fetch(`${base}/api/research`, { headers: { cookie } });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.capabilities.llm).toBe(true);

    const postRes = await fetch(`${base}/api/research`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ query: '@moonterium' }),
    });
    expect(postRes.status).toBe(200);
    expect(researchManual).toHaveBeenCalledWith('@moonterium', { force: true, notify: false });

    const radarRes = await fetch(`${base}/api/radar/run`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(radarRes.status).toBe(200);
    expect(scan).toHaveBeenCalledWith({ forceNotify: true });
  });

  it('supports dynamic pinAuth and clears sessions on password rotation', async () => {
    let activePin = 'INIT1234';
    let triggerRotate: (() => void) | undefined;
    const { base } = start({
      pinAuth: {
        required: true,
        verify: (candidate) => candidate === activePin,
        onRotate: (cb) => { triggerRotate = cb; },
      },
      research: {
        researcher: { researchManual: vi.fn() } as never,
        radar: { scan: vi.fn(async () => []) } as never,
        store: { list: () => [], size: 0 } as never,
        capabilities: { freeX: true, llm: false, llmModel: null, sorsa: false, twitterApiIo: false },
      },
    });

    const badLogin = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: 'WRONG' }),
    });
    expect(badLogin.status).toBe(401);

    const okLogin = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: 'INIT1234' }),
    });
    expect(okLogin.status).toBe(200);
    const cookie = okLogin.headers.get('set-cookie')?.split(';')[0] ?? '';

    expect((await fetch(`${base}/api/research`, { headers: { cookie } })).status).toBe(200);

    // Rotate password -> existing session cookie is invalidated.
    activePin = 'NEXT5678';
    triggerRotate?.();
    expect((await fetch(`${base}/api/research`, { headers: { cookie } })).status).toBe(401);

    const newLogin = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: 'NEXT5678' }),
    });
    expect(newLogin.status).toBe(200);
  });

  it('returns botStats and handles bookmark/delete endpoints', async () => {
    const setBookmark = vi.fn(async (id: string, bookmarked: boolean) => ({
      id,
      bookmarked,
      project: { name: 'Alpha' },
    }));
    const deleteReport = vi.fn(async () => true);

    const { base } = start({
      research: {
        researcher: { researchManual: vi.fn() } as never,
        radar: { scan: vi.fn(async () => []) } as never,
        store: { list: () => [], size: 0, setBookmark, deleteReport } as never,
        capabilities: { freeX: true, llm: false, llmModel: null, sorsa: false, twitterApiIo: false },
      },
    });

    const listRes = await (await fetch(`${base}/api/research`)).json();
    expect(listRes.botStats).toEqual({
      entered: 2,
      won: 1,
      pending: 0,
      getBudgetRemaining: 27,
      getBudgetMax: 28,
    });

    const bmRes = await fetch(`${base}/api/research/bookmark`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'p1', bookmarked: true }),
    });
    expect(bmRes.status).toBe(200);
    expect(setBookmark).toHaveBeenCalledWith('p1', true);

    const delRes = await fetch(`${base}/api/research/delete`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'p1' }),
    });
    expect(delRes.status).toBe(200);
    expect(deleteReport).toHaveBeenCalledWith('p1');
  });

  it('enforces security headers, login rate limiting, auth on /discord/connect, and minimal external /health', async () => {
    const { base } = start({
      pinAuth: {
        required: true,
        verify: (candidate) => candidate === 'SECRET99',
      },
      research: {
        researcher: { researchManual: vi.fn() } as never,
        radar: { scan: vi.fn(async () => []) } as never,
        store: { list: () => [], size: 0 } as never,
        capabilities: { freeX: true, llm: false, llmModel: null, sorsa: false, twitterApiIo: false },
      },
    });

    const uiRes = await fetch(`${base}/research`);
    expect(uiRes.headers.get('x-frame-options')).toBe('DENY');
    expect(uiRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(uiRes.headers.get('referrer-policy')).toBe('no-referrer');
    expect(uiRes.headers.get('cache-control')).toBe('no-store');

    const unauthConnect = await fetch(`${base}/discord/connect`, { redirect: 'manual' });
    expect(unauthConnect.status).toBe(401);

    const extHealth = await fetch(`${base}/health`, {
      headers: { 'cf-connecting-ip': '203.0.113.10' },
    });
    expect(extHealth.status).toBe(200);
    const extHealthBody = await extHealth.json() as Record<string, unknown>;
    expect(extHealthBody.ok).toBe(true);
    expect(typeof extHealthBody.uptimeSeconds).toBe('number');
    expect(extHealthBody).not.toHaveProperty('entered');
    expect(extHealthBody).not.toHaveProperty('blockedBy');

    for (let i = 0; i < 5; i += 1) {
      const fail = await fetch(`${base}/api/research/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.77' },
        body: JSON.stringify({ pin: 'WRONG' }),
      });
      expect(fail.status).toBe(401);
    }
    const locked = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.77' },
      body: JSON.stringify({ pin: 'SECRET99' }),
    });
    expect(locked.status).toBe(429);

    const okLogin = await fetch(`${base}/api/research/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.88' },
      body: JSON.stringify({ pin: 'SECRET99' }),
    });
    expect(okLogin.status).toBe(200);
    const setCookie = okLogin.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Secure');
    const cookie = setCookie.split(';')[0] ?? '';

    const authHealth = await fetch(`${base}/health`, {
      headers: { 'cf-connecting-ip': '203.0.113.88', cookie },
    });
    const authHealthBody = await authHealth.json() as Record<string, unknown>;
    expect(authHealthBody).toHaveProperty('entered');
  });

  it('serves POST /api/research/market to refresh floor price & ROI', async () => {
    const refreshMarket = vi.fn(async (id: string) => ({
      found: true,
      report: {
        id,
        market: {
          collectionId: 'alpha',
          marketplace: 'coingecko',
          floorNative: 0.25,
          nativeSymbol: 'ETH',
          floorUsd: 750,
          volume24hUsd: 5000,
          change24hPct: 5,
          listedCount: null,
          roiMultiple: 5,
          roiLabel: '5x (+400%)',
          fetchedAt: Date.now(),
        },
      } as never,
    }));

    const { base } = start({
      research: {
        researcher: { researchManual: vi.fn() } as never,
        radar: { scan: vi.fn(async () => []) } as never,
        store: { list: () => [], size: 0 } as never,
        refreshMarket,
        capabilities: { freeX: true, llm: false, llmModel: null, sorsa: false, twitterApiIo: false },
      },
    });

    const res = await fetch(`${base}/api/research/market`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'alpha-1' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; found: boolean; report: { id: string } };
    expect(body.ok).toBe(true);
    expect(body.found).toBe(true);
    expect(body.report.id).toBe('alpha-1');
    expect(refreshMarket).toHaveBeenCalledWith('alpha-1');
  });

  it('serves read-only public Alpha Radar routes while keeping admin endpoints locked', async () => {
    const reports = [
      {
        id: 'r-radar',
        trigger: 'radar',
        researchedAt: 1000,
        overallScore: 76,
        bookmarked: true,
        reminded24hAt: 123,
        project: { name: 'Public Alpha' },
      },
      {
        id: 'r-win',
        trigger: 'win',
        researchedAt: 2000,
        overallScore: 88,
        project: { name: 'Private Win' },
      },
    ];
    const refreshMarket = vi.fn(async (id: string) => ({
      found: true,
      report: { ...reports[0], id, market: { floorNative: 0.5, nativeSymbol: 'ETH' } } as never,
    }));

    const { base } = start({
      pinAuth: {
        required: true,
        verify: (candidate) => candidate === 'ADMIN99',
      },
      research: {
        researcher: { researchManual: vi.fn() } as never,
        radar: { scan: vi.fn(async () => []) } as never,
        store: { list: () => reports as never, size: reports.length },
        refreshMarket,
        capabilities: { freeX: true, llm: true, llmModel: 'secret-model', sorsa: false, twitterApiIo: true },
      },
    });

    const rootHtml = await (await fetch(`${base}/`)).text();
    const pubHtml = await (await fetch(`${base}/public`)).text();
    expect(rootHtml).toContain('id="publicModeBadge"');
    expect(rootHtml).not.toContain('id="researchForm"');
    expect(pubHtml).toContain('id="publicModeBadge"');

    const pubRes = await fetch(`${base}/api/public/research`);
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json() as {
      ok: boolean;
      mode: string;
      botStats?: unknown;
      capabilities: Record<string, unknown>;
      reports: Record<string, unknown>[];
    };
    expect(pubJson.ok).toBe(true);
    expect(pubJson.mode).toBe('public');
    expect(pubJson).not.toHaveProperty('botStats');
    expect(pubJson.capabilities).not.toHaveProperty('llmModel');
    expect(pubJson.reports).toHaveLength(1);
    expect(pubJson.reports[0]?.id).toBe('r-radar');
    expect(pubJson.reports[0]).not.toHaveProperty('bookmarked');
    expect(pubJson.reports[0]).not.toHaveProperty('reminded24hAt');

    const winMarketRes = await fetch(`${base}/api/public/market`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9' },
      body: JSON.stringify({ id: 'r-win' }),
    });
    expect(winMarketRes.status).toBe(404);

    for (let i = 0; i < 9; i += 1) {
      const mRes = await fetch(`${base}/api/public/market`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9' },
        body: JSON.stringify({ id: 'r-radar' }),
      });
      expect(mRes.status).toBe(200);
    }
    const rateLimited = await fetch(`${base}/api/public/market`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9' },
      body: JSON.stringify({ id: 'r-radar' }),
    });
    expect(rateLimited.status).toBe(429);

    expect((await fetch(`${base}/api/research`, { method: 'POST', body: '{"query":"x"}' })).status).toBe(401);
    expect((await fetch(`${base}/api/radar/run`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${base}/api/research/delete`, { method: 'POST', body: '{"id":"r-radar"}' })).status).toBe(401);
  });
});
