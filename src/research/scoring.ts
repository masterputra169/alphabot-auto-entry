import type { RaffleForList } from '../api/types.js';
import type { LlmAnalysis } from './llm-client.js';
import type {
  ConfidenceLevel, DiscordPulse, FactorScore, ProjectSignals, ResearchReport, ResearchTrigger,
  ResearchVerdict, SecuritySignals, SocialSnapshot,
} from './types.js';
import { extractTwitterHandle } from './x-client.js';

const WEIGHTS = {
  mutualsAndFounder: 0.25,
  wlScarcity: 0.20,
  mintPricing: 0.15,
  narrativeAndMeta: 0.15,
  techAndUniqueness: 0.15,
  chainFit: 0.10,
} as const;

const TOP_TIER_CHAINS = new Set(['ETH', 'SOL', 'BASE', 'ABS', 'MONAD', 'MEGA', 'HYPE', 'BTC']);

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function parseNumeric(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const match = raw.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  if (!match?.[1]) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) ? num : null;
}

/** Infers whether WL mint is free from Alphabot's `wlPrice` / `pubPrice` strings. */
export function parseFreeMint(wlPrice?: string | null, pubPrice?: string | null): boolean | null {
  const candidate = (wlPrice ?? '').trim() || (pubPrice ?? '').trim();
  if (!candidate) return null;
  const lower = candidate.toLowerCase();
  if (lower === 'free' || lower === 'free mint' || lower === 'freemint') return true;
  const num = parseNumeric(lower);
  if (num === null) return null;
  return num === 0;
}

/** Strips common collab prefixes and WL/GTD/FCFS suffixes into a readable project name. */
export function normalizeProjectName(raffleName: string): string {
  let clean = raffleName.trim();
  // Take right side of collab separator ("Host x Project" or "Host <> Project") when present.
  const collabMatch = clean.match(/^.+?\s+(?:x|×|<>)\s+(.+)$/i);
  if (collabMatch?.[1]) clean = collabMatch[1].trim();
  clean = clean
    .replace(/[-|]\s*(GTD|FCFS|WL|OG|VIP|PUBLIC).*$/i, '')
    .replace(/[[(]\s*(GTD|FCFS|WL|OG|VIP|PUBLIC|DTC)[^\])]*[\])]/gi, '')
    .trim();
  return clean || raffleName.trim();
}

export function signalsFromSingleRaffle(raffle: RaffleForList): ProjectSignals {
  const twitterHandle = extractTwitterHandle(raffle.twitterUrl);
  const key = raffle.projectId
    || (twitterHandle ? `x:${twitterHandle.toLowerCase()}` : null)
    || raffle.slug;
  const winnerSlots = Math.max(0, raffle.winnerCount ?? 0);
  const totalEntries = Math.max(0, raffle.entryCount ?? 0);
  const avgCompetitionRatio = winnerSlots > 0 && totalEntries > 0
    ? Number((totalEntries / winnerSlots).toFixed(1))
    : null;

  return {
    projectKey: key,
    name: normalizeProjectName(raffle.name),
    slug: raffle.slug,
    projectId: raffle.projectId,
    twitterHandle,
    twitterUrl: raffle.twitterUrl || undefined,
    discordUrl: raffle.discordUrl || undefined,
    blockchain: raffle.blockchain || undefined,
    supply: raffle.supply || undefined,
    wlPrice: raffle.wlPrice || undefined,
    pubPrice: raffle.pubPrice || undefined,
    isFreeMint: parseFreeMint(raffle.wlPrice, raffle.pubPrice),
    mintDate: raffle.mintDate,
    raffleCount: 1,
    totalWinnerSlots: winnerSlots,
    totalEntries,
    avgCompetitionRatio,
    requirePremium: Boolean(raffle.requirePremium),
    sampleRaffleNames: [raffle.name],
  };
}

