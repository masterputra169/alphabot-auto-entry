export type ReqLetter = 'n' | 'd' | 'r' | 'f' | 'l' | 't' | 'g';

export interface RaffleForList {
  _id: string;
  slug: string;
  name: string;
  type?: string;
  status: string;
  visibility?: string;
  description?: string;
  startDate?: number;
  endDate?: number;
  winnerCount?: number;
  bannerImageUrl?: string;
  blockchain?: string;
  twitterUrl?: string;
  discordUrl?: string;
  entryCount?: number;
  reqString?: string;
  projectId?: string;
  teamId?: string;
  dtc?: boolean;
  entry?: RaffleEntry;
  supply?: string;
  wlPrice?: string;
  pubPrice?: string;
  mintDate?: number;
  mintDateHasTime?: boolean;
  taskCount?: number;
  weblinkUrl?: string;
  requirePremium?: boolean;
  isRegistered?: boolean;
  isWinner?: boolean;
}

export interface DiscordRoleRequirement {
  roleId?: string;
  val?: number;
  name?: string;
  stacking?: boolean;
}

export interface DiscordServerRole {
  id: string;
  label?: string;
  inviteLink?: string;
  exclude?: boolean;
  roles?: DiscordRoleRequirement[];
}

export interface RaffleRequirements {
  requirePremium?: boolean;
  connectDiscord?: boolean;
  connectTwitter?: boolean;
  connectWallet?: boolean;
  connectEmail?: boolean;
  connectTelegram?: boolean;
  connectPassword?: boolean;
  connectCaptcha?: boolean;
  signWallet?: boolean;
  excludePreviousWinners?: boolean;
  requiredEth?: number;
  requiredTokens?: unknown[];
  discordServerRoles?: DiscordServerRole[];
  twitterFollows?: { id?: string; name?: string; image?: string }[];
  twitterRetweet?: string;
  twitterRetweetType?: string;
}

export type RaffleWithRequirements = RaffleForList & RaffleRequirements;

/**
 * Per-category outcome of Alphabot's entry checks.
 *
 * A flag is `true` when satisfied, `false` when the task is outstanding, and
 * `null` when the raffle does not ask for it — so only an explicit `false`
 * means the owner has something to do.
 *
 * `instagramValid`, `telegramValid` and `walletValid` are absent from the
 * published OpenAPI document but are returned by the live API.
 */
export interface ValidationResult {
  entries?: number;
  success?: boolean;
  reason?: string;
  discordValid?: boolean | null;
  discordRefresh?: boolean;
  discordValidations?: boolean[];
  twitterValid?: boolean | null;
  twitterValidations?: boolean[];
  telegramValid?: boolean | null;
  telegramValidations?: boolean[];
  instagramValid?: boolean | null;
  instagramValidations?: boolean[];
  tokensValid?: boolean | null;
  tokensValidations?: boolean[];
  emailValid?: boolean | null;
  ethBalanceValid?: boolean | null;
  questionsValid?: boolean | null;
  walletValid?: boolean | null;
  passwordInvalid?: boolean;
}

export interface RegisterResponse {
  resultMd?: string;
  validation?: ValidationResult;
  pendingCheck?: { start?: number; complete?: number };
}

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  errors?: { message?: string; code?: string }[];
}

export interface RafflesListData {
  raffles: RaffleForList[];
  finalPage?: boolean;
}

export interface RaffleEntry {
  slug?: string;
  mintAddress?: string;
  discordName?: string;
  twitterName?: string;
  entries?: number;
  winner?: boolean;
  status?: string;
  overflow?: boolean;
}

export interface WebhookBody {
  event: string;
  timestamp: number;
  hash: string;
  data?: {
    raffle?: RaffleWithRequirements;
    entry?: RaffleEntry;
    user?: { _id?: string; address?: string };
  };
}
