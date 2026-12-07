import { describe, expect, it } from 'vitest';
import type { RaffleForList } from '../../src/api/types.js';
import {
  aggregateProjectSignals, normalizeProjectName, parseFreeMint, scoreProject,
  signalsFromSingleRaffle,
} from '../../src/research/scoring.js';
import type { SocialSnapshot } from '../../src/research/types.js';

describe('parseFreeMint', () => {
  it('identifies free mint prices', () => {
    expect(parseFreeMint('0', undefined)).toBe(true);
    expect(parseFreeMint('Free', '0.05 ETH')).toBe(true);
    expect(parseFreeMint('0.00 ETH', undefined)).toBe(true);
    expect(parseFreeMint(undefined, 'free mint')).toBe(true);
  });

  it('identifies paid mint prices and missing prices', () => {
    expect(parseFreeMint('0.03 ETH', '0.05 ETH')).toBe(false);
    expect(parseFreeMint('1.5 SOL', undefined)).toBe(false);
    expect(parseFreeMint(undefined, undefined)).toBeNull();
  });
});

describe('normalizeProjectName', () => {
  it('strips collab host prefix and raffle tags', () => {
    expect(normalizeProjectName('MEGA x Asphodel')).toBe('Asphodel');
    expect(normalizeProjectName('Clestiallab <> Moonterium GTD + FCFS')).toBe('Moonterium GTD + FCFS');
    expect(normalizeProjectName('CoolCats (GTD)')).toBe('CoolCats');
  });
});

describe('aggregateProjectSignals', () => {
  it('groups raffles by projectId and sums winner slots and entries', () => {
    const raffles = [
      {
        _id: '1', slug: 'a-gtd', name: 'HostA x ProjectAlpha (GTD)', status: 'active',
        projectId: 'p-1', twitterUrl: 'https://x.com/projectalpha', blockchain: 'ETH',
        supply: '2000', wlPrice: '0', winnerCount: 10, entryCount: 400,
      },
      {
        _id: '2', slug: 'a-fcfs', name: 'HostB x ProjectAlpha (FCFS)', status: 'active',
        projectId: 'p-1', blockchain: 'ETH', winnerCount: 10, entryCount: 600,
      },
    ] as RaffleForList[];

    const projects = aggregateProjectSignals(raffles);
    expect(projects).toHaveLength(1);
    expect(projects[0]?.projectKey).toBe('p-1');
    expect(projects[0]?.raffleCount).toBe(2);
    expect(projects[0]?.totalWinnerSlots).toBe(20);
    expect(projects[0]?.totalEntries).toBe(1000);
    expect(projects[0]?.avgCompetitionRatio).toBe(50);
    expect(projects[0]?.isFreeMint).toBe(true);
  });
});