/** Aggregates active raffles into project-level signals to measure WL scarcity & collab volume. */
export function aggregateProjectSignals(raffles: readonly RaffleForList[]): ProjectSignals[] {
  const groups = new Map<string, RaffleForList[]>();

  for (const raffle of raffles) {
    const handle = extractTwitterHandle(raffle.twitterUrl);
    const key = raffle.projectId
      || (handle ? `x:${handle.toLowerCase()}` : null)
      || raffle.slug;
    const list = groups.get(key) ?? [];
    list.push(raffle);
    groups.set(key, list);
  }

  const results: ProjectSignals[] = [];
  for (const [projectKey, list] of groups) {
    const primary = list[0]!;
    const twitterHandle = list.map((r) => extractTwitterHandle(r.twitterUrl)).find(Boolean) ?? null;
    const totalWinnerSlots = list.reduce((sum, r) => sum + Math.max(0, r.winnerCount ?? 0), 0);
    const totalEntries = list.reduce((sum, r) => sum + Math.max(0, r.entryCount ?? 0), 0);
    const avgCompetitionRatio = totalWinnerSlots > 0 && totalEntries > 0
      ? Number((totalEntries / totalWinnerSlots).toFixed(1))
      : null;

    const wlPrice = list.map((r) => r.wlPrice).find((v) => v && v.trim() !== '');
    const pubPrice = list.map((r) => r.pubPrice).find((v) => v && v.trim() !== '');

    results.push({
      projectKey,
      name: normalizeProjectName(primary.name),
      slug: primary.slug,
      projectId: primary.projectId,
      twitterHandle,
      twitterUrl: list.map((r) => r.twitterUrl).find(Boolean) || undefined,
      discordUrl: list.map((r) => r.discordUrl).find(Boolean) || undefined,
      blockchain: list.map((r) => r.blockchain).find(Boolean) || undefined,
      supply: list.map((r) => r.supply).find(Boolean) || undefined,
      wlPrice,
      pubPrice,
      isFreeMint: parseFreeMint(wlPrice, pubPrice),
      mintDate: list.map((r) => r.mintDate).find((v) => typeof v === 'number'),
      raffleCount: list.length,
      totalWinnerSlots,
      totalEntries,
      avgCompetitionRatio,
      requirePremium: list.some((r) => Boolean(r.requirePremium)),
      sampleRaffleNames: list.slice(0, 3).map((r) => r.name),
    });
  }

  return results;
}

const ETH_EVM_CHAINS = new Set([
  'ETH', 'BASE', 'ABS', 'MEGA', 'OP', 'ARB', 'RH', 'BLAST', 'LINEA', 'SCROLL', 'ZORA',
]);

function paidMintThresholds(priceLabel: string, blockchain?: string): { cheapMax: number; midMax: number } {
  const lower = priceLabel.toLowerCase();
  if (/\$|\busdc?\b|\busdt\b/.test(lower)) return { cheapMax: 20, midMax: 60 };
  if (/\bbtc\b|₿/.test(lower)) return { cheapMax: 0.0003, midMax: 0.001 };
  if (/\bsol\b/.test(lower)) return { cheapMax: 0.2, midMax: 0.6 };
  if (/\beth\b|Ξ/.test(lower)) return { cheapMax: 0.008, midMax: 0.025 };

  const chain = blockchain?.trim().toUpperCase() ?? '';
  if (chain === 'SOL' || chain === 'SOLANA') return { cheapMax: 0.2, midMax: 0.6 };
  if (chain === 'BTC' || chain === 'ORDINALS') return { cheapMax: 0.0003, midMax: 0.001 };
  if (ETH_EVM_CHAINS.has(chain)) return { cheapMax: 0.008, midMax: 0.025 };
  return { cheapMax: 1, midMax: 5 };
}

