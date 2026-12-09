import { log } from '../logger.js';
import type { RaffleEntry, RaffleForList } from '../api/types.js';
import type { RegisterOutcome } from '../api/raffles.js';
import type { BlockingServer } from '../core/blocker-report.js';
import type { SkipReason } from '../core/filter.js';
import type { ResearchReport, ResearchVerdict } from '../research/types.js';
import { WebhookSender, type SenderOptions } from './sender.js';

const COLOR_SUCCESS = 0x2ecc71;
const COLOR_FAILURE = 0xe67e22;
const COLOR_WIN = 0xf1c40f;
const COLOR_FATAL = 0xe74c3c;
const COLOR_INFO = 0x5865f2;
const COLOR_NEUTRAL = 0x95a5a6;

function verdictColor(verdict: ResearchVerdict): number {
  if (verdict === 'MUST_MINT' || verdict === 'CHASE_WL') return COLOR_SUCCESS;
  if (verdict === 'WATCH') return COLOR_WIN;
  return COLOR_NEUTRAL;
}

function formatMintDetails(report: ResearchReport): string {
  const p = report.project;
  const price = p.isFreeMint === true
    ? 'FREE MINT'
    : (p.wlPrice ? `WL: ${p.wlPrice}` : (p.pubPrice ? `Pub: ${p.pubPrice}` : 'Unknown'));
  const parts = [
    `Chain: **${p.blockchain ?? 'Unknown'}**`,
    `Supply: **${p.supply ?? 'Unknown'}**`,
    `Price: **${price}**`,
  ];
  if (p.mintDate) {
    parts.push(`Mint: <t:${Math.floor(p.mintDate / 1000)}:R>`);
  }
  return parts.join(' | ');
}

interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

interface Embed {
  title: string;
  url?: string;
  description?: string;
  color: number;
  fields?: EmbedField[];
  timestamp: string;
}

/** Where one notification goes, and whether it should ping. */
interface Target {
  url: string | null;
  mention?: string | null;
}

export interface NotifierOptions {
  webhookUrl: string | null;
  /** Channel dedicated to wins. Wins fall back to `webhookUrl` when unset. */
  winWebhookUrl?: string | null;
  /** Optional channel dedicated to daily required Discord server alerts. */
  blockerWebhookUrl?: string | null;
  /** Optional channel dedicated to NFT research & Alpha Radar digests. */
  researchWebhookUrl?: string | null;
  /** Optional channel dedicated to H-24h / H-1h Mint Reminders. */
  mintWebhookUrl?: string | null;
  /** Optional channel dedicated to daily rotated research console passwords. */
  pinWebhookUrl?: string | null;
  /** Sent as message content beside a win embed, e.g. `@everyone`, so it pings. */
  winMention?: string | null;
  fetchImpl?: typeof fetch;
  /** Retry and pacing behaviour; the defaults suit Discord's real limits. */
  delivery?: SenderOptions;
}

const raffleUrl = (slug: string) => `https://www.alphabot.app/${slug}`;

/** The facts about the raffle itself that every embed carries, when known. */
function raffleFields(raffle: RaffleForList): EmbedField[] {
  const fields: EmbedField[] = [];
  if (raffle.winnerCount !== undefined) {
    fields.push({ name: 'Winners', value: String(raffle.winnerCount), inline: true });
  }
  if (raffle.blockchain) {
    fields.push({ name: 'Chain', value: raffle.blockchain, inline: true });
  }
  return fields;
}

export class DiscordNotifier {
  private readonly webhookUrl: string | null;
  private readonly winWebhookUrl: string | null;
  private readonly blockerWebhookUrl: string | null;
  private readonly researchWebhookUrl: string | null;
  private readonly mintWebhookUrl: string | null;
  private readonly pinWebhookUrl: string | null;
  private readonly winMention: string | null;
  private readonly sender: WebhookSender;

  constructor(options: NotifierOptions) {
    this.webhookUrl = options.webhookUrl;
    this.winWebhookUrl = options.winWebhookUrl ?? null;
    this.blockerWebhookUrl = options.blockerWebhookUrl ?? null;
    this.researchWebhookUrl = options.researchWebhookUrl ?? null;
    this.mintWebhookUrl = options.mintWebhookUrl ?? null;
    this.pinWebhookUrl = options.pinWebhookUrl ?? null;
    this.winMention = options.winMention ?? null;
    this.sender = new WebhookSender({
      fetchImpl: options.fetchImpl,
      ...options.delivery,
    });
  }

