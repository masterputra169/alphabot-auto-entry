import { readFileSync } from 'node:fs';
import { z } from 'zod';

const MIN_POLL_SECONDS = 120;

const fileSchema = z.object({
  poll: z.object({
    enabled: z.boolean(),
    intervalSeconds: z.number().int().min(
      MIN_POLL_SECONDS,
      `poll.intervalSeconds must be >= ${MIN_POLL_SECONDS} to stay inside the 30 GET/hour limit`,
    ),
    pageSize: z.number().int().min(1).max(50),
    resolveDiscordRequirements: z.boolean(),
    maxResolvesPerCycle: z.number().int().min(0).max(24),
    /** How often to ask Alphabot which raffles were won. 0 disables it. */
    reconcileWinsHours: z.number().min(0).max(168),
  }),
  entry: z.object({
    delayMs: z.number().int().min(100),
    dryRun: z.boolean(),
    skipCaptcha: z.boolean(),
    skipNftHolding: z.boolean(),
    skipTokenGated: z.boolean(),
    allowedBlockchains: z.array(z.string()),
    excludeKeywords: z.array(z.string()),
    minWinnerCount: z.number().int().min(0),
    retryHours: z.number().min(0).max(168),
    /**
     * Ceiling for the retry delay. Each further decline for the same reason
     * doubles the wait, so a raffle nobody is going to unblock stops costing
     * an attempt every few hours.
     */
    maxRetryHours: z.number().min(0).max(168),
  }),
  notify: z.object({
    /** How often to post the "servers worth joining" digest. 0 disables it. */
    blockerDigestHours: z.number().min(0).max(168),
    /** How many servers that digest names. */
    blockerDigestSize: z.number().int().min(1).max(25),
  }),
  discord: z.object({
    requireGuildWhitelist: z.boolean(),
    guildMatchMode: z.enum(['any', 'all']),
    guildIds: z.array(z.string()),
    refreshHours: z.number().min(0).max(168),
  }),
  submission: z.object({
    mintAddress: z.string().nullable(),
    discordId: z.string().nullable(),
    twitterId: z.string().nullable(),
    telegramId: z.string().nullable(),
  }),
  research: z.object({
    enabled: z.boolean().default(true),
    autoResearchWins: z.boolean().default(true),
    radarEnabled: z.boolean().default(true),
    radarIntervalHours: z.number().min(1).max(168).default(6),
    radarMaxProjectsPerCycle: z.number().int().min(1).max(20).default(5),
    radarMinEntries: z.number().int().min(0).default(25),
    cacheHours: z.number().min(1).max(720).default(72),
    smartRefreshEnabled: z.boolean().default(true),
    smartRefreshIntervalHours: z.number().min(1).max(168).default(12),
    smartRefreshMaxPerCycle: z.number().int().min(1).max(20).default(5),
    smartRefreshMaxFullPerDay: z.number().int().min(0).max(20).default(4),
    watchedKols: z.array(z.string()).default([]),
    ecosystemBuilders: z.array(z.string()).default([]),
    investigatorAccounts: z.array(z.string()).default([]),
    alphaCallers: z.array(z.string()).default([]),
    preferredChains: z.array(z.string()).default([
      'ETH', 'SOL', 'BASE', 'ABS', 'MONAD', 'MEGA', 'HYPE', 'BTC', 'BERA', 'RH',
    ]),
  }).default({}),
});

export type FileConfig = z.infer<typeof fileSchema>;

export interface EnvConfig {
  alphabotApiKey: string;
  port: number;
  dataDir: string;
  publicBaseUrl: string | null;
  discordClientId: string | null;
  discordClientSecret: string | null;
  notifyWebhookUrl: string | null;
  /** Channel dedicated to wins. Falls back to `notifyWebhookUrl` when unset. */
  winWebhookUrl: string | null;
  /** Channel dedicated to daily required Discord server alerts. Falls back to `notifyWebhookUrl`. */
  blockerWebhookUrl: string | null;
  /** Sent as message content beside a win embed, e.g. `@everyone`, so it pings. */
  winMention: string | null;
  rafflePassword: string | null;
  researchWebhookUrl: string | null;
  mintWebhookUrl: string | null;
  pinWebhookUrl: string | null;
  researchPin: string | null;
  researchPinRotateHours: number;
  calendarIcsUrl: string | null;
  llmProvider: 'gemini' | 'openai' | null;
  llmApiKey: string | null;
  llmBaseUrl: string | null;
  llmModel: string | null;
  sorsaApiKey: string | null;
  twitterApiIoKey: string | null;
}

export interface AppConfig extends FileConfig {
  env: EnvConfig;
}

export interface LoadOptions {
  configPath?: string;
  env?: Record<string, string | undefined>;
}