function scoreMintPricing(project: ProjectSignals): { factor: FactorScore; green?: string; red?: string } {
  if (project.isFreeMint === true) {
    return {
      factor: { score: 90, summary: 'Free Mint (risiko modal rendah, R:R optimal di bear market)' },
      green: 'Free Mint (WL Price 0)',
    };
  }
  if (project.isFreeMint === false) {
    const priceLabel = (project.wlPrice ?? '').trim() || (project.pubPrice ?? '').trim() || 'Paid';
    const amount = parseNumeric(priceLabel);
    if (amount === null) {
      return {
        factor: { score: 44, summary: `Paid Mint (${priceLabel}) — perlu validasi demand kuat` },
        red: `Paid Mint (${priceLabel})`,
      };
    }

    const { cheapMax, midMax } = paidMintThresholds(priceLabel, project.blockchain);
    if (amount <= cheapMax) {
      return {
        factor: {
          score: 68,
          summary: `Paid Mint murah (${priceLabel}) — risiko modal relatif rendah di bear market`,
        },
      };
    }
    if (amount <= midMax) {
      return {
        factor: {
          score: 48,
          summary: `Paid Mint sedang (${priceLabel}) — perlu validasi demand kuat di bear market`,
        },
      };
    }
    return {
      factor: { score: 30, summary: `Paid Mint mahal (${priceLabel}) — risiko tinggi di bear market` },
      red: `Paid Mint mahal di bear market (${priceLabel})`,
    };
  }
  return {
    factor: { score: 55, summary: 'Harga mint belum tercantum di data Alphabot' },
  };
}

function scoreChainFit(project: ProjectSignals, preferredChains: readonly string[]): FactorScore {
  const chain = project.blockchain?.trim().toUpperCase();
  if (!chain) {
    return { score: 45, summary: 'Chain launch belum diketahui' };
  }
  const preferred = new Set(preferredChains.map((c) => c.trim().toUpperCase()));
  if (TOP_TIER_CHAINS.has(chain) && preferred.has(chain)) {
    return { score: 84, summary: `Launch di ${chain} (likuiditas & meta ekosistem kuat)` };
  }
  if (preferred.has(chain)) {
    return { score: 74, summary: `Launch di ${chain} (masuk daftar chain prioritas)` };
  }
  return { score: 54, summary: `Launch di ${chain} (di luar chain prioritas utama)` };
}

function scoreWlScarcity(project: ProjectSignals): { factor: FactorScore; green?: string; red?: string } {
  let score = 55;
  const notes: string[] = [];
  let green: string | undefined;
  let red: string | undefined;

  const ratio = project.avgCompetitionRatio;
  if (ratio !== null) {
    if (ratio >= 50) {
      score += 26;
      notes.push(`kompetisi ketat (${ratio} entries/slot)`);
      green = `Demand tinggi (${ratio}x entries/slot)`;
    } else if (ratio >= 20) {
      score += 18;
      notes.push(`demand sehat (${ratio} entries/slot)`);
    } else if (ratio >= 8) {
      score += 8;
      notes.push(`kompetisi sedang (${ratio} entries/slot)`);
    } else {
      score -= 10;
      notes.push(`kompetisi longgar (${ratio} entries/slot)`);
    }
  } else {
    notes.push('data kompetisi raffle belum tersedia');
  }

  const supplyNum = parseNumeric(project.supply);
  if (supplyNum && project.totalWinnerSlots > 0) {
    const allocRatio = project.totalWinnerSlots / supplyNum;
    if (allocRatio > 0.15) {
      score -= 18;
      red = `Potensi over-allocated (${project.totalWinnerSlots} slot dari supply ${project.supply})`;
    }
  }

  if (project.raffleCount >= 8) {
    score -= 18;
    red ??= `Obral collab tinggi (${project.raffleCount} raffle aktif bersamaan)`;
  } else if (project.raffleCount <= 2 && ratio !== null && ratio >= 30) {
    score += 6;
    notes.push('distribusi WL selektif');
  }

  return {
    factor: { score: clampScore(score), summary: notes.join('; ') },
    green,
    red,
  };
}