  /** Resolves with whether the alert reached Discord. */
  async entered(raffle: RaffleForList, outcome: RegisterOutcome): Promise<boolean> {
    const fields: EmbedField[] = [];
    if (outcome.entries !== null) {
      fields.push({ name: 'Entries', value: String(outcome.entries), inline: true });
    }
    fields.push(...raffleFields(raffle));

    return this.send({
      title: `Entered: ${raffle.name}`,
      url: raffleUrl(raffle.slug),
      color: COLOR_SUCCESS,
      fields,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Alphabot declined the entry for a reason the owner can act on. Common and
   * expected, so it stays in the log rather than flooding the channel.
   */
  async rejected(raffle: RaffleForList, message: string): Promise<void> {
    log.info(`Entry rejected for ${raffle.slug}`, { name: raffle.name, message });
  }

  /** Something went wrong that the owner could not have predicted. */
  async failed(raffle: RaffleForList, message: string): Promise<boolean> {
    return this.send({
      title: `Entry failed: ${raffle.name}`,
      url: raffleUrl(raffle.slug),
      description: message.slice(0, 1000),
      color: COLOR_FAILURE,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * The one notification worth interrupting someone for, so it goes to its own
   * channel when one is configured and may carry a mention.
   */
  async won(raffle: RaffleForList, entry: RaffleEntry | undefined): Promise<boolean> {
    const fields: EmbedField[] = [];
    if (entry?.mintAddress) {
      fields.push({ name: 'Mint address', value: entry.mintAddress, inline: false });
    }
    if (entry?.entries !== undefined) {
      fields.push({ name: 'Your entries', value: String(entry.entries), inline: true });
    }
    fields.push(...raffleFields(raffle));

    return this.send({
      title: `🏆 Won: ${raffle.name}`,
      url: raffleUrl(raffle.slug),
      color: COLOR_WIN,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: this.winWebhookUrl ?? this.webhookUrl, mention: this.winMention });
  }

  async fatal(message: string): Promise<boolean> {
    return this.send({
      title: 'Alphabot Auto Entry stopped',
      description: message.slice(0, 1000),
      color: COLOR_FATAL,
      timestamp: new Date().toISOString(),
    });
  }

  async phishingBlocked(raffle: RaffleForList, domain: string, source: string | null): Promise<boolean> {
    return this.send({
      title: `Phishing blocked: ${raffle.name}`,
      url: raffleUrl(raffle.slug),
      description: `Auto-entry diblokir karena domain **${domain}** terdaftar dalam blacklist **${source ?? 'phishing blacklist'}**.`,
      color: COLOR_FATAL,
      fields: raffleFields(raffle),
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * The one message that asks something of the owner.
   *
   * Hundreds of raffles sit behind a handful of Discord servers, and that is
   * the only part of the yield the bot cannot improve on its own. Until now
   * the answer lived in `/health`, where nobody was going to look.
   */
  async blockers(servers: BlockingServer[], pending: number): Promise<boolean> {
    if (servers.length === 0) return true;
    const targetUrl = this.blockerWebhookUrl ?? this.webhookUrl;
    if (!targetUrl) return true;

    const fields: EmbedField[] = servers.slice(0, 25).map((server, idx) => ({
      name: `${idx + 1}. ${server.label} — ${server.raffles} raffle/hari`,
      value: [
        // Roles are alternatives, not a checklist, so only the cheapest matters.
        server.roles.length > 0
          ? `Role termurah: **${server.roles[0]?.name}**`
          : 'Membership saja (tanpa role khusus)',
        server.invite
          ? `🔗 [Join Discord](${server.invite}) — ${server.invite}`
          : 'Link invite belum dipublikasikan Alphabot',
      ].join('\n'),
      inline: false,
    }));

    return this.send({
      title: '📌 Grup Discord Wajib Join (24 Jam Terakhir)',
      description: pending > 0
        ? `Urutan berdasarkan jumlah raffle per hari dalam 24 jam terakhir • Masih ada **${pending}** raffle yang belum dicek server-nya.`
        : 'Urutan berdasarkan jumlah raffle per hari dalam 24 jam terakhir.',
      color: COLOR_INFO,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Sends a structured NFT project research report (on win or manual trigger). */
  async researchReport(report: ResearchReport): Promise<boolean> {
    const { project: p, factors: f } = report;
    const prefix = report.trigger === 'win' ? '🔍 [WIN RESEARCH]' : '🎯 [RESEARCH]';
    const targetUrl = this.researchWebhookUrl
      ?? (report.trigger === 'win' ? (this.winWebhookUrl ?? this.webhookUrl) : this.webhookUrl);

    const breakdown = [
      `• Mutual/Founder: **${f.mutualsAndFounder.score}** — ${f.mutualsAndFounder.summary}`,
      `• Narasi/Meta: **${f.narrativeAndMeta.score}** — ${f.narrativeAndMeta.summary}`,
      `• WL Scarcity: **${f.wlScarcity.score}** — ${f.wlScarcity.summary}`,
      `• Tech/Unik: **${f.techAndUniqueness.score}** — ${f.techAndUniqueness.summary}`,
      `• Chain: **${f.chainFit.score}** | Mint Price: **${f.mintPricing.score}**`,
    ].join('\n').slice(0, 1024);

    const fields: EmbedField[] = [
      {
        name: 'Score & Verdict',
        value: `**${report.overallScore}/100** — \`${report.verdict}\``,
        inline: true,
      },
      {
        name: 'Confidence',
        value: `**${report.confidence}** (${report.dataSources.join(', ')})`,
        inline: true,
      },
      {
        name: 'Mint Details',
        value: formatMintDetails(report),
        inline: false,
      },
      {
        name: 'Breakdown (6 Indikator)',
        value: breakdown,
        inline: false,
      },
    ];

    if (report.greenFlags.length > 0) {
      fields.push({
        name: 'Green Flags',
        value: report.greenFlags.slice(0, 5).map((g) => `✅ ${g}`).join('\n').slice(0, 1024),
        inline: true,
      });
    }
    if (report.redFlags.length > 0) {
      fields.push({
        name: 'Red Flags',
        value: report.redFlags.slice(0, 5).map((r) => `⚠️ ${r}`).join('\n').slice(0, 1024),
        inline: true,
      });
    }

    const links: string[] = [];
    if (p.slug) links.push(`[Alphabot](${raffleUrl(p.slug)})`);
    if (p.twitterHandle) links.push(`[X (@${p.twitterHandle})](https://x.com/${p.twitterHandle})`);
    if (report.social?.websiteUrl) links.push(`[Website](${report.social.websiteUrl})`);
    if (p.discordUrl) links.push(`[Discord](${p.discordUrl})`);
    if (links.length > 0) {
      fields.push({ name: 'Links', value: links.join(' • '), inline: false });
    }

    return this.send({
      title: `${prefix} ${p.name}`.slice(0, 256),
      url: p.slug ? raffleUrl(p.slug) : undefined,
      description: report.summary.slice(0, 2000),
      color: verdictColor(report.verdict),
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Sends a consolidated Alpha Radar digest of top projects worth chasing for WL. */
  async alphaRadar(reports: ResearchReport[]): Promise<boolean> {
    if (reports.length === 0) return true;
    const targetUrl = this.researchWebhookUrl ?? this.webhookUrl;

    const fields: EmbedField[] = reports.slice(0, 8).map((r, index) => {
      const p = r.project;
      const price = p.isFreeMint === true ? 'Free' : (p.wlPrice ?? p.pubPrice ?? '?');
      const comp = p.avgCompetitionRatio !== null ? `${p.avgCompetitionRatio}x/slot` : 'N/A';
      const xLink = p.twitterHandle ? ` • [X](https://x.com/${p.twitterHandle})` : '';
      return {
        name: `${index + 1}. ${p.name} — ${r.overallScore}/100 (${r.verdict})`,
        value: [
          `Confidence: **${r.confidence}** | Chain: **${p.blockchain ?? '?'}** | Mint: **${price}** | Demand: **${comp}**`,
          `${r.summary.slice(0, 180)} — [Alphabot](${raffleUrl(p.slug)})${xLink}`,
        ].join('\n').slice(0, 1024),
        inline: false,
      };
    });

    return this.send({
      title: '📡 Alpha Radar — Top Upcoming NFT Projects',
      description: `Ditemukan ${reports.length} kandidat project baru untuk dipantau/dikejar WL-nya.`,
      color: COLOR_INFO,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Sends the newly rotated research console password to its dedicated Discord channel. */
  async researchPinRotated(
    pin: string,
    expiresAt: number,
    researchUrl: string | null,
  ): Promise<boolean> {
    if (!this.pinWebhookUrl) return false;

    const expiryUnix = Math.floor(expiresAt / 1000);
    const fields: EmbedField[] = [
      { name: 'Password Aktif', value: `\`${pin}\``, inline: true },
      { name: 'Berlaku Sampai', value: `<t:${expiryUnix}:F> (<t:${expiryUnix}:R>)`, inline: true },
    ];
    if (researchUrl) {
      fields.push({ name: 'Halaman Login', value: researchUrl, inline: false });
    }

    return this.send({
      title: 'Alphabot Research — Password Harian Baru',
      url: researchUrl ?? undefined,
      description: 'Password akses web console riset telah dirotasi otomatis (berlaku 24 jam).',
      color: COLOR_INFO,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: this.pinWebhookUrl });
  }

  /** Sends an H-24h or H-1h mint reminder embed for won or watchlisted projects. */
  async mintReminder(report: ResearchReport, window: '24h' | '1h'): Promise<boolean> {
    const targetUrl = this.mintWebhookUrl ?? this.researchWebhookUrl ?? this.webhookUrl;
    if (!targetUrl) return true;

    const p = report.project;
    const mintDate = p.mintDate ?? Date.now();
    const mintUnix = Math.floor(mintDate / 1000);
    const titlePrefix = window === '1h' ? '⏰ Mint 1 Jam Lagi:' : '📅 Pengingat Mint H-1:';
    const sourceLabel = report.trigger === 'win'
      ? (report.bookmarked ? 'Won + Watchlist' : 'Won')
      : 'Watchlist';

    const fields: EmbedField[] = [
      { name: 'Mint Info', value: formatMintDetails(report), inline: false },
      { name: 'Jadwal Mint', value: `<t:${mintUnix}:F> (<t:${mintUnix}:R>)`, inline: true },
      { name: 'Verdict & Skor', value: `\`${report.verdict}\` (${report.overallScore}/100)`, inline: true },
      { name: 'Source', value: sourceLabel, inline: true },
    ];

    const links: string[] = [];
    if (p.slug && !p.projectKey.startsWith('x:') && !p.projectKey.startsWith('manual:')) {
      links.push(`[Alphabot](${raffleUrl(p.slug)})`);
    }
    if (p.twitterHandle) links.push(`[X (@${p.twitterHandle})](https://x.com/${p.twitterHandle})`);
    if (report.social?.websiteUrl) links.push(`[Website](${report.social.websiteUrl})`);
    if (links.length > 0) {
      fields.push({ name: 'Links', value: links.join(' • '), inline: false });
    }

    return this.send({
      title: `${titlePrefix} ${p.name}`.slice(0, 256),
      url: p.slug ? raffleUrl(p.slug) : undefined,
      description: report.summary.slice(0, 500),
      color: window === '1h' ? COLOR_WIN : COLOR_INFO,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Sends an H-24h or H-1h reminder for an upcoming Alphabot Mint Calendar (.ics) event. */
  async calendarMintReminder(opts: {
    name: string;
    mintDate: number;
    twitterHandle: string | null;
    projectUrl: string | null;
    window: '24h' | '1h';
    matchedReport?: ResearchReport | null;
  }): Promise<boolean> {
    const targetUrl = this.mintWebhookUrl ?? this.researchWebhookUrl ?? this.webhookUrl;
    if (!targetUrl) return true;

    const mintUnix = Math.floor(opts.mintDate / 1000);
    const titlePrefix = opts.window === '1h' ? '⏰ Mint Calendar 1 Jam Lagi:' : '🗓️ Mint Calendar H-1:';
    const fields: EmbedField[] = [
      { name: 'Jadwal Mint', value: `<t:${mintUnix}:F> (<t:${mintUnix}:R>)`, inline: true },
    ];

    if (opts.matchedReport) {
      fields.push({
        name: 'Hasil Riset Bot',
        value: `\`${opts.matchedReport.verdict}\` (${opts.matchedReport.overallScore}/100)`,
        inline: true,
      });
      fields.push({
        name: 'Mint Info',
        value: formatMintDetails(opts.matchedReport),
        inline: false,
      });
    } else {
      fields.push({
        name: 'Sumber',
        value: 'Alphabot Mint Calendar',
        inline: true,
      });
    }

    const links: string[] = [];
    if (opts.projectUrl) links.push(`[Alphabot Project](${opts.projectUrl})`);
    if (opts.twitterHandle) links.push(`[X (@${opts.twitterHandle})](https://x.com/${opts.twitterHandle})`);
    if (links.length > 0) {
      fields.push({ name: 'Links', value: links.join(' • '), inline: false });
    }

    return this.send({
      title: `${titlePrefix} ${opts.name}`.slice(0, 256),
      url: opts.projectUrl ?? undefined,
      description: opts.matchedReport
        ? opts.matchedReport.summary.slice(0, 500)
        : 'Jadwal mint terdeteksi dari Alphabot Mint Calendar Anda.',
      color: opts.window === '1h' ? COLOR_WIN : COLOR_INFO,
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Sends an anti-spam diff alert when Smart Refresh detects material verdict/score/security shifts. */
  async researchUpdate(opts: {
    prev: ResearchReport;
    updated: ResearchReport;
    kind: 'light' | 'full';
    reasons: string[];
  }): Promise<boolean> {
    const targetUrl = this.researchWebhookUrl ?? this.webhookUrl;
    if (!targetUrl) return true;

    const { prev, updated, kind, reasons } = opts;
    const p = updated.project;
    const delta = updated.overallScore - prev.overallScore;
    const deltaText = delta > 0 ? `▲+${delta}` : (delta < 0 ? `▼${delta}` : '0');
    const verdictText = prev.verdict === updated.verdict
      ? `\`${updated.verdict}\` (tetap)`
      : `\`${prev.verdict}\` -> \`${updated.verdict}\``;

    const fields: EmbedField[] = [
      { name: 'Skor', value: `**${prev.overallScore} -> ${updated.overallScore}** (${deltaText})`, inline: true },
      { name: 'Verdict', value: verdictText, inline: true },
      { name: 'Mode Refresh', value: kind === 'full' ? 'Full (X + LLM)' : 'Light (Gratis)', inline: true },
    ];

    if (reasons.length > 0) {
      fields.push({
        name: 'Perubahan Terdeteksi',
        value: reasons.slice(0, 6).map((r) => `• ${r}`).join('\n').slice(0, 1024),
        inline: false,
      });
    }

    const links: string[] = [];
    if (p.slug && !p.projectKey.startsWith('x:') && !p.projectKey.startsWith('manual:')) {
      links.push(`[Alphabot](${raffleUrl(p.slug)})`);
    }
    if (p.twitterHandle) links.push(`[X (@${p.twitterHandle})](https://x.com/${p.twitterHandle})`);
    if (updated.social?.websiteUrl) links.push(`[Website](${updated.social.websiteUrl})`);
    if (p.discordUrl) links.push(`[Discord](${p.discordUrl})`);
    if (links.length > 0) {
      fields.push({ name: 'Links', value: links.join(' • '), inline: false });
    }

    const validUrl = p.slug && !p.projectKey.startsWith('x:') && !p.projectKey.startsWith('manual:')
      ? raffleUrl(p.slug)
      : undefined;

    return this.send({
      title: `🔄 Update Riset: ${p.name}`.slice(0, 256),
      url: validUrl,
      description: updated.summary.slice(0, 500),
      color: verdictColor(updated.verdict),
      fields,
      timestamp: new Date().toISOString(),
    }, { url: targetUrl });
  }

  /** Waits for alerts still queued, so a shutdown does not discard them. */
  async flush(): Promise<void> {
    await this.sender.drain();
  }

  /** Skips are the common case; logging them keeps the channel readable. */
  async skipped(raffle: RaffleForList, reason: SkipReason, detail?: string): Promise<void> {
    log.info(`Skipped ${raffle.slug}`, {
      reason,
      name: raffle.name,
      ...(detail ? { missing: detail } : {}),
    });
  }

  /**
   * True once Discord has the message. A channel that is not configured counts
   * as delivered: there is nothing outstanding, so nothing to retry.
   */
  private async send(embed: Embed, target?: Target): Promise<boolean> {
    const url = target?.url ?? this.webhookUrl;
    if (!url) return true;

    const mention = target?.mention;
    return this.sender.post(url, {
      ...(mention ? { content: mention } : {}),
      embeds: [embed],
    });
  }
}