function optional(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function loadConfig(opts: LoadOptions = {}): AppConfig {
  const env = opts.env ?? process.env;
  const configPath = opts.configPath ?? 'config.json';

  const apiKey = optional(env.ALPHABOT_API_KEY);
  if (!apiKey) {
    throw new Error('ALPHABOT_API_KEY is required. Set it in .env or in Railway variables.');
  }

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (cause) {
    throw new Error(`Could not read config file at ${configPath}`, { cause });
  }

  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid ${configPath} - ${detail}`);
  }

  const file = parsed.data;

  const envGuildIds = (env.DISCORD_GUILD_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const guildIds = [...new Set([...file.discord.guildIds, ...envGuildIds])];

  const baseUrl = optional(env.PUBLIC_BASE_URL);
  const parsedRotateHours = Number(env.RESEARCH_PIN_ROTATE_HOURS);
  const researchPinRotateHours = (Number.isFinite(parsedRotateHours)
    && parsedRotateHours >= 1
    && parsedRotateHours <= 168)
    ? parsedRotateHours
    : 24;

  // The wallet is per-deployment and config.json is committed, so env wins.
  const mintAddress = optional(env.MINT_ADDRESS) ?? file.submission.mintAddress;

  const geminiApiKey = optional(env.GEMINI_API_KEY);
  const vikeyApiKey = optional(env.VIKEY_API_KEY);
  const openRouterApiKey = optional(env.OPENROUTER_API_KEY);
  const explicitLlmKey = optional(env.LLM_API_KEY);
  const explicitProvider = optional(env.LLM_PROVIDER)?.toLowerCase();

  let llmProvider: 'gemini' | 'openai' | null = null;
  if (explicitProvider === 'gemini' || explicitProvider === 'openai') {
    llmProvider = explicitProvider;
  } else if (explicitProvider === 'vikey') {
    llmProvider = 'openai';
  } else if (vikeyApiKey && !explicitLlmKey) {
    llmProvider = 'openai';
  } else if (geminiApiKey && !explicitLlmKey && !openRouterApiKey) {
    llmProvider = 'gemini';
  } else if (openRouterApiKey || explicitLlmKey) {
    llmProvider = 'openai';
  } else if (geminiApiKey) {
    llmProvider = 'gemini';
  }

  let llmApiKey: string | null = null;
  if (explicitProvider === 'gemini') {
    llmApiKey = explicitLlmKey ?? geminiApiKey;
  } else if (explicitProvider === 'vikey') {
    llmApiKey = explicitLlmKey ?? vikeyApiKey;
  } else {
    llmApiKey = explicitLlmKey ?? vikeyApiKey ?? openRouterApiKey ?? geminiApiKey;
  }
  if (!llmApiKey) llmProvider = null;

  const llmBaseUrl = optional(env.LLM_BASE_URL)
    ?? (llmProvider === 'gemini'
      ? 'https://generativelanguage.googleapis.com/v1beta'
      : (explicitProvider === 'vikey' || (vikeyApiKey && !explicitLlmKey)
        ? 'https://api.vikey.ai/v1'
        : (openRouterApiKey && !explicitLlmKey
          ? 'https://openrouter.ai/api/v1'
          : 'https://api.openai.com/v1')));

  const llmModel = optional(env.LLM_MODEL)
    ?? (llmProvider === 'gemini'
      ? 'gemini-2.5-flash'
      : (llmBaseUrl.includes('vikey.ai') ? 'deepseek/deepseek-v4.1-flash-1214' : 'deepseek/deepseek-chat'));

  return Object.freeze({
    ...file,
    discord: { ...file.discord, guildIds },
    submission: { ...file.submission, mintAddress },
    env: {
      alphabotApiKey: apiKey,
      port: Number(env.PORT ?? 3000),
      dataDir: optional(env.DATA_DIR) ?? './data',
      publicBaseUrl: baseUrl ? baseUrl.replace(/\/+$/, '') : null,
      discordClientId: optional(env.DISCORD_CLIENT_ID),
      discordClientSecret: optional(env.DISCORD_CLIENT_SECRET),
      notifyWebhookUrl: optional(env.DISCORD_NOTIFY_WEBHOOK_URL),
      winWebhookUrl: optional(env.DISCORD_WIN_WEBHOOK_URL),
      blockerWebhookUrl: optional(env.DISCORD_BLOCKER_WEBHOOK_URL),
      winMention: optional(env.DISCORD_WIN_MENTION),
      rafflePassword: optional(env.RAFFLE_PASSWORD),
      researchWebhookUrl: optional(env.DISCORD_RESEARCH_WEBHOOK_URL),
      mintWebhookUrl: optional(env.DISCORD_MINT_WEBHOOK_URL),
      pinWebhookUrl: optional(env.DISCORD_PIN_WEBHOOK_URL),
      researchPin: optional(env.RESEARCH_PIN),
      researchPinRotateHours,
      calendarIcsUrl: (() => {
        const rawUrl = optional(env.ALPHABOT_CALENDAR_ICS_URL);
        return rawUrl ? rawUrl.replace(/^webcal:\/\//i, 'https://') : null;
      })(),
      llmProvider,
      llmApiKey,
      llmBaseUrl: llmBaseUrl.replace(/\/+$/, ''),
      llmModel,
      sorsaApiKey: optional(env.SORSA_API_KEY),
      twitterApiIoKey: optional(env.TWITTERAPI_IO_KEY),
    },
  });
}