function scoreMutualsAndFounder(
  social: SocialSnapshot | null,
  llm: LlmAnalysis | null,
  discordPulse?: DiscordPulse | null,
): { factor: FactorScore; green: string[]; red: string[] } {
  const green: string[] = [];
  const red: string[] = [];
  let quantScore: number | null = null;
  const notes: string[] = [];

  if (social) {
    if (social.sorsaScore !== null) {
      if (social.sorsaScore >= 1000) {
        quantScore = 90;
        green.push(`Sorsa Smart Score tinggi (${social.sorsaScore})`);
      } else if (social.sorsaScore >= 500) {
        quantScore = 76;
        green.push(`Sorsa Smart Score solid (${social.sorsaScore})`);
      } else if (social.sorsaScore >= 200) {
        quantScore = 62;
      } else if (social.sorsaScore >= 50) {
        quantScore = 46;
      } else {
        quantScore = 30;
        red.push(`Sorsa Smart Score rendah (${social.sorsaScore})`);
      }
      notes.push(`Sorsa score ${social.sorsaScore}`);
    } else {
      if (social.followers !== null) {
        quantScore = social.followers >= 15_000 ? 66
          : (social.followers >= 3_000 ? 56 : (social.followers >= 800 ? 48 : 38));
        notes.push(`${social.followers.toLocaleString('en-US')} followers`);
      }

      if (social.ethosScore !== null && social.ethosScore !== undefined) {
        quantScore ??= 48;
        if (social.ethosScore >= 1600) {
          quantScore = Math.max(quantScore, 78);
          green.push(`Ethos Credibility tinggi (${social.ethosScore})`);
        } else if (social.ethosScore >= 1350) {
          quantScore += 10;
          green.push(`Ethos Credibility positif (${social.ethosScore})`);
        } else if (social.ethosScore < 1150) {
          quantScore -= 22;
          red.push(`Ethos Score rendah/negatif (${social.ethosScore})`);
        }
        notes.push(`Ethos ${social.ethosScore}`);
      }

      if (social.ethosReviews && social.ethosReviews.negative >= 2) {
        quantScore = (quantScore ?? 48) - 18;
        red.push(`Ada ${social.ethosReviews.negative} review negatif di Ethos`);
      }
      if (social.ethosReviews && social.ethosReviews.positive >= 5) {
        quantScore = (quantScore ?? 48) + 6;
        green.push(`${social.ethosReviews.positive} review positif di Ethos`);
      }
      if ((social.ethosVouches ?? 0) >= 3) {
        quantScore = (quantScore ?? 48) + 6;
        green.push(`Didukung ${social.ethosVouches} vouch di Ethos`);
      }
    }

    if (social.accountAgeDays !== null && social.accountAgeDays !== undefined) {
      if (social.accountAgeDays < 30) {
        quantScore = (quantScore ?? 48) - 10;
        red.push(`Akun X baru dibuat (${social.accountAgeDays} hari)`);
      } else if (social.accountAgeDays >= 365) {
        quantScore = (quantScore ?? 48) + 4;
      }
      notes.push(`umur X ${social.accountAgeDays}d`);
    }

    if ((social.matchedBuilders?.length ?? 0) > 0) {
      quantScore = (quantScore ?? 55) + Math.min(16, (social.matchedBuilders?.length ?? 0) * 6);
      green.push(`Didukung Builder / Ekosistem Tier-1: ${social.matchedBuilders?.map((k) => '@' + k).join(', ')}`);
    }

    if (social.matchedKols.length > 0) {
      quantScore = (quantScore ?? 55) + Math.min(12, social.matchedKols.length * 4);
      green.push(`Terkoneksi watched KOL: ${social.matchedKols.map((k) => '@' + k).join(', ')}`);
    }

    if ((social.matchedAlphaCallers?.length ?? 0) > 0) {
      quantScore = (quantScore ?? 55) + Math.min(6, (social.matchedAlphaCallers?.length ?? 0) * 2);
      green.push(`Early signal Alpha Caller: ${social.matchedAlphaCallers?.map((k) => '@' + k).join(', ')}`);
    }

    if ((social.investigatorMentions?.length ?? 0) > 0) {
      quantScore = (quantScore ?? 55) - 18;
      red.push(`WASPADA: Disebut akun investigator/keamanan (${social.investigatorMentions?.map((k) => '@' + k).join(', ')}) — wajib cek manual potensi scam/rug!`);
    }

    const mentionCount = social.communityMentions?.length ?? 0;
    if (mentionCount >= 3) {
      quantScore = (quantScore ?? 55) + 5;
      notes.push(`${mentionCount} mention eksternal di X`);
    }

    if (social.usernameChanges !== null && social.usernameChanges >= 2) {
      quantScore = (quantScore ?? 55) - 18;
      red.push(`Riwayat ganti username X (${social.usernameChanges}x)`);
    }

    if (social.avgEngagementRate !== null && social.avgEngagementRate < 0.1 && (social.followers ?? 0) > 10_000) {
      quantScore = (quantScore ?? 55) - 10;
      red.push(`Engagement X sangat rendah (${social.avgEngagementRate}%) vs followers`);
    }

    if (
      (social.followers ?? 0) >= 5_000
      && social.recentTweets.length >= 3
      && social.viewToFollowerRatio !== null
      && social.viewToFollowerRatio !== undefined
      && social.viewToFollowerRatio < 1.5
    ) {
      quantScore = (quantScore ?? 55) - 12;
      red.push(`Rasio views X sangat rendah (${social.viewToFollowerRatio}% dari followers) — indikasi beli followers`);
    }
  }

  if (discordPulse) {
    notes.push(`Discord ${discordPulse.onlineCount}/${discordPulse.memberCount} online (${discordPulse.onlineRatio}%)`);
    if (discordPulse.memberCount >= 1_000 && discordPulse.onlineRatio < 2) {
      quantScore = (quantScore ?? 52) - 8;
      red.push(`Server Discord sepi/indikasi bot (${discordPulse.onlineCount}/${discordPulse.memberCount} online, ${discordPulse.onlineRatio}%)`);
    } else if (discordPulse.memberCount >= 500 && discordPulse.onlineRatio >= 15) {
      quantScore = (quantScore ?? 52) + 8;
      green.push(`Komunitas Discord aktif (${discordPulse.onlineCount}/${discordPulse.memberCount} online, ${discordPulse.onlineRatio}%)`);
    }
  }

  let finalScore = 48;
  if (quantScore !== null && llm) {
    finalScore = Math.round(quantScore * 0.55 + llm.mutualsAndFounder.score * 0.45);
  } else if (quantScore !== null) {
    finalScore = quantScore;
  } else if (llm) {
    finalScore = llm.mutualsAndFounder.score;
  }

  const summary = llm?.mutualsAndFounder.summary
    ?? (notes.length > 0 ? notes.join(', ') : 'Data mutual/founder belum tersedia (API X & LLM belum aktif)');

  return {
    factor: { score: clampScore(finalScore), summary },
    green,
    red,
  };
}

