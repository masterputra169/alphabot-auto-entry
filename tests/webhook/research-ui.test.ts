import { describe, expect, it } from 'vitest';
import { renderResearchHtml } from '../../src/webhook/research-ui.js';

function extractInlineScripts(html: string): string[] {
  const scripts: string[] = [];
  const regex = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    if (match[1]?.trim()) scripts.push(match[1]);
  }
  return scripts;
}

describe('renderResearchHtml', () => {
  it('renders an accessible PIN login view when unauthenticated', () => {
    const html = renderResearchHtml({ pinRequired: true, authenticated: false });

    expect(html).toContain('id="loginForm"');
    expect(html).toContain('/api/research/login');
    expect(html).toContain('id="pinInput"');
    expect(html).not.toContain('id="reportsList"');
    expect(html).not.toContain('id="previewDrawer"');

    const scripts = extractInlineScripts(html);
    expect(scripts).toHaveLength(1);
    expect(() => new Function(scripts[0]!)).not.toThrow();
  });

  it('renders the clean paginated list, filter controls, and accessible preview dialog when authenticated', () => {
    const html = renderResearchHtml({ pinRequired: true, authenticated: true });

    expect(html).toContain('id="reportsList"');
    expect(html).toContain('id="paginationBar"');
    expect(html).not.toContain('id="pageSizeSelect"');
    expect(html).toContain('var pageSize = 5;');
    expect(html).toContain('data-filter="watchlist"');
    expect(html).toContain('data-filter="mint"');
    expect(html).toContain('exportMintIcs');
    expect(html).toContain('PHISHING / DRAINER');
    expect(html).toContain('id="btnHideSkip"');
    expect(html).toContain('id="botStatsPill"');
    expect(html).toContain('id="btnPreviewBookmark"');
    expect(html).toContain('id="btnPreviewDelete"');
    expect(html).toContain('id="btnPreviewMarket"');
    expect(html).toContain('/api/research/market');
    expect(html).toContain('md:h-[100dvh]');
    expect(html).toContain('md:overflow-hidden');
    expect(html).toContain('md:h-1/5');
    expect(html).not.toContain('id="kpiStrip"');
    expect(html).toContain('scroll-locked');
    expect(html).toContain('overscroll-behavior: contain');
    expect(html).toContain('id="listSearchInput"');
    expect(html).toContain('id="sortSelect"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="previewTitle"');
    expect(html).toContain('id="btnLogout"');
    expect(html).toContain('prefers-reduced-motion');
    expect(html).toContain('scoreDelta');
    expect(html).toContain('lastRefreshedAt');

    // No structural emoji icons in UI chrome.
    expect(html).not.toMatch(/[🔍🚀✨🤖📊🔥⚠️✅❤🔁👁]/u);

    const scripts = extractInlineScripts(html);
    expect(scripts).toHaveLength(1);
    expect(() => new Function(scripts[0]!)).not.toThrow();
  });

  it('omits logout button when PIN is not required', () => {
    const html = renderResearchHtml({ pinRequired: false, authenticated: false });
    expect(html).toContain('id="reportsList"');
    expect(html).not.toContain('id="btnLogout"');
  });

  it('renders a strictly read-only Public Alpha Radar view when mode is public', () => {
    const html = renderResearchHtml({ pinRequired: true, authenticated: false, mode: 'public' });

    expect(html).toContain('id="reportsList"');
    expect(html).toContain('id="publicModeBadge"');
    expect(html).toContain('id="btnPreviewMarket"');
    expect(html).toContain('/api/public/research');
    expect(html).toContain('/api/public/market');
    expect(html).toContain('md:h-[100dvh]');
    expect(html).toContain('md:overflow-hidden');
    expect(html).toContain('md:h-1/5');
    expect(html).toContain('exportMintIcs');

    expect(html).not.toContain('id="researchForm"');
    expect(html).not.toContain('id="btnRadar"');
    expect(html).not.toContain('id="botStatsPill"');
    expect(html).not.toContain('id="btnPreviewBookmark"');
    expect(html).not.toContain('id="btnPreviewDelete"');
    expect(html).not.toContain('id="btnPreviewRefresh"');
    expect(html).not.toContain('id="btnPreviewDiscord"');
    expect(html).not.toContain('data-filter="win"');
    expect(html).not.toContain('data-filter="watchlist"');

    const scripts = extractInlineScripts(html);
    expect(scripts).toHaveLength(1);
    expect(() => new Function(scripts[0]!)).not.toThrow();
  });
});