describe('scoreProject', () => {
  it('produces HIGH confidence and MUST_MINT for a strong win project', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'alpha-gtd', name: 'AlphaProject (GTD)', status: 'active',
      projectId: 'p-alpha', twitterUrl: 'https://x.com/alphaproject', blockchain: 'ETH',
      supply: '2222', wlPrice: '0', winnerCount: 5, entryCount: 500,
    });
    const social: SocialSnapshot = {
      handle: 'alphaproject',
      followers: 45_000,
      following: 120,
      tweetCount: 320,
      bio: 'Building onchain agent infra',
      createdAt: '2025-01-01',
      verified: true,
      sorsaScore: 1250,
      smartFollowers: 48,
      topFollowers: ['founder1', 'kol2'],
      usernameChanges: 0,
      recentTweets: [{ text: 'Mint soon', likes: 900, retweets: 120, replies: 80, views: 30_000 }],
      avgEngagementRate: 2.44,
      matchedKols: ['kol2'],
      sources: ['sorsa', 'twitterapi.io'],
    };

    const report = scoreProject({
      project,
      social,
      llm: {
        mutualsAndFounder: { score: 86, summary: 'Followed by strong ETH builders' },
        narrativeAndMeta: { score: 85, summary: 'Fits AI agent + free mint meta' },
        techAndUniqueness: { score: 82, summary: 'Onchain interactive NFT mechanism' },
        summary: 'Project solid dengan mutual kuat dan free mint.',
        greenFlags: ['Builder terverifikasi'],
        redFlags: [],
      },
      trigger: 'win',
      preferredChains: ['ETH', 'SOL', 'BASE'],
    });

    expect(report.confidence).toBe('HIGH');
    expect(report.overallScore).toBeGreaterThanOrEqual(80);
    expect(report.verdict).toBe('MUST_MINT');
    expect(report.greenFlags).toContain('Free Mint (WL Price 0)');
    expect(report.usedLlm).toBe(true);
  });

  it('flags over-allocated raffles and frequent X username changes', () => {
    const project = aggregateProjectSignals(
      Array.from({ length: 9 }, (_, i) => ({
        _id: String(i), slug: `spam-${i}`, name: `Host${i} x SpamProj`, status: 'active',
        projectId: 'p-spam', blockchain: 'MATIC', supply: '500', wlPrice: '0.2 ETH',
        winnerCount: 20, entryCount: 40,
      })) as RaffleForList[],
    )[0]!;

    const social: SocialSnapshot = {
      handle: 'spamproj',
      followers: 50_000,
      following: 2000,
      tweetCount: 100,
      bio: 'Giveaway',
      createdAt: null,
      verified: false,
      sorsaScore: 40,
      smartFollowers: 1,
      topFollowers: [],
      usernameChanges: 4,
      recentTweets: [{ text: 'RT to win', likes: 5, retweets: 5, replies: 1, views: 500 }],
      avgEngagementRate: 0.02,
      matchedKols: [],
      sources: ['sorsa'],
    };

    const report = scoreProject({
      project,
      social,
      llm: null,
      trigger: 'radar',
      preferredChains: ['ETH', 'SOL'],
    });

    expect(report.verdict).toBe('SKIP');
    expect(report.redFlags.some((f) => f.includes('over-allocated'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('ganti username X (4x)'))).toBe(true);
  });

  it('returns LOW confidence when only minimal manual metadata exists', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'mystery', name: 'Mystery', status: 'active',
    });
    const report = scoreProject({
      project,
      social: null,
      llm: null,
      trigger: 'manual',
      preferredChains: ['ETH'],
    });
    expect(report.confidence).toBe('LOW');
    expect(report.usedLlm).toBe(false);
  });

  it('scores high-credibility Ethos + website + bio signals cleanly without paid keys', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'ethos-proj', name: 'EthosProj', status: 'active',
      blockchain: 'ETH', wlPrice: '0', winnerCount: 5, entryCount: 400,
      twitterUrl: 'https://x.com/ethosproj',
    });
    const social: SocialSnapshot = {
      handle: 'ethosproj',
      followers: 8_000,
      following: 50,
      tweetCount: 120,
      bio: 'Onchain AI agent protocol on Ethereum',
      createdAt: '2024-01-01',
      verified: true,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      avgEngagementRate: null,
      matchedKols: [],
      sources: ['fxtwitter', 'ethos'],
      websiteUrl: 'https://ethosproj.xyz',
      websiteSummary: 'EthosProj — Interactive onchain AI agent game',
      ethosScore: 1650,
      ethosReviews: { positive: 6, neutral: 0, negative: 0 },
      ethosVouches: 4,
      accountAgeDays: 500,
    };

    const report = scoreProject({
      project,
      social,
      llm: null,
      trigger: 'radar',
      preferredChains: ['ETH'],
    });

    expect(report.confidence).toBe('HIGH');
    expect(report.verdict).toBe('CHASE_WL');
    expect(report.greenFlags.some((f) => f.includes('Ethos Credibility tinggi'))).toBe(true);
    expect(report.greenFlags.some((f) => f.includes('Website aktif (ethosproj.xyz)'))).toBe(true);
    expect(report.factors.techAndUniqueness.score).toBeGreaterThan(55);
  });

  it('flags negative Ethos reviews and brand-new X accounts', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'new-risk', name: 'NewRisk', status: 'active',
    });
    const social: SocialSnapshot = {
      handle: 'newrisk',
      followers: 200,
      following: 100,
      tweetCount: 5,
      bio: 'Soon',
      createdAt: null,
      verified: false,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      avgEngagementRate: null,
      matchedKols: [],
      sources: ['fxtwitter', 'ethos'],
      ethosScore: 1100,
      ethosReviews: { positive: 0, neutral: 0, negative: 3 },
      ethosVouches: 0,
      accountAgeDays: 10,
    };

    const report = scoreProject({
      project,
      social,
      llm: null,
      trigger: 'manual',
      preferredChains: ['ETH'],
    });

    expect(report.redFlags.some((f) => f.includes('review negatif di Ethos'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('Akun X baru dibuat (10 hari)'))).toBe(true);
  });

  it('flags fake hype, giveaway farming, dead Discord, fresh domain, and caps phishing sites to SKIP', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'drainer-mint', name: 'Drainer Mint', status: 'active',
      blockchain: 'ETH', wlPrice: '0', winnerCount: 5, entryCount: 400,
    });
    const social: SocialSnapshot = {
      handle: 'drainermint',
      followers: 20_000,
      following: 10,
      tweetCount: 15,
      bio: 'Free mint',
      createdAt: null,
      verified: true,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [
        { text: 'Soon 1', likes: 5, retweets: 1, replies: 0, views: 100 },
        { text: 'Soon 2', likes: 4, retweets: 1, replies: 0, views: 120 },
        { text: 'Soon 3', likes: 6, retweets: 0, replies: 1, views: 80 },
      ],
      communityMentions: [
        { text: 'GIVEAWAY drop eth wallet', likes: 10, retweets: 5, replies: 8, views: 200 },
        { text: 'FCFS giveaway like & rt', likes: 8, retweets: 4, replies: 6, views: 150 },
        { text: 'Drop your wallet for GTD spot', likes: 7, retweets: 3, replies: 5, views: 140 },
      ],
      avgEngagementRate: 0.04,
      avgViews: 100,
      viewToFollowerRatio: 0.5,
      giveawayMentionRatio: 100,
      matchedKols: [],
      sources: ['fxtwitter', 'twitterapi.io'],
      websiteUrl: 'https://evil-mint.xyz',
    };

    const report = scoreProject({
      project,
      social,
      llm: null,
      trigger: 'win',
      preferredChains: ['ETH'],
      discordPulse: {
        inviteCode: 'evil', serverName: 'Evil', memberCount: 5000, onlineCount: 40, onlineRatio: 0.8,
      },
      security: {
        websiteDomain: 'evil-mint.xyz',
        phishingBlacklisted: true,
        phishingSource: 'MetaMask eth-phishing-detect',
        domainAgeDays: 4,
      },
    });

    expect(report.verdict).toBe('SKIP');
    expect(report.overallScore).toBeLessThanOrEqual(15);
    expect(report.redFlags.some((f) => f.includes('PHISHING / DRAINER'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('Website baru didaftarkan 4 hari lalu'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('Server Discord sepi'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('indikasi beli followers'))).toBe(true);
    expect(report.redFlags.some((f) => f.includes('giveaway farming (100%'))).toBe(true);
    expect(report.dataSources).toEqual(expect.arrayContaining(['discord_pulse', 'phishing_db', 'rdap']));
  });

  it('rewards active organic Discord communities', () => {
    const project = signalsFromSingleRaffle({
      _id: '1', slug: 'org-mint', name: 'Organic Mint', status: 'active',
      blockchain: 'ETH', wlPrice: '0', winnerCount: 5, entryCount: 300,
    });
    const report = scoreProject({
      project,
      social: null,
      llm: null,
      trigger: 'radar',
      preferredChains: ['ETH'],
      discordPulse: {
        inviteCode: 'org', serverName: 'Organic', memberCount: 1200, onlineCount: 240, onlineRatio: 20,
      },
    });
    expect(report.greenFlags.some((f) => f.includes('Komunitas Discord aktif (240/1200 online, 20%)'))).toBe(true);
  });

  it('scores paid mint tiers cleanly using bear-market thresholds across chains', () => {
    const cheapEth = scoreProject({
      project: signalsFromSingleRaffle({
        _id: '1', slug: 'cheap-eth', name: 'Cheap ETH', status: 'active',
        blockchain: 'ETH', wlPrice: '0.005 ETH',
      }),
      social: null,
      llm: null,
      trigger: 'radar',
      preferredChains: ['ETH'],
    });
    expect(cheapEth.factors.mintPricing.score).toBe(68);
    expect(cheapEth.redFlags.some((f) => f.includes('Paid Mint'))).toBe(false);

    const midSol = scoreProject({
      project: signalsFromSingleRaffle({
        _id: '2', slug: 'mid-sol', name: 'Mid SOL', status: 'active',
        blockchain: 'SOL', wlPrice: '0.4 SOL',
      }),
      social: null,
      llm: null,
      trigger: 'radar',
      preferredChains: ['SOL'],
    });
    expect(midSol.factors.mintPricing.score).toBe(48);
    expect(midSol.redFlags.some((f) => f.includes('Paid Mint'))).toBe(false);

    const expEth = scoreProject({
      project: signalsFromSingleRaffle({
        _id: '3', slug: 'exp-eth', name: 'Expensive ETH', status: 'active',
        blockchain: 'ETH', wlPrice: '0.05 ETH',
      }),
      social: null,
      llm: null,
      trigger: 'radar',
      preferredChains: ['ETH'],
    });
    expect(expEth.factors.mintPricing.score).toBe(30);
    expect(expEth.redFlags).toContain('Paid Mint mahal di bear market (0.05 ETH)');

    const expUsd = scoreProject({
      project: signalsFromSingleRaffle({
        _id: '4', slug: 'exp-usd', name: 'Expensive USD', status: 'active',
        blockchain: 'BASE', wlPrice: '$80',
      }),
      social: null,
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });
    expect(expUsd.factors.mintPricing.score).toBe(30);
    expect(expUsd.redFlags).toContain('Paid Mint mahal di bear market ($80)');
  });

  it('rewards Tier-1 ecosystem builders and raises red flag on investigator mentions', () => {
    const project = signalsFromSingleRaffle({
      _id: '10', slug: 'builder-proj', name: 'BuilderProj', status: 'active',
      blockchain: 'BASE', wlPrice: '0', winnerCount: 5, entryCount: 300,
    });

    const withBuilder = scoreProject({
      project,
      social: {
        handle: 'builderproj',
        followers: 4000,
        following: 20,
        tweetCount: 50,
        bio: 'Onchain app',
        createdAt: null,
        verified: true,
        sorsaScore: null,
        smartFollowers: null,
        topFollowers: [],
        usernameChanges: null,
        recentTweets: [],
        avgEngagementRate: null,
        matchedKols: [],
        matchedBuilders: ['jessepollak'],
        sources: ['fxtwitter', 'twitterapi.io'],
      },
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });
    expect(withBuilder.greenFlags).toContain('Didukung Builder / Ekosistem Tier-1: @jessepollak');
    expect(withBuilder.factors.mutualsAndFounder.score).toBeGreaterThanOrEqual(62);

    const withInvestigator = scoreProject({
      project,
      social: {
        handle: 'builderproj',
        followers: 4000,
        following: 20,
        tweetCount: 50,
        bio: 'Onchain app',
        createdAt: null,
        verified: true,
        sorsaScore: null,
        smartFollowers: null,
        topFollowers: [],
        usernameChanges: null,
        recentTweets: [],
        avgEngagementRate: null,
        matchedKols: [],
        investigatorMentions: ['zachxbt'],
        sources: ['fxtwitter', 'twitterapi.io'],
      },
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });
    expect(withInvestigator.redFlags.some((f) => f.includes('@zachxbt'))).toBe(true);
    expect(withInvestigator.factors.mutualsAndFounder.score).toBeLessThan(45);
  });

  it('applies +2 per matched alpha caller capped at +6', () => {
    const project = signalsFromSingleRaffle({
      _id: '11', slug: 'alpha-caller-proj', name: 'AlphaCallerProj', status: 'active',
      blockchain: 'BASE', wlPrice: '0', winnerCount: 5, entryCount: 300,
    });

    const makeSocial = (matchedAlphaCallers: string[]): SocialSnapshot => ({
      handle: 'alphacallerproj',
      followers: 4000,
      following: 20,
      tweetCount: 50,
      bio: 'NFT collection',
      createdAt: null,
      verified: true,
      sorsaScore: null,
      smartFollowers: null,
      topFollowers: [],
      usernameChanges: null,
      recentTweets: [],
      avgEngagementRate: null,
      matchedKols: [],
      matchedAlphaCallers,
      sources: ['fxtwitter', 'twitterapi.io'],
    });

    const baseline = scoreProject({
      project,
      social: makeSocial([]),
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });
    const twoCallers = scoreProject({
      project,
      social: makeSocial(['cookerflips', 'pastelalpha']),
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });
    const fiveCallers = scoreProject({
      project,
      social: makeSocial(['cookerflips', 'pastelalpha', 'zenacademy', 'flamingodao', 's4mmyeth']),
      llm: null,
      trigger: 'radar',
      preferredChains: ['BASE'],
    });

    expect(twoCallers.factors.mutualsAndFounder.score - baseline.factors.mutualsAndFounder.score).toBe(4);
    expect(fiveCallers.factors.mutualsAndFounder.score - baseline.factors.mutualsAndFounder.score).toBe(6);
    expect(twoCallers.greenFlags).toContain('Early signal Alpha Caller: @cookerflips, @pastelalpha');
  });
});