export interface ScoreProjectOptions {
  project: ProjectSignals;
  social: SocialSnapshot | null;
  llm: LlmAnalysis | null;
  trigger: ResearchTrigger;
  preferredChains: readonly string[];
  discordPulse?: DiscordPulse | null;
  security?: SecuritySignals | null;
  now?: number;
}

/** Scores an NFT project across all 6 indicators plus data Confidence Level. */
export function scoreProject(opts: ScoreProjectOptions): ResearchReport {
  const { project, social, llm, trigger, preferredChains, discordPulse, security } = opts;
  const now = opts.now ?? Date.now();

  const mintRes = scoreMintPricing(project);
  const chainFactor = scoreChainFit(project, preferredChains);
  const scarcityRes = scoreWlScarcity(project);
  const mutualsRes = scoreMutualsAndFounder(social, llm, discordPulse);

  const textSignal = [social?.bio, social?.websiteSummary].filter(Boolean).join(' ').trim();
  const matchedKeywords = textSignal
    ? textSignal.toLowerCase().match(
      /\b(protocol|market|onchain|on-chain|game|gaming|ai|agent|studio|app|dex|defi|infra|layer|chain|sdk|art|interactive|yield|wallet|prediction|launchpad)\b/g,
    ) ?? []
    : [];
  const uniqueKeywordHits = new Set(matchedKeywords).size;

  const narrativeAndMeta: FactorScore = llm
    ? { score: clampScore(llm.narrativeAndMeta.score), summary: llm.narrativeAndMeta.summary }
    : (textSignal
      ? {
        score: clampScore(52 + Math.min(14, uniqueKeywordHits * 4)),
        summary: `Sinyal bio/web: ${textSignal.slice(0, 110)}${textSignal.length > 110 ? '…' : ''}`,
      }
      : { score: 50, summary: 'Analisis narasi/meta butuh bio X atau LLM' });

  const extraRedFlags: string[] = [];
  const extraGreenFlags: string[] = [];

  if (
    (social?.communityMentions?.length ?? 0) >= 3
    && social?.giveawayMentionRatio !== null
    && social?.giveawayMentionRatio !== undefined
    && social.giveawayMentionRatio >= 75
  ) {
    narrativeAndMeta.score = clampScore(narrativeAndMeta.score - 8);
    extraRedFlags.push(
      `Hype X didominasi giveaway farming (${social.giveawayMentionRatio}% mention), minim diskusi organik`,
    );
  }

  const techAndUniqueness: FactorScore = llm
    ? { score: clampScore(llm.techAndUniqueness.score), summary: llm.techAndUniqueness.summary }
    : (social?.websiteSummary || uniqueKeywordHits > 0
      ? {
        score: clampScore(52 + Math.min(14, uniqueKeywordHits * 4 + (social?.websiteSummary ? 4 : 0))),
        summary: social?.websiteSummary
          ? `Produk/Web: ${social.websiteSummary.slice(0, 110)}${social.websiteSummary.length > 110 ? '…' : ''}`
          : `Bio menyebut ${uniqueKeywordHits} kata kunci produk/tech`,
      }
      : { score: 50, summary: 'Analisis keunikan tech/produk butuh web atau LLM' });

  if (security?.domainAgeDays !== null && security?.domainAgeDays !== undefined) {
    if (security.domainAgeDays < 14) {
      techAndUniqueness.score = clampScore(techAndUniqueness.score - 10);
      extraRedFlags.push(`Website baru didaftarkan ${security.domainAgeDays} hari lalu — waspada drainer/rug`);
    } else if (security.domainAgeDays >= 180) {
      extraGreenFlags.push(`Domain website mapan (${security.domainAgeDays} hari)`);
    }
  }

  const factors = {
    mutualsAndFounder: mutualsRes.factor,
    narrativeAndMeta,
    wlScarcity: scarcityRes.factor,
    techAndUniqueness,
    chainFit: chainFactor,
    mintPricing: mintRes.factor,
  };

  let overallScore = clampScore(
    factors.mutualsAndFounder.score * WEIGHTS.mutualsAndFounder
    + factors.wlScarcity.score * WEIGHTS.wlScarcity
    + factors.mintPricing.score * WEIGHTS.mintPricing
    + factors.narrativeAndMeta.score * WEIGHTS.narrativeAndMeta
    + factors.techAndUniqueness.score * WEIGHTS.techAndUniqueness
    + factors.chainFit.score * WEIGHTS.chainFit,
  );

  // Confidence measures completeness & corroboration of evidence, distinct from quality score.
  let confidencePoints = 0;
  const confidenceReasons: string[] = [];
  if (project.blockchain || project.supply || project.wlPrice) {
    confidencePoints += 1;
    confidenceReasons.push('Metadata mint/chain Alphabot tersedia');
  }
  if (project.totalEntries >= 10 && project.totalWinnerSlots > 0) {
    confidencePoints += 1;
    confidenceReasons.push('Data kompetisi raffle cukup');
  }
  if (social) {
    confidencePoints += 1;
    confidenceReasons.push(`Data X tersedia (${social.sources.join(' + ')})`);
  }
  const hasNonDefaultEthos = social?.ethosScore !== null
    && social?.ethosScore !== undefined
    && (social.ethosScore !== 1200
      || (social.ethosReviews?.positive ?? 0) > 0
      || (social.ethosReviews?.negative ?? 0) > 0
      || (social.ethosVouches ?? 0) > 0);
  if ((social?.sorsaScore !== null && social?.sorsaScore !== undefined) || hasNonDefaultEthos) {
    confidencePoints += 1;
    confidenceReasons.push(
      social?.sorsaScore !== null && social?.sorsaScore !== undefined
        ? 'Sorsa smart-follower score tersedia'
        : 'Reputasi Ethos Network tersedia',
    );
  }
  if (llm) {
    confidencePoints += 1;
    confidenceReasons.push('Analisis kualitatif LLM aktif');
  }

  const confidence: ConfidenceLevel = confidencePoints >= 4
    ? 'HIGH'
    : (confidencePoints >= 2 ? 'MEDIUM' : 'LOW');

  let verdict: ResearchVerdict;
  if (trigger === 'win') {
    verdict = overallScore >= 66 ? 'MUST_MINT' : (overallScore >= 48 ? 'WATCH' : 'SKIP');
  } else {
    verdict = overallScore >= 64 ? 'CHASE_WL' : (overallScore >= 48 ? 'WATCH' : 'SKIP');
  }

  let websiteHost: string | null = null;
  if (social?.websiteUrl) {
    try {
      websiteHost = new URL(social.websiteUrl).hostname.replace(/^www\./, '');
    } catch {
      websiteHost = null;
    }
  }

  const greenFlags = [
    ...(mintRes.green ? [mintRes.green] : []),
    ...(scarcityRes.green ? [scarcityRes.green] : []),
    ...(websiteHost ? [`Website aktif (${websiteHost})`] : []),
    ...extraGreenFlags,
    ...mutualsRes.green,
    ...(llm?.greenFlags ?? []),
  ];

  const redFlags = [
    ...(security?.phishingBlacklisted
      ? [`BAHAYA: Domain website (${security.websiteDomain ?? websiteHost ?? 'unknown'}) terdeteksi PHISHING / DRAINER (${security.phishingSource ?? 'MetaMask'})!`]
      : []),
    ...(mintRes.red ? [mintRes.red] : []),
    ...(scarcityRes.red ? [scarcityRes.red] : []),
    ...extraRedFlags,
    ...mutualsRes.red,
    ...(llm?.redFlags ?? []),
  ];

  if (security?.phishingBlacklisted) {
    overallScore = Math.min(overallScore, 15);
    verdict = 'SKIP';
  }

  const dataSources = [
    'alphabot',
    ...(social?.sources ?? []),
    ...(discordPulse ? ['discord_pulse'] : []),
    ...(security?.websiteDomain ? ['phishing_db'] : []),
    ...(security?.domainAgeDays !== null && security?.domainAgeDays !== undefined ? ['rdap'] : []),
    ...(llm ? ['llm'] : []),
  ];

  const summary = security?.phishingBlacklisted
    ? `PERINGATAN KERAS: Website project (${security.websiteDomain ?? 'unknown'}) masuk daftar PHISHING / DRAINER. Jangan hubungkan wallet! ${llm?.summary ?? ''}`.trim()
    : (llm?.summary
      ?? `Skor ${overallScore}/100 (${verdict}) dengan Confidence ${confidence}. ${factors.mintPricing.summary}; ${factors.wlScarcity.summary}.`);

  return {
    id: project.projectKey,
    trigger,
    researchedAt: now,
    project,
    social,
    overallScore,
    confidence,
    confidenceReasons,
    verdict,
    summary,
    redFlags: [...new Set(redFlags)],
    greenFlags: [...new Set(greenFlags)],
    factors,
    usedLlm: llm !== null,
    dataSources,
    ...(discordPulse !== undefined ? { discordPulse } : {}),
    ...(security !== undefined ? { security } : {}),
  };
}
