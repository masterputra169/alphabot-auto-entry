import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { GET_BUDGET_PER_HOUR, type AlphabotClient } from '../api/client.js';
import type { AppConfig } from '../config.js';
import type { BlockerReport } from '../core/blocker-report.js';
import type { EntryQueue } from '../core/entry-queue.js';
import type { EntryStore } from '../core/store.js';
import {
  buildAuthorizeUrl, createState, exchangeCode, verifyState, type OAuthConfig,
} from '../discord/oauth.js';
import type { GuildDirectory } from '../discord/guilds.js';
import { log } from '../logger.js';
import type { WinAnnouncer } from '../notify/win-announcer.js';
import type { ProjectResearcher } from '../research/engine.js';
import type { AlphaRadar } from '../research/radar.js';
import type { ResearchStore } from '../research/store.js';
import type { ResearchReport } from '../research/types.js';
import { handleEvent } from './handlers.js';
import { renderResearchHtml } from './research-ui.js';
import { verifyWebhook } from './verify.js';

export interface ServerDeps {
  config: AppConfig;
  queue: Pick<EntryQueue, 'submit' | 'depth'>;
  wins: Pick<WinAnnouncer, 'announce'>;
  guilds: Pick<GuildDirectory, 'connected' | 'lastRefreshedAt' | 'saveTokens'>;
  store: Pick<
    EntryStore,
    'size' | 'enteredCount' | 'wonCount' | 'blockedByReason' | 'blockedByTask'
  > & { pendingRegistrationCount?: number };
  client: Pick<AlphabotClient, 'budgetRemaining'>;
  blockers?: Pick<BlockerReport, 'ranked' | 'pending'>;
  research?: {
    researcher: Pick<ProjectResearcher, 'researchManual'>;
    radar: Pick<AlphaRadar, 'scan'>;
    store: Pick<ResearchStore, 'list' | 'size'> & Partial<Pick<ResearchStore, 'setBookmark' | 'deleteReport'>>;
    refreshMarket?: (id: string) => Promise<{ report: ResearchReport | null; found: boolean }>;
    capabilities: {
      freeX?: boolean;
      llm: boolean;
      llmModel: string | null;
      sorsa: boolean;
      twitterApiIo: boolean;
    };
  };
  pinAuth?: {
    required: boolean;
    verify: (candidate: string) => boolean;
    onRotate?: (cb: () => void) => void;
  };
  startedAt: number;
  fetchImpl?: typeof fetch;
}

const MAX_BODY_BYTES = 1_000_000;
const SESSION_TTL_MS = 30 * 24 * 3_600_000;
const SESSION_TTL_ROTATED_MS = 24 * 3_600_000;
const SESSION_COOKIE = 'ab_research_session';
const MAX_SESSIONS = 100;
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60_000;
const PUBLIC_MARKET_MAX_REQ = 10;
const PUBLIC_MARKET_WINDOW_MS = 15 * 60_000;
const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'no-store',
};

function safeCompareSecret(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

function getClientIp(req: IncomingMessage): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return (cf.split(',')[0] ?? '').trim();
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) return (xff.split(',')[0] ?? '').trim();
  return req.socket.remoteAddress ?? 'unknown';
}

