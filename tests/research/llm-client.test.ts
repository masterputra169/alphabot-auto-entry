import { describe, expect, it, vi } from 'vitest';
import { LlmResearchClient } from '../../src/research/llm-client.js';
import type { ProjectSignals } from '../../src/research/types.js';

const project: ProjectSignals = {
  projectKey: 'p1',
  name: 'Moonterium',
  slug: 'moonterium-gtd',
  twitterHandle: 'moonterium',
  blockchain: 'ETH',
  supply: '2000',
  wlPrice: '0',
  isFreeMint: true,
  raffleCount: 1,
  totalWinnerSlots: 10,
  totalEntries: 700,
  avgCompetitionRatio: 70,
  requirePremium: false,
  sampleRaffleNames: ['Moonterium GTD'],
};

const samplePayload = {
  mutualsAndFounder: { score: 80, summary: 'Diikuti beberapa builder ETH' },
  narrativeAndMeta: { score: 82, summary: 'Cocok dengan meta free mint art' },
  techAndUniqueness: { score: 75, summary: 'Art generatif interaktif' },
  summary: 'Project solid dengan demand tinggi.',
  greenFlags: ['Free mint', 'Demand tinggi'],
  redFlags: [],
};

describe('LlmResearchClient', () => {
  it('parses Gemini responses and retries without google_search on 400', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response('bad tool', { status: 400 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{
          content: { parts: [{ text: '```json\n' + JSON.stringify(samplePayload) + '\n```' }] },
        }],
      }), { status: 200 }));

    const client = new LlmResearchClient({
      provider: 'gemini',
      apiKey: 'gem-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const res = await client.analyze(project, null);
    expect(res?.narrativeAndMeta.score).toBe(82);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('calls OpenAI-compatible chat completions endpoint (OpenRouter/DeepSeek) with headers and mentions', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer or-key');
      expect(headers['HTTP-Referer']).toBe('https://github.com/masterputra169/alphabot-auto-entry');
      expect(headers['X-Title']).toBe('Alphabot NFT Research');
      const body = JSON.parse(init?.body as string) as { messages: { content: string }[] };
      expect(body.messages[0]?.content).toContain('Mention Komunitas / KOL di X:');
      expect(body.messages[0]?.content).toContain('@AlphaCaller');
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(samplePayload) } }],
      }), { status: 200 });
    });

    const client = new LlmResearchClient({
      provider: 'openai',
      apiKey: 'or-key',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'deepseek/deepseek-chat',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const res = await client.analyze(project, {
      handle: 'moonterium',
      followers: 1361,
      following: 13,
      tweetCount: 25,
      bio: 'Prediction market',
      createdAt: null,
      verified: true,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      communityMentions: [
        { text: 'Great project!', likes: 40, retweets: 5, replies: 2, views: 900, author: 'AlphaCaller' },
      ],
      avgEngagementRate: null,
      matchedKols: [],
      sources: ['fxtwitter', 'twitterapi.io'],
    });
    expect(res?.summary).toContain('Project solid');
  });

  it('calls Vikey.ai OpenAI-compatible endpoint without OpenRouter headers and strips think tags', async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://api.vikey.ai/v1/chat/completions');
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe('Bearer vk-test-key');
      expect(headers['HTTP-Referer']).toBeUndefined();
      expect(headers['X-Title']).toBeUndefined();
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: `<think>Internal reasoning about ${project.name}</think>\n\`\`\`json\n${JSON.stringify(samplePayload)}\n\`\`\``,
          },
        }],
      }), { status: 200 });
    });

    const client = new LlmResearchClient({
      provider: 'openai',
      apiKey: 'vk-test-key',
      baseUrl: 'https://api.vikey.ai/v1',
      model: 'deepseek-chat',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(client.modelName).toBe('vikey:deepseek-chat');
    const res = await client.analyze(project, null);
    expect(res?.summary).toContain('Project solid');
    expect(res?.mutualsAndFounder.score).toBe(80);
  });

  it('returns null cleanly on non-200 HTTP error from OpenAI-compatible provider', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":{"message":"Invalid model"}}', { status: 400 }));

    const client = new LlmResearchClient({
      provider: 'openai',
      apiKey: 'vk-test-key',
      baseUrl: 'https://api.vikey.ai/v1',
      model: 'unknown-model',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.analyze(project, null)).resolves.toBeNull();
  });

  it('returns null gracefully on invalid JSON or network failure', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: 'not json' } }],
    }), { status: 200 }));

    const client = new LlmResearchClient({
      provider: 'openai',
      apiKey: 'or-key',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    await expect(client.analyze(project, null)).resolves.toBeNull();
  });
});
