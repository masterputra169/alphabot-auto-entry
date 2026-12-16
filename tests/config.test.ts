import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';

function writeConfig(body: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'abcfg-'));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(body));
  return path;
}

const VALID = {
  poll: {
    enabled: true, intervalSeconds: 600, pageSize: 50,
    resolveDiscordRequirements: true, maxResolvesPerCycle: 10, reconcileWinsHours: 6,
  },
  entry: {
    delayMs: 700, dryRun: false, skipCaptcha: true, skipNftHolding: true,
    skipTokenGated: true, allowedBlockchains: [], excludeKeywords: [], minWinnerCount: 0,
    retryHours: 6, maxRetryHours: 24,
  },
  notify: { blockerDigestHours: 168, blockerDigestSize: 5 },
  discord: {
    requireGuildWhitelist: true, guildMatchMode: 'any',
    guildIds: [], refreshHours: 6,
  },
  submission: { mintAddress: null, discordId: null, twitterId: null, telegramId: null },
};

describe('loadConfig', () => {
  it('loads a valid config with required env', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'key-123' },
    });
    expect(cfg.env.alphabotApiKey).toBe('key-123');
    expect(cfg.poll.intervalSeconds).toBe(600);
    expect(cfg.env.dataDir).toBe('./data');
    expect(cfg.env.port).toBe(3000);
  });

  it('throws when ALPHABOT_API_KEY is missing', () => {
    expect(() => loadConfig({ configPath: writeConfig(VALID), env: {} }))
      .toThrow(/ALPHABOT_API_KEY/);
  });

  it('throws a readable error when the config file is missing', () => {
    expect(() => loadConfig({
      configPath: join(mkdtempSync(join(tmpdir(), 'abcfg-')), 'nope.json'),
      env: { ALPHABOT_API_KEY: 'k' },
    })).toThrow(/Could not read config file/);
  });

  it('rejects a poll interval that would exhaust the GET budget', () => {
    const bad = { ...VALID, poll: { ...VALID.poll, intervalSeconds: 30 } };
    expect(() => loadConfig({ configPath: writeConfig(bad), env: { ALPHABOT_API_KEY: 'k' } }))
      .toThrow(/intervalSeconds/);
  });

  it('rejects a page size above the api maximum', () => {
    const bad = { ...VALID, poll: { ...VALID.poll, pageSize: 500 } };
    expect(() => loadConfig({ configPath: writeConfig(bad), env: { ALPHABOT_API_KEY: 'k' } }))
      .toThrow(/pageSize/);
  });

  it('merges DISCORD_GUILD_IDS from env into config guildIds', () => {
    const withIds = { ...VALID, discord: { ...VALID.discord, guildIds: ['111'] } };
    const cfg = loadConfig({
      configPath: writeConfig(withIds),
      env: { ALPHABOT_API_KEY: 'k', DISCORD_GUILD_IDS: '222, 333 ,222' },
    });
    expect(cfg.discord.guildIds).toEqual(['111', '222', '333']);
  });

  it('strips a trailing slash from PUBLIC_BASE_URL', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', PUBLIC_BASE_URL: 'https://x.up.railway.app/' },
    });
    expect(cfg.env.publicBaseUrl).toBe('https://x.up.railway.app');
  });

  it('takes the mint address from MINT_ADDRESS so it need not sit in git', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', MINT_ADDRESS: '0xabc' },
    });
    expect(cfg.submission.mintAddress).toBe('0xabc');
  });

  it('lets MINT_ADDRESS override a mint address already in the config file', () => {
    const withWallet = {
      ...VALID,
      submission: { ...VALID.submission, mintAddress: '0xfromfile' },
    };
    const cfg = loadConfig({
      configPath: writeConfig(withWallet),
      env: { ALPHABOT_API_KEY: 'k', MINT_ADDRESS: '0xfromenv' },
    });
    expect(cfg.submission.mintAddress).toBe('0xfromenv');
  });

  it('keeps the config file mint address when MINT_ADDRESS is blank', () => {
    const withWallet = {
      ...VALID,
      submission: { ...VALID.submission, mintAddress: '0xfromfile' },
    };
    const cfg = loadConfig({
      configPath: writeConfig(withWallet),
      env: { ALPHABOT_API_KEY: 'k', MINT_ADDRESS: '  ' },
    });
    expect(cfg.submission.mintAddress).toBe('0xfromfile');
  });

  it('treats blank optional env values as null', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', DISCORD_CLIENT_ID: '   ', RAFFLE_PASSWORD: '' },
    });
    expect(cfg.env.discordClientId).toBeNull();
    expect(cfg.env.rafflePassword).toBeNull();
  });

  it('reads the win webhook url from the environment', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', DISCORD_WIN_WEBHOOK_URL: 'https://discord.com/api/webhooks/w' },
    });
    expect(cfg.env.winWebhookUrl).toBe('https://discord.com/api/webhooks/w');
  });

  it('leaves the win webhook url null so wins fall back to the main channel', () => {
    const cfg = loadConfig({ configPath: writeConfig(VALID), env: { ALPHABOT_API_KEY: 'k' } });
    expect(cfg.env.winWebhookUrl).toBeNull();
  });

  it('reads the win mention from the environment', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', DISCORD_WIN_MENTION: '@everyone' },
    });
    expect(cfg.env.winMention).toBe('@everyone');
  });

  it('auto-configures Vikey.ai when VIKEY_API_KEY is set', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', VIKEY_API_KEY: 'vk-123' },
    });
    expect(cfg.env.llmProvider).toBe('openai');
    expect(cfg.env.llmApiKey).toBe('vk-123');
    expect(cfg.env.llmBaseUrl).toBe('https://api.vikey.ai/v1');
    expect(cfg.env.llmModel).toBe('deepseek/deepseek-v4.1-flash-1214');
  });

  it('respects custom LLM_MODEL with VIKEY_API_KEY', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', VIKEY_API_KEY: 'vk-123', LLM_MODEL: 'gemini-2.5-flash' },
    });
    expect(cfg.env.llmProvider).toBe('openai');
    expect(cfg.env.llmBaseUrl).toBe('https://api.vikey.ai/v1');
    expect(cfg.env.llmModel).toBe('gemini-2.5-flash');
  });

  it('maps LLM_PROVIDER=vikey + LLM_API_KEY to OpenAI-compatible Vikey endpoint', () => {
    const cfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', LLM_PROVIDER: 'vikey', LLM_API_KEY: 'vk-explicit' },
    });
    expect(cfg.env.llmProvider).toBe('openai');
    expect(cfg.env.llmApiKey).toBe('vk-explicit');
    expect(cfg.env.llmBaseUrl).toBe('https://api.vikey.ai/v1');
    expect(cfg.env.llmModel).toBe('deepseek/deepseek-v4.1-flash-1214');
  });

  it('keeps GEMINI_API_KEY and OPENROUTER_API_KEY precedence intact', () => {
    const gemCfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', GEMINI_API_KEY: 'gem-1' },
    });
    expect(gemCfg.env.llmProvider).toBe('gemini');
    expect(gemCfg.env.llmApiKey).toBe('gem-1');
    expect(gemCfg.env.llmBaseUrl).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(gemCfg.env.llmModel).toBe('gemini-2.5-flash');

    const orCfg = loadConfig({
      configPath: writeConfig(VALID),
      env: { ALPHABOT_API_KEY: 'k', OPENROUTER_API_KEY: 'or-1' },
    });
    expect(orCfg.env.llmProvider).toBe('openai');
    expect(orCfg.env.llmApiKey).toBe('or-1');
    expect(orCfg.env.llmBaseUrl).toBe('https://openrouter.ai/api/v1');
    expect(orCfg.env.llmModel).toBe('deepseek/deepseek-chat');
  });
});