function isExternalRequest(req: IncomingMessage): boolean {
  if (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']) return true;
  const remote = req.socket.remoteAddress ?? '';
  return remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1';
}

function isHttpsRequest(req: IncomingMessage, publicBaseUrl: string | null | undefined): boolean {
  if (publicBaseUrl?.startsWith('https://')) return true;
  const proto = req.headers['x-forwarded-proto'];
  return typeof proto === 'string' && (proto.split(',')[0] ?? '').trim().toLowerCase() === 'https';
}

function sanitizePublicReport(report: ResearchReport): ResearchReport {
  const { bookmarked: _bm, reminded24hAt: _r24, reminded1hAt: _r1, ...publicFields } = report;
  return publicFields;
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function send(res: ServerResponse, status: number, body: string, contentType = 'text/plain'): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': contentType });
  res.end(body);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function oauthConfig(config: AppConfig): OAuthConfig | null {
  const { discordClientId, discordClientSecret, publicBaseUrl } = config.env;
  if (!discordClientId || !discordClientSecret || !publicBaseUrl) return null;
  return {
    clientId: discordClientId,
    clientSecret: discordClientSecret,
    redirectUri: `${publicBaseUrl}/discord/callback`,
  };
}

export function createServer(deps: ServerDeps): Server {
  const { config } = deps;
  const apiKey = config.env.alphabotApiKey;
  const researchPin = config.env.researchPin;
  const sessions = new Map<string, number>();
  const loginAttempts = new Map<string, { count: number; resetAt: number }>();
  const publicMarketLimits = new Map<string, { count: number; resetAt: number }>();
  const pinRequired = deps.pinAuth ? deps.pinAuth.required : Boolean(researchPin);
  const verifyPin = (candidate: string): boolean => {
    if (deps.pinAuth) return deps.pinAuth.verify(candidate);
    if (!researchPin) return true;
    return safeCompareSecret(candidate, researchPin);
  };
  deps.pinAuth?.onRotate?.(() => {
    sessions.clear();
  });

  const isResearchAuthenticated = (req: IncomingMessage): boolean => {
    if (!pinRequired) return true;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return false;
    const expiry = sessions.get(token);
    if (!expiry || Date.now() > expiry) {
      sessions.delete(token);
      return false;
    }
    return true;
  };

  return createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

    if (req.method === 'GET' && url.pathname === '/health') {
      const uptimeSeconds = Math.round((Date.now() - deps.startedAt) / 1000);
      if (pinRequired && !isResearchAuthenticated(req) && isExternalRequest(req)) {
        send(res, 200, JSON.stringify({ ok: true, uptimeSeconds }), 'application/json');
        return;
      }
      send(res, 200, JSON.stringify({
        ok: true,
        uptimeSeconds,
        queueDepth: deps.queue.depth,
        attempted: deps.store.size,
        entered: deps.store.enteredCount,
        won: deps.store.wonCount,
        pendingVerification: deps.store.pendingRegistrationCount ?? 0,
        researchedCount: deps.research?.store.size ?? 0,
        researchProviders: deps.research?.capabilities ?? null,
        blockedBy: deps.store.blockedByReason(),
        blockedByTask: deps.store.blockedByTask(),
        blockingServers: deps.blockers?.ranked ?? [],
        blockingServersPending: deps.blockers?.pending ?? 0,
        getBudgetRemaining: deps.client.budgetRemaining,
        discordConnected: deps.guilds.connected,
        discordRefreshedAt: deps.guilds.lastRefreshedAt,
        dryRun: config.entry.dryRun,
      }), 'application/json');
      return;
    }

    if (req.method === 'POST' && url.pathname === '/alphabot') {
      // Alphabot requires a fast 200 for every delivery, valid or not, so the
      // response goes out before any verification or handling work happens.
      void readBody(req)
        .then((raw) => {
          send(res, 200, '');

          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            log.warn('Webhook body was not valid JSON');
            return;
          }

          if (!verifyWebhook(parsed, apiKey)) {
            log.warn('Webhook hash did not verify; dropping', { from: req.socket.remoteAddress });
            return;
          }

          void handleEvent(parsed, { queue: deps.queue, wins: deps.wins })
            .catch((error: Error) => log.error('Webhook handler failed', {
              message: error.message,
            }));
        })
        .catch(() => send(res, 200, ''));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/discord/connect') {
      if (pinRequired && !isResearchAuthenticated(req)) {
        send(res, 401, 'Unauthorized. Login at /research first.');
        return;
      }
      const oauth = oauthConfig(config);
      if (!oauth) {
        send(res, 503, 'Discord OAuth is not configured. Set DISCORD_CLIENT_ID, '
          + 'DISCORD_CLIENT_SECRET and PUBLIC_BASE_URL.');
        return;
      }
      res.writeHead(302, {
        ...SECURITY_HEADERS,
        location: buildAuthorizeUrl(oauth, createState(apiKey)),
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/discord/callback') {
      const oauth = oauthConfig(config);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');

      if (!oauth) {
        send(res, 503, 'Discord OAuth is not configured.');
        return;
      }
      if (!code || !state || !verifyState(state, apiKey)) {
        send(res, 400, 'Invalid or expired OAuth state. Start again at /discord/connect.');
        return;
      }

      void exchangeCode(oauth, code, deps.fetchImpl)
        .then((tokens) => deps.guilds.saveTokens(tokens))
        .then(() => send(res, 200,
          'Discord connected. Your server list will refresh automatically.'))
        .catch((error: Error) => {
          log.error('Discord OAuth callback failed', { message: error.message });
          send(res, 502, 'Could not complete the Discord connection. Check the logs.');
        });
      return;
    }

    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/public')) {
      send(
        res,
        200,
        renderResearchHtml({
          authenticated: isResearchAuthenticated(req),
          pinRequired,
          mode: 'public',
        }),
        'text/html; charset=utf-8',
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/public/research') {
      if (!deps.research) {
        send(res, 503, JSON.stringify({ ok: false, error: 'Research engine is not enabled.' }), 'application/json');
        return;
      }
      const { capabilities, store: rStore } = deps.research;
      send(res, 200, JSON.stringify({
        ok: true,
        mode: 'public',
        capabilities: {
          freeX: Boolean(capabilities.freeX),
          llm: capabilities.llm,
          twitterApiIo: capabilities.twitterApiIo,
        },
        reports: rStore.list().filter((r) => r.trigger !== 'win').map(sanitizePublicReport),
      }), 'application/json');
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/public/market') {
      const research = deps.research;
      if (!research || !research.refreshMarket) {
        send(res, 503, JSON.stringify({ ok: false, error: 'Market tracker is not enabled.' }), 'application/json');
        return;
      }
      const refreshMarket = research.refreshMarket;
      const clientIp = getClientIp(req);
      const now = Date.now();
      const hit = publicMarketLimits.get(clientIp);
      if (hit && now > hit.resetAt) {
        publicMarketLimits.delete(clientIp);
      } else if (hit && hit.count >= PUBLIC_MARKET_MAX_REQ) {
        send(res, 429, JSON.stringify({
          ok: false,
          error: 'Terlalu sering cek floor. Coba lagi dalam beberapa menit.',
        }), 'application/json');
        return;
      }
      const nextCount = (!hit || now > hit.resetAt) ? 1 : hit.count + 1;
      const nextReset = (!hit || now > hit.resetAt) ? now + PUBLIC_MARKET_WINDOW_MS : hit.resetAt;
      if (!hit && publicMarketLimits.size >= 1000) {
        const oldest = publicMarketLimits.keys().next().value;
        if (oldest) publicMarketLimits.delete(oldest);
      }
      publicMarketLimits.set(clientIp, { count: nextCount, resetAt: nextReset });

      void readBody(req)
        .then(async (raw) => {
          const body = JSON.parse(raw || '{}') as { id?: string };
          const id = body.id?.trim();
          if (!id) {
            send(res, 400, JSON.stringify({ ok: false, error: 'id is required' }), 'application/json');
            return;
          }
          const existing = research.store.list().find((r) => r.id === id);
          if (!existing || existing.trigger === 'win') {
            send(res, 404, JSON.stringify({ ok: false, error: 'Report not found' }), 'application/json');
            return;
          }
          const result = await refreshMarket(id);
          if (!result.report || result.report.trigger === 'win') {
            send(res, 404, JSON.stringify({ ok: false, error: 'Report not found' }), 'application/json');
            return;
          }
          send(res, 200, JSON.stringify({
            ok: true,
            found: result.found,
            report: sanitizePublicReport(result.report),
          }), 'application/json');
        })
        .catch((error: Error) => {
          send(res, 400, JSON.stringify({ ok: false, error: error.message }), 'application/json');
        });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/research') {
      send(
        res,
        200,
        renderResearchHtml({
          authenticated: isResearchAuthenticated(req),
          pinRequired,
        }),
        'text/html; charset=utf-8',
      );
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/research/login') {
      const clientIp = getClientIp(req);
      const now = Date.now();
      const attempt = loginAttempts.get(clientIp);
      if (attempt && now > attempt.resetAt) {
        loginAttempts.delete(clientIp);
      } else if (attempt && attempt.count >= LOGIN_MAX_ATTEMPTS) {
        send(res, 429, JSON.stringify({
          ok: false,
          error: 'Terlalu banyak percobaan PIN gagal. Coba lagi dalam 15 menit.',
        }), 'application/json');
        return;
      }

      void readBody(req)
        .then((raw) => {
          const parsed = JSON.parse(raw || '{}') as { pin?: string };
          if (verifyPin(String(parsed.pin ?? '').trim())) {
            loginAttempts.delete(clientIp);
            const currentTime = Date.now();
            for (const [k, exp] of sessions) {
              if (currentTime > exp) sessions.delete(k);
            }
            while (sessions.size >= MAX_SESSIONS) {
              const oldest = sessions.keys().next().value;
              if (!oldest) break;
              sessions.delete(oldest);
            }
            const ttlMs = deps.pinAuth ? SESSION_TTL_ROTATED_MS : SESSION_TTL_MS;
            const token = randomBytes(32).toString('hex');
            sessions.set(token, currentTime + ttlMs);
            const secureAttr = isHttpsRequest(req, config.env.publicBaseUrl) ? '; Secure' : '';
            res.writeHead(200, {
              ...SECURITY_HEADERS,
              'content-type': 'application/json',
              'set-cookie': `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttlMs / 1000}${secureAttr}`,
            });
            res.end(JSON.stringify({ ok: true }));
            return;
          }
          const failNow = Date.now();
          const cur = loginAttempts.get(clientIp);
          if (!cur || failNow > cur.resetAt) {
            if (loginAttempts.size >= 1000) {
              const oldestIp = loginAttempts.keys().next().value;
              if (oldestIp) loginAttempts.delete(oldestIp);
            }
            loginAttempts.set(clientIp, { count: 1, resetAt: failNow + LOGIN_WINDOW_MS });
          } else {
            cur.count += 1;
          }
          send(res, 401, JSON.stringify({ ok: false, error: 'PIN tidak sesuai.' }), 'application/json');
        })
        .catch(() => send(res, 400, JSON.stringify({ ok: false, error: 'Invalid request' }), 'application/json'));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/research/logout') {
      const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
      if (token) sessions.delete(token);
      const secureAttr = isHttpsRequest(req, config.env.publicBaseUrl) ? '; Secure' : '';
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': 'application/json',
        'set-cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr}`,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (
      url.pathname === '/api/research'
      || url.pathname === '/api/radar/run'
      || url.pathname === '/api/research/bookmark'
      || url.pathname === '/api/research/delete'
      || url.pathname === '/api/research/market'
    ) {
      if (!isResearchAuthenticated(req)) {
        send(res, 401, JSON.stringify({ ok: false, error: 'Unauthorized' }), 'application/json');
        return;
      }
      if (!deps.research) {
        send(res, 503, JSON.stringify({ ok: false, error: 'Research engine is not enabled.' }), 'application/json');
        return;
      }
      const research = deps.research;

      if (req.method === 'GET' && url.pathname === '/api/research') {
        send(res, 200, JSON.stringify({
          ok: true,
          capabilities: research.capabilities,
          botStats: {
            entered: deps.store.enteredCount,
            won: deps.store.wonCount,
            pending: deps.store.pendingRegistrationCount ?? 0,
            getBudgetRemaining: deps.client.budgetRemaining,
            getBudgetMax: GET_BUDGET_PER_HOUR,
          },
          reports: research.store.list(),
        }), 'application/json');
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/research') {
        void readBody(req)
          .then(async (raw) => {
            const body = JSON.parse(raw || '{}') as { query?: string; force?: boolean; notify?: boolean };
            if (!body.query?.trim()) {
              send(res, 400, JSON.stringify({ ok: false, error: 'query is required' }), 'application/json');
              return;
            }
            const report = await research.researcher.researchManual(body.query, {
              force: body.force ?? true,
              notify: body.notify ?? false,
            });
            send(res, 200, JSON.stringify({ ok: true, report }), 'application/json');
          })
          .catch((error: Error) => {
            send(res, 500, JSON.stringify({ ok: false, error: error.message }), 'application/json');
          });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/radar/run') {
        void research.radar.scan({ forceNotify: true })
          .then((reports) => {
            send(res, 200, JSON.stringify({ ok: true, count: reports.length, reports }), 'application/json');
          })
          .catch((error: Error) => {
            send(res, 500, JSON.stringify({ ok: false, error: error.message }), 'application/json');
          });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/research/bookmark') {
        void readBody(req)
          .then(async (raw) => {
            const body = JSON.parse(raw || '{}') as { id?: string; bookmarked?: boolean };
            if (!body.id?.trim()) {
              send(res, 400, JSON.stringify({ ok: false, error: 'id is required' }), 'application/json');
              return;
            }
            const report = research.store.setBookmark
              ? await research.store.setBookmark(body.id.trim(), Boolean(body.bookmarked))
              : null;
            if (!report) {
              send(res, 404, JSON.stringify({ ok: false, error: 'Report not found' }), 'application/json');
              return;
            }
            send(res, 200, JSON.stringify({ ok: true, report }), 'application/json');
          })
          .catch((error: Error) => {
            send(res, 400, JSON.stringify({ ok: false, error: error.message }), 'application/json');
          });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/research/delete') {
        void readBody(req)
          .then(async (raw) => {
            const body = JSON.parse(raw || '{}') as { id?: string };
            if (!body.id?.trim()) {
              send(res, 400, JSON.stringify({ ok: false, error: 'id is required' }), 'application/json');
              return;
            }
            const deleted = research.store.deleteReport
              ? await research.store.deleteReport(body.id.trim())
              : false;
            send(res, 200, JSON.stringify({ ok: true, deleted }), 'application/json');
          })
          .catch((error: Error) => {
            send(res, 400, JSON.stringify({ ok: false, error: error.message }), 'application/json');
          });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/api/research/market') {
        void readBody(req)
          .then(async (raw) => {
            const body = JSON.parse(raw || '{}') as { id?: string };
            if (!body.id?.trim()) {
              send(res, 400, JSON.stringify({ ok: false, error: 'id is required' }), 'application/json');
              return;
            }
            if (!research.refreshMarket) {
              send(res, 503, JSON.stringify({ ok: false, error: 'Market tracker is not enabled.' }), 'application/json');
              return;
            }
            const result = await research.refreshMarket(body.id.trim());
            if (!result.report) {
              send(res, 404, JSON.stringify({ ok: false, error: 'Report not found' }), 'application/json');
              return;
            }
            send(res, 200, JSON.stringify({ ok: true, found: result.found, report: result.report }), 'application/json');
          })
          .catch((error: Error) => {
            send(res, 400, JSON.stringify({ ok: false, error: error.message }), 'application/json');
          });
        return;
      }
    }

    send(res, 404, 'Not found');
  });
}
