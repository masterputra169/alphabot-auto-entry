export type ResearchTrigger = 'win' | 'radar' | 'manual';

export type ConfidenceLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type ResearchVerdict = 'MUST_MINT' | 'CHASE_WL' | 'WATCH' | 'SKIP';

export interface TweetSample {
  text: string;
  likes: number;
  retweets: number;
  replies: number;
  views: number;
  createdAt?: string;
  author?: string;
}

export type SocialSource = 'sorsa' | 'twitterapi.io' | 'fxtwitter' | 'ethos';

export interface DiscordPulse {
  inviteCode: string;
  serverName: string | null;
  memberCount: number;
  onlineCount: number;
  onlineRatio: number;
}

export interface SecuritySignals {
  websiteDomain: string | null;
  phishingBlacklisted: boolean;
  phishingSource?: string | null;
  domainAgeDays: number | null;
}

export interface MarketSnapshot {
  collectionId: string;
  marketplace: 'coingecko' | 'magiceden';
  floorNative: number | null;
  nativeSymbol: string;
  floorUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  listedCount: number | null;
  roiMultiple: number | null;
  roiLabel: string | null;
  fetchedAt: number;
}

export interface SocialSnapshot {
  handle: string;
  followers: number | null;
  following: number | null;
  tweetCount: number | null;
  bio: string | null;
  createdAt: string | null;
  verified: boolean | null;
  sorsaScore: number | null;
  smartFollowers: number | null;
  topFollowers: string[];
  usernameChanges: number | null;
  recentTweets: TweetSample[];
  communityMentions?: TweetSample[];
  avgEngagementRate: number | null;
  avgViews?: number | null;
  viewToFollowerRatio?: number | null;
  giveawayMentionRatio?: number | null;
  matchedKols: string[];
  matchedBuilders?: string[];
  matchedAlphaCallers?: string[];
  investigatorMentions?: string[];
  sources: SocialSource[];
  websiteUrl?: string | null;
  websiteSummary?: string | null;
  ethosScore?: number | null;
  ethosInfluence?: number | null;
  ethosInfluencePercentile?: number | null;
  ethosReviews?: { positive: number; neutral: number; negative: number } | null;
  ethosVouches?: number | null;
  accountAgeDays?: number | null;
}

export interface ProjectSignals {
  projectKey: string;
  name: string;
  slug: string;
  projectId?: string;
  twitterHandle: string | null;
  twitterUrl?: string;
  discordUrl?: string;
  blockchain?: string;
  supply?: string;
  wlPrice?: string;
  pubPrice?: string;
  isFreeMint: boolean | null;
  mintDate?: number;
  raffleCount: number;
  totalWinnerSlots: number;
  totalEntries: number;
  avgCompetitionRatio: number | null;
  requirePremium: boolean;
  sampleRaffleNames: string[];
}

export interface FactorScore {
  score: number;
  summary: string;
}

export interface FactorScores {
  mutualsAndFounder: FactorScore;
  narrativeAndMeta: FactorScore;
  wlScarcity: FactorScore;
  techAndUniqueness: FactorScore;
  chainFit: FactorScore;
  mintPricing: FactorScore;
}

export interface CachedLlmSnapshot {
  mutualsAndFounder: FactorScore;
  narrativeAndMeta: FactorScore;
  techAndUniqueness: FactorScore;
  summary: string;
  greenFlags: string[];
  redFlags: string[];
}

export interface ResearchReport {
  id: string;
  trigger: ResearchTrigger;
  researchedAt: number;
  project: ProjectSignals;
  social: SocialSnapshot | null;
  overallScore: number;
  confidence: ConfidenceLevel;
  confidenceReasons: string[];
  verdict: ResearchVerdict;
  summary: string;
  redFlags: string[];
  greenFlags: string[];
  factors: FactorScores;
  usedLlm: boolean;
  dataSources: string[];
  bookmarked?: boolean;
  reminded24hAt?: number | null;
  reminded1hAt?: number | null;
  discordPulse?: DiscordPulse | null;
  security?: SecuritySignals | null;
  market?: MarketSnapshot | null;
  lastRefreshedAt?: number | null;
  lastRefreshKind?: 'light' | 'full' | null;
  scoreDelta?: number | null;
  previousVerdict?: ResearchVerdict | null;
  preMintRefreshedAt?: number | null;
  cachedLlm?: CachedLlmSnapshot | null;
}
