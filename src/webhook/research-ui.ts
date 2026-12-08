export interface ResearchUiOptions {
  authenticated: boolean;
  pinRequired: boolean;
  mode?: 'admin' | 'public';
}

const FONT_LINK = '<link rel="preconnect" href="https://fonts.googleapis.com">'
  + '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
  + '<link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">';

const SHARED_STYLES = `
  :root {
    --bg-canvas: #0b0e14;
    --bg-surface: #121722;
    --bg-elevated: #192030;
    --bg-hover: #1e2638;
    --border-subtle: #232c3f;
    --border-strong: #334155;
    --text-primary: #f8fafc;
    --text-secondary: #cbd5e1;
    --text-muted: #94a3b8;
    --accent: #f59e0b;
    --accent-hover: #d97706;
    --accent-contrast: #0b0e14;
    --status-good: #10b981;
    --status-good-text: #34d399;
    --status-good-bg: rgba(16, 185, 129, 0.14);
    --status-good-border: rgba(16, 185, 129, 0.34);
    --status-warn: #f59e0b;
    --status-warn-text: #fbbf24;
    --status-warn-bg: rgba(245, 158, 11, 0.14);
    --status-warn-border: rgba(245, 158, 11, 0.34);
    --status-bad: #ef4444;
    --status-bad-text: #f87171;
    --status-bad-bg: rgba(239, 68, 68, 0.14);
    --status-bad-border: rgba(239, 68, 68, 0.34);
    --focus-ring: #f59e0b;
  }

  * { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    background-color: var(--bg-canvas);
    color: var(--text-primary);
    font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-variant-numeric: tabular-nums;
    -webkit-font-smoothing: antialiased;
    overflow-x: hidden;
  }

  .mono {
    font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }

  .surface {
    background-color: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .surface-elevated {
    background-color: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .btn-touch {
    min-height: 44px;
    min-width: 44px;
    cursor: pointer;
    transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease, opacity 180ms ease;
  }

  .row-item {
    cursor: pointer;
    transition: background-color 160ms ease, border-color 160ms ease;
  }

  .row-item:hover {
    background-color: var(--bg-hover);
  }

  .focusable:focus-visible,
  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  .drawer-backdrop {
    opacity: 0;
    transition: opacity 200ms ease;
    touch-action: none;
  }
  .drawer-backdrop.open {
    opacity: 1;
  }

  .scroll-locked {
    overflow: hidden !important;
    overscroll-behavior: none;
  }

  .drawer-scroll {
    overscroll-behavior: contain;
  }

  .drawer-panel {
    transform: translateX(100%);
    transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
    overscroll-behavior: contain;
  }
  .drawer-panel.open {
    transform: translateX(0);
  }

  @keyframes spinSlow {
    to { transform: rotate(360deg); }
  }
  .spin-icon {
    animation: spinSlow 0.9s linear infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    .btn-touch,
    .row-item,
    .drawer-backdrop,
    .drawer-panel {
      transition: none !important;
    }
    .spin-icon {
      animation: none !important;
    }
  }
`;

function renderLoginHtml(): string {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Alphabot Research — Masuk</title>
  ${FONT_LINK}
  <script src="https://cdn.tailwindcss.com"></script>
  <style>${SHARED_STYLES}</style>
</head>
<body class="min-h-screen flex items-center justify-center p-4">
  <main class="w-full max-w-sm surface rounded-2xl p-6 sm:p-7 shadow-2xl">
    <div class="flex items-center gap-3 mb-6">
      <div class="w-11 h-11 rounded-xl surface-elevated flex items-center justify-center shrink-0 text-[var(--accent)]">
        <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
          <path d="M9 12l2 2 4-4"></path>
        </svg>
      </div>
      <div class="min-w-0">
        <h1 class="text-base font-semibold tracking-tight text-[var(--text-primary)]">Alphabot Research</h1>
        <p class="text-xs text-[var(--text-muted)] mono truncate">Private Research Console</p>
      </div>
    </div>

    <form id="loginForm" class="space-y-4" novalidate>
      <div>
        <label for="pinInput" class="block text-xs font-medium text-[var(--text-secondary)] mb-2">
          Security PIN / Password
        </label>
        <input
          type="password"
          id="pinInput"
          name="pin"
          autocomplete="current-password"
          autofocus
          maxlength="32"
          placeholder="Masukkan password harian"
          class="w-full min-h-[44px] px-3.5 py-2.5 bg-[var(--bg-elevated)] border border-[var(--border-strong)] rounded-xl text-center mono text-base tracking-[0.2em] text-[var(--text-primary)] placeholder:tracking-normal placeholder:text-sm placeholder:text-[var(--text-muted)]"
          required
        >
      </div>

      <div
        id="errorMsg"
        role="alert"
        class="hidden text-xs px-3 py-2.5 rounded-xl bg-[var(--status-bad-bg)] border border-[var(--status-bad-border)] text-[var(--status-bad-text)]"
      >PIN tidak sesuai.</div>

      <button
        type="submit"
        id="btnSubmit"
        class="btn-touch w-full px-4 py-2.5 rounded-xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] font-semibold text-sm"
      >
        Buka Console
      </button>

      <a
        href="/public"
        class="block text-center text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] pt-1"
      >Lihat Alpha Radar Publik (Read-Only)</a>
    </form>
  </main>

  <script>
    (function () {
      var form = document.getElementById('loginForm');
      var pinInput = document.getElementById('pinInput');
      var btn = document.getElementById('btnSubmit');
      var err = document.getElementById('errorMsg');

      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        var pin = pinInput.value.trim();
        if (!pin) {
          err.textContent = 'PIN wajib diisi.';
          err.classList.remove('hidden');
          pinInput.focus();
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Memverifikasi...';
        err.classList.add('hidden');
        try {
          var res = await fetch('/api/research/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pin: pin })
          });
          var data = await res.json();
          if (data && data.ok) {
            window.location.reload();
            return;
          }
          err.textContent = (data && data.error) ? data.error : 'PIN tidak sesuai.';
          err.classList.remove('hidden');
          pinInput.select();
        } catch (_err) {
          err.textContent = 'Koneksi gagal. Coba lagi.';
          err.classList.remove('hidden');
        } finally {
          btn.disabled = false;
          btn.textContent = 'Buka Console';
        }
      });
    })();
  </script>
</body>
</html>`;
}

/**
 * Renders the `/research` web console following Minimalism & Swiss Style rules:
 * scannable paginated list view with progressive disclosure in a slide-over preview dialog.
 */
export function renderResearchHtml({ authenticated, pinRequired, mode = 'admin' }: ResearchUiOptions): string {
  const isPublic = mode === 'public';
  if (!isPublic && pinRequired && !authenticated) {
    return renderLoginHtml();
  }

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${isPublic ? 'Alphabot Alpha Radar — Public' : 'Alphabot Research &amp; Alpha Radar'}</title>
  ${FONT_LINK}
  <script src="https://cdn.tailwindcss.com"></script>
  <style>${SHARED_STYLES}</style>
</head>
<body class="min-h-screen md:h-[100dvh] md:overflow-hidden">
  <div class="max-w-6xl mx-auto h-full flex flex-col gap-2 px-3 sm:px-5 py-2.5">

    <header id="mainHeader" class="surface rounded-xl px-3 py-2 shrink-0 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
      <div class="flex items-center gap-2.5 shrink-0 min-w-0">
        <div class="w-8 h-8 rounded-lg surface-elevated flex items-center justify-center shrink-0 text-[var(--accent)]">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="M12 7v5l3 2"></path>
            <path d="M12 3v2"></path>
          </svg>
        </div>
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <h1 class="text-sm font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
            ${isPublic ? 'Alphabot Alpha Radar' : 'Alphabot Research'}
          </h1>
          ${isPublic
            ? '<span id="publicModeBadge" class="inline-flex items-center px-2 py-0.5 rounded-md surface-elevated text-[11px] mono text-[var(--text-secondary)] whitespace-nowrap">Public · Read-Only</span>'
            : '<span id="botStatsPill" class="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md surface-elevated text-[11px] mono text-[var(--text-secondary)] whitespace-nowrap"></span>'}
          <span id="capProviders" class="sr-only">Memuat provider...</span>
        </div>
      </div>

      ${isPublic ? '' : `<form id="researchForm" class="flex-1 min-w-0 flex items-center gap-1.5" aria-label="Pencarian dan Riset Baru">
        <label for="queryInput" class="sr-only">Alphabot slug, URL, @handle X, atau nama project</label>
        <input
          type="text"
          id="queryInput"
          placeholder="Riset baru: @handle X, URL/slug Alphabot, atau nama project"
          class="flex-1 min-w-0 h-9 px-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-lg text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          required
        >
        <label class="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg surface-elevated text-[11px] text-[var(--text-secondary)] cursor-pointer select-none shrink-0">
          <input type="checkbox" id="notifyChk" class="w-3.5 h-3.5 accent-[#f59e0b]">
          <span>Discord</span>
        </label>
        <button
          type="submit"
          id="btnResearch"
          class="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] shrink-0 cursor-pointer"
        >
          <svg class="w-3.5 h-3.5 text-[var(--accent)]" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7"></circle>
            <path d="M21 21l-4.35-4.35"></path>
          </svg>
          <span id="researchBtnLabel">Riset</span>
        </button>
      </form>`}

      <div class="flex items-center gap-1.5 shrink-0">
        ${isPublic
          ? `<a href="/research" id="btnAdminLogin" class="inline-flex items-center justify-center h-9 px-3 rounded-lg surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap">${authenticated ? 'Admin Console' : 'Admin'}</a>`
          : `<button
          type="button"
          id="btnRadar"
          class="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-contrast)] text-xs font-semibold whitespace-nowrap cursor-pointer"
        >
          <svg id="radarIcon" class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 2v4"></path>
            <path d="M12 18v4"></path>
            <path d="M4.93 4.93l2.83 2.83"></path>
            <path d="M16.24 16.24l2.83 2.83"></path>
            <path d="M2 12h4"></path>
            <path d="M18 12h4"></path>
            <circle cx="12" cy="12" r="3"></circle>
          </svg>
          <span id="radarLabel">Scan Radar</span>
        </button>
        ${pinRequired ? `<button
          type="button"
          id="btnLogout"
          class="inline-flex items-center justify-center h-9 px-3 rounded-lg surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap cursor-pointer"
        >Keluar</button>` : ''}`}
      </div>
    </header>

    <div
      id="statusMsg"
      role="status"
      aria-live="polite"
      class="hidden shrink-0 text-xs px-3 py-1.5 rounded-lg surface-elevated text-[var(--text-secondary)] mono"
    ></div>

    <section class="flex-1 min-h-0 flex flex-col gap-2" aria-label="Daftar Topik Riset">
      <div class="flex flex-col md:flex-row md:items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-1 overflow-x-auto md:overflow-visible flex-nowrap" id="filterTabs" role="tablist" aria-label="Filter sumber riset">
          <button type="button" data-filter="all" role="tab" aria-selected="true" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer">Semua</button>
          ${isPublic ? '' : '<button type="button" data-filter="watchlist" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Watchlist</button>'}
          <button type="button" data-filter="mint" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Mint</button>
          <button type="button" data-filter="chase" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Top</button>
          ${isPublic ? '' : '<button type="button" data-filter="win" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Menang</button>'}
          <button type="button" data-filter="radar" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Radar</button>
          <button type="button" data-filter="manual" role="tab" aria-selected="false" class="tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer">Manual</button>
        </div>

        <div class="flex items-center gap-1.5 shrink-0 flex-nowrap">
          <button
            type="button"
            id="btnHideSkip"
            aria-pressed="false"
            class="whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >Hide SKIP</button>
          <div class="flex-1 md:flex-initial">
            <label for="listSearchInput" class="sr-only">Filter daftar project</label>
            <input
              type="search"
              id="listSearchInput"
              placeholder="Filter daftar..."
              class="w-full md:w-36 h-8 px-2.5 surface rounded-lg text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            >
          </div>
          <div>
            <label for="sortSelect" class="sr-only">Urutkan berdasarkan</label>
            <select id="sortSelect" class="h-8 px-2.5 surface rounded-lg text-xs text-[var(--text-secondary)] cursor-pointer">
              <option value="recent">Terbaru</option>
              <option value="score">Skor</option>
              <option value="demand">Demand</option>
            </select>
          </div>
        </div>
      </div>

      <div class="surface rounded-xl overflow-hidden flex-1 min-h-0 flex flex-col">
        <div class="hidden md:grid md:grid-cols-12 gap-3 px-4 py-1.5 border-b border-[var(--border-subtle)] text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)] shrink-0">
          <div class="col-span-5">Topik / Project</div>
          <div class="col-span-2">Mint &amp; Supply</div>
          <div class="col-span-2">Demand &amp; Sosial</div>
          <div class="col-span-3 text-right">Verdict &amp; Skor</div>
        </div>

        <div id="reportsList" class="divide-y divide-[var(--border-subtle)] flex-1 min-h-0 flex flex-col overflow-y-auto md:overflow-hidden" role="list">
          <div class="p-8 text-center text-xs text-[var(--text-muted)]">Memuat daftar riset...</div>
        </div>
      </div>

      <nav id="paginationBar" class="hidden shrink-0 flex flex-col sm:flex-row items-center justify-between gap-2" aria-label="Navigasi halaman">
        <div class="flex flex-wrap items-center gap-2.5 text-[11px] text-[var(--text-muted)] mono">
          <span id="pageSummary"></span>
          <span class="hidden sm:inline text-[var(--border-strong)]">|</span>
          <span class="hidden sm:inline">Total <strong id="kpiTotal" class="text-[var(--text-primary)] font-semibold">0</strong></span>
          <span class="hidden sm:inline">Chase <strong id="kpiChase" class="text-[var(--status-good-text)] font-semibold">0</strong></span>
          <span class="hidden sm:inline">Avg <strong id="kpiAvg" class="text-[var(--text-primary)] font-semibold">0</strong></span>
        </div>
        <div id="pageControls" class="flex flex-wrap items-center justify-center gap-1"></div>
      </nav>
    </section>
  </div>

  <!-- Preview Slide-Over / Modal -->
  <div id="previewRoot" class="fixed inset-0 z-50 hidden" aria-hidden="true">
    <div id="previewBackdrop" class="drawer-backdrop fixed inset-0 bg-black/75 backdrop-blur-[2px]"></div>
    <div class="fixed inset-y-0 right-0 flex max-w-full pl-0 sm:pl-10">
      <div
        id="previewDrawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="previewTitle"
        tabindex="-1"
        class="drawer-panel w-screen max-w-2xl h-full surface border-l border-[var(--border-strong)] shadow-2xl flex flex-col outline-none"
      >
        <div class="px-4 sm:px-6 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                id="btnPrevTopic"
                class="btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Topik sebelumnya"
                title="Topik sebelumnya (Panah Kiri)"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6"></path>
                </svg>
              </button>
              <button
                type="button"
                id="btnNextTopic"
                class="btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Topik berikutnya"
                title="Topik berikutnya (Panah Kanan)"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M9 18l6-6-6-6"></path>
                </svg>
              </button>
              <span id="previewCounter" class="text-xs text-[var(--text-muted)] mono px-1.5"></span>
            </div>

            <div class="flex items-center gap-1.5">
              ${isPublic ? '' : `<button
                type="button"
                id="btnPreviewBookmark"
                aria-pressed="false"
                aria-label="Toggle Watchlist"
                title="Tambah / hapus Watchlist (pengingat mint)"
                class="btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
              >
                <svg id="bookmarkIcon" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon>
                </svg>
              </button>
              <button
                type="button"
                id="btnPreviewRefresh"
                class="btn-touch inline-flex items-center gap-1.5 px-3 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)]"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 12a9 9 0 1 1-2.64-6.36"></path>
                  <path d="M21 3v6h-6"></path>
                </svg>
                <span class="hidden sm:inline">Refresh</span>
              </button>`}
              <button
                type="button"
                id="btnPreviewMarket"
                title="Cek Floor Price & ROI (CoinGecko / Magic Eden)"
                class="btn-touch inline-flex items-center gap-1.5 px-3 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)]"
              >
                <span class="hidden sm:inline">Cek Floor</span>
              </button>
              ${isPublic ? '' : `<button
                type="button"
                id="btnPreviewDiscord"
                class="btn-touch inline-flex items-center gap-1.5 px-3 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)]"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M22 2L11 13"></path>
                  <path d="M22 2l-7 20-4-9-9-4 20-7z"></path>
                </svg>
                <span class="hidden sm:inline">Discord</span>
              </button>
              <button
                type="button"
                id="btnPreviewDelete"
                aria-label="Hapus laporan ini"
                title="Hapus laporan"
                class="btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--status-bad-bg)] text-[var(--text-muted)] hover:text-[var(--status-bad-text)]"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                  <path d="M10 11v6"></path>
                  <path d="M14 11v6"></path>
                </svg>
              </button>`}
              <button
                type="button"
                id="btnClosePreview"
                class="btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]"
                aria-label="Tutup jendela preview"
              >
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 6L6 18"></path>
                  <path d="M6 6l12 12"></path>
                </svg>
              </button>
            </div>
          </div>

          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h2 id="previewTitle" class="text-lg font-semibold tracking-tight text-[var(--text-primary)] truncate"></h2>
                <span id="previewVerdict"></span>
              </div>
              <p id="previewSubtitle" class="text-xs text-[var(--text-muted)] mono mt-1 truncate"></p>
            </div>
            <div class="text-right shrink-0">
              <div id="previewScore" class="text-2xl font-bold mono leading-none text-[var(--text-primary)]"></div>
              <div id="previewConfidence" class="text-[11px] mono mt-1"></div>
            </div>
          </div>
          <div id="previewActionStatus" role="status" aria-live="polite" class="hidden text-xs px-3 py-2 rounded-lg surface-elevated text-[var(--text-secondary)] mono"></div>
        </div>

        <div id="previewBody" class="drawer-scroll flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5"></div>

        <div id="previewFooter" class="px-4 sm:px-6 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0 flex flex-wrap items-center justify-between gap-2 text-xs"></div>
      </div>
    </div>
  </div>

  <script>
    (function () {
      var isPublicMode = ${isPublic ? 'true' : 'false'};
      var allReports = [];
      var filteredReports = [];
      var currentFilter = 'all';
      var searchText = '';
      var sortBy = 'recent';
      var hideSkip = false;
      try { hideSkip = localStorage.getItem('ab_hide_skip') === '1'; } catch (_e) {}
      var pageSize = 5;
      var currentPage = 1;
      var activePreviewId = null;
      var lastTriggerEl = null;
      var savedScrollY = 0;

      var reportsList = document.getElementById('reportsList');
      var paginationBar = document.getElementById('paginationBar');
      var pageSummary = document.getElementById('pageSummary');
      var pageControls = document.getElementById('pageControls');
      var previewRoot = document.getElementById('previewRoot');
      var previewBackdrop = document.getElementById('previewBackdrop');
      var previewDrawer = document.getElementById('previewDrawer');

      function esc(str) {
        return String(str == null ? '' : str)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function safeHttpUrl(url) {
        var s = String(url || '').trim();
        return /^https?:\\/\\//i.test(s) ? s : '';
      }

      function verdictMeta(v) {
        if (v === 'MUST_MINT' || v === 'CHASE_WL') {
          return {
            label: v === 'MUST_MINT' ? 'MUST MINT' : 'CHASE WL',
            cls: 'bg-[var(--status-good-bg)] text-[var(--status-good-text)] border border-[var(--status-good-border)]'
          };
        }
        if (v === 'WATCH') {
          return {
            label: 'WATCH',
            cls: 'bg-[var(--status-warn-bg)] text-[var(--status-warn-text)] border border-[var(--status-warn-border)]'
          };
        }
        return {
          label: 'SKIP',
          cls: 'bg-[var(--bg-elevated)] text-[var(--text-muted)] border border-[var(--border-subtle)]'
        };
      }

      function triggerLabel(t) {
        if (t === 'win') return 'Menang';
        if (t === 'radar') return 'Radar';
        return 'Manual';
      }

      function confidenceClass(c) {
        if (c === 'HIGH') return 'text-[var(--status-good-text)]';
        if (c === 'MEDIUM') return 'text-[var(--status-warn-text)]';
        return 'text-[var(--text-muted)]';
      }

      function scoreColor(score) {
        if (score >= 70) return 'var(--status-good)';
        if (score >= 50) return 'var(--status-warn)';
        return 'var(--status-bad)';
      }

      function formatFollowers(n) {
        if (n == null) return null;
        if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k';
        return String(n);
      }

      function formatMint(p) {
        if (!p) return '-';
        if (p.isFreeMint === true) return 'FREE';
        return p.wlPrice || p.pubPrice || '-';
      }

      function formatDateTime(ts) {
        if (!ts) return '-';
        try {
          return new Date(ts).toLocaleString('id-ID', {
            day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit'
          });
        } catch (_e) {
          return '-';
        }
      }

      function setStatus(msg, isError) {
        var el = document.getElementById('statusMsg');
        if (!msg) {
          el.classList.add('hidden');
          el.textContent = '';
          return;
        }
        el.classList.remove('hidden');
        el.style.borderColor = isError ? 'var(--status-bad-border)' : 'var(--border-subtle)';
        el.style.color = isError ? 'var(--status-bad-text)' : 'var(--text-secondary)';
        el.textContent = msg;
      }

      function syncHideSkipBtn() {
        var btn = document.getElementById('btnHideSkip');
        if (!btn) return;
        btn.setAttribute('aria-pressed', hideSkip ? 'true' : 'false');
        btn.className = hideSkip
          ? 'whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium bg-[var(--status-warn-bg)] border border-[var(--status-warn-border)] text-[var(--status-warn-text)] cursor-pointer'
          : 'whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] hover:bg-[var(--bg-hover)] cursor-pointer';
      }

      function applyFiltersAndSort() {
        var q = searchText.trim().toLowerCase();
        filteredReports = allReports.filter(function (r) {
          if (currentFilter === 'watchlist' && !r.bookmarked) return false;
          if (currentFilter === 'mint' && !(isPublicMode ? (r.project && typeof r.project.mintDate === 'number') : ((r.trigger === 'win' || Boolean(r.bookmarked)) && r.project && typeof r.project.mintDate === 'number'))) return false;
          if (currentFilter === 'chase' && r.verdict !== 'MUST_MINT' && r.verdict !== 'CHASE_WL') return false;
          if (currentFilter === 'win' && r.trigger !== 'win') return false;
          if (currentFilter === 'radar' && r.trigger !== 'radar') return false;
          if (currentFilter === 'manual' && r.trigger !== 'manual') return false;
          if (hideSkip && currentFilter !== 'watchlist' && currentFilter !== 'mint' && r.verdict === 'SKIP') return false;
          if (!q) return true;
          var p = r.project || {};
          var hay = [p.name, p.twitterHandle, p.blockchain, p.slug, r.verdict]
            .filter(Boolean).join(' ').toLowerCase();
          return hay.indexOf(q) !== -1;
        });

        filteredReports.sort(function (a, b) {
          if (currentFilter === 'mint') {
            return ((a.project && a.project.mintDate) || 0) - ((b.project && b.project.mintDate) || 0);
          }
          if (sortBy === 'score') {
            return (b.overallScore - a.overallScore) || (b.researchedAt - a.researchedAt);
          }
          if (sortBy === 'demand') {
            var da = (a.project && a.project.avgCompetitionRatio) || 0;
            var db = (b.project && b.project.avgCompetitionRatio) || 0;
            return (db - da) || (b.overallScore - a.overallScore);
          }
          return (b.researchedAt || 0) - (a.researchedAt || 0);
        });
      }

      function renderKpis() {
        var total = filteredReports.length;
        var chase = 0;
        var sum = 0;
        for (var i = 0; i < total; i++) {
          var item = filteredReports[i];
          if (item.verdict === 'MUST_MINT' || item.verdict === 'CHASE_WL') chase++;
          sum += item.overallScore || 0;
        }
        document.getElementById('kpiTotal').textContent = String(total);
        document.getElementById('kpiChase').textContent = String(chase);
        document.getElementById('kpiAvg').textContent = total > 0 ? String(Math.round(sum / total)) : '0';
      }

      function buildPageNumbers(current, totalPages) {
        if (totalPages <= 7) {
          var all = [];
          for (var i = 1; i <= totalPages; i++) all.push(i);
          return all;
        }
        var pages = [1];
        var start = Math.max(2, current - 1);
        var end = Math.min(totalPages - 1, current + 1);
        if (start > 2) pages.push('...');
        for (var p = start; p <= end; p++) pages.push(p);
        if (end < totalPages - 1) pages.push('...');
        pages.push(totalPages);
        return pages;
      }

      function renderPagination(totalItems, totalPages, startIdx, endIdx) {
        if (totalItems === 0) {
          paginationBar.classList.add('hidden');
          return;
        }
        paginationBar.classList.remove('hidden');
        pageSummary.textContent = 'Menampilkan ' + (startIdx + 1) + '-' + endIdx + ' dari ' + totalItems;

        var html = '';
        var prevDisabled = currentPage <= 1;
        html += '<button type="button" data-page="' + (currentPage - 1) + '" '
          + (prevDisabled ? 'disabled ' : '')
          + 'class="page-btn h-8 px-2.5 rounded-lg surface text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">Prev</button>';

        var items = buildPageNumbers(currentPage, totalPages);
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (it === '...') {
            html += '<span class="px-1.5 text-xs text-[var(--text-muted)] mono">...</span>';
          } else {
            var active = it === currentPage;
            html += '<button type="button" data-page="' + it + '" '
              + (active ? 'aria-current="page" ' : '')
              + 'class="page-btn h-8 min-w-[32px] px-2.5 rounded-lg text-xs mono font-semibold cursor-pointer '
              + (active
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                : 'surface text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]')
              + '">' + it + '</button>';
          }
        }

        var nextDisabled = currentPage >= totalPages;
        html += '<button type="button" data-page="' + (currentPage + 1) + '" '
          + (nextDisabled ? 'disabled ' : '')
          + 'class="page-btn h-8 px-2.5 rounded-lg surface text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer">Next</button>';

        pageControls.innerHTML = html;
      }

      function renderList() {
        applyFiltersAndSort();
        renderKpis();

        var total = filteredReports.length;
        if (total === 0) {
          reportsList.innerHTML = '<div class="p-10 text-center text-xs text-[var(--text-muted)]">Belum ada topik yang cocok dengan filter ini.</div>';
          paginationBar.classList.add('hidden');
          return;
        }

        var totalPages = Math.max(1, Math.ceil(total / pageSize));
        if (currentPage > totalPages) currentPage = totalPages;
        var startIdx = (currentPage - 1) * pageSize;
        var endIdx = Math.min(total, startIdx + pageSize);
        var slice = filteredReports.slice(startIdx, endIdx);

        var rowsHtml = '';
        for (var i = 0; i < slice.length; i++) {
          var r = slice[i];
          var p = r.project || {};
          var vm = verdictMeta(r.verdict);
          var mintStr = formatMint(p);
          var supplyStr = p.supply ? 'Supply ' + p.supply : '';
          if (r.market && r.market.floorNative != null) {
            var mktBit = 'Floor ' + r.market.floorNative + ' ' + (r.market.nativeSymbol || '')
              + (r.market.roiLabel ? ' · ' + r.market.roiLabel : '');
            supplyStr = supplyStr ? (supplyStr + ' · ' + mktBit) : mktBit;
          }
          var demandStr = p.avgCompetitionRatio != null ? p.avgCompetitionRatio + 'x/slot' : '-';
          var followers = r.social ? formatFollowers(r.social.followers) : null;
          var ethos = (r.social && r.social.ethosScore != null) ? 'E' + r.social.ethosScore : null;
          var socialLine = [followers ? followers + ' flw' : null, ethos].filter(Boolean).join(' · ') || '-';
          var metaSub = [
            p.twitterHandle ? '@' + p.twitterHandle : null,
            p.blockchain || null,
            triggerLabel(r.trigger)
          ].filter(Boolean).join(' · ');

          var deltaBadge = '';
          if (typeof r.scoreDelta === 'number' && r.scoreDelta !== 0) {
            var deltaCls = r.scoreDelta > 0
              ? 'text-[var(--status-good-text)]'
              : 'text-[var(--status-bad-text)]';
            var deltaLabel = r.scoreDelta > 0 ? ('\\u25B2+' + r.scoreDelta) : ('\\u25BC' + r.scoreDelta);
            deltaBadge = '<span class="ml-1 text-[10px] font-semibold ' + deltaCls + '">' + esc(deltaLabel) + '</span>';
          }

          rowsHtml += '<button type="button" role="listitem" data-report-id="' + esc(r.id) + '" '
            + 'aria-haspopup="dialog" '
            + 'class="row-item w-full text-left px-4 py-1.5 grid grid-cols-12 items-center gap-3 min-h-[54px] md:min-h-0 md:h-1/5 shrink-0">'
            + '  <div class="col-span-8 md:col-span-5 min-w-0">'
            + '    <div class="flex items-center gap-1.5 min-w-0">'
            + (r.bookmarked
              ? '<svg class="w-3.5 h-3.5 text-[var(--accent)] shrink-0" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg>'
              : '')
            + '      <span class="text-sm font-semibold text-[var(--text-primary)] truncate">' + esc(p.name) + '</span>'
            + '    </div>'
            + '    <div class="text-xs text-[var(--text-muted)] mono truncate mt-0.5">' + esc(metaSub) + '</div>'
            + '  </div>'
            + '  <div class="hidden md:block md:col-span-2 min-w-0">'
            + '    <div class="text-xs font-medium text-[var(--text-secondary)] mono truncate">' + esc(mintStr) + '</div>'
            + '    <div class="text-[11px] text-[var(--text-muted)] mono truncate">' + esc(supplyStr || '-') + '</div>'
            + '  </div>'
            + '  <div class="hidden md:block md:col-span-2 min-w-0">'
            + '    <div class="text-xs font-medium text-[var(--text-secondary)] mono truncate">' + esc(demandStr) + '</div>'
            + '    <div class="text-[11px] text-[var(--text-muted)] mono truncate">' + esc(socialLine) + '</div>'
            + '  </div>'
            + '  <div class="col-span-4 md:col-span-3 flex items-center justify-end gap-2.5">'
            + '    <span class="hidden sm:inline-flex px-2 py-0.5 rounded-md text-[10px] mono font-semibold uppercase ' + vm.cls + '">' + esc(vm.label) + '</span>'
            + '    <div class="text-right">'
            + '      <div class="text-sm font-bold mono text-[var(--text-primary)]">' + esc(r.overallScore) + deltaBadge + '</div>'
            + '      <div class="text-[10px] mono ' + confidenceClass(r.confidence) + '">' + esc(r.confidence) + '</div>'
            + '    </div>'
            + '    <svg class="w-4 h-4 text-[var(--text-muted)] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
            + '      <path d="M9 18l6-6-6-6"></path>'
            + '    </svg>'
            + '  </div>'
            + '</button>';
        }

        reportsList.innerHTML = rowsHtml;
        renderPagination(total, totalPages, startIdx, endIdx);
      }

      function findReportIndex(id) {
        for (var i = 0; i < filteredReports.length; i++) {
          if (filteredReports[i].id === id) return i;
        }
        return -1;
      }

      function padIcs(n) {
        return n < 10 ? '0' + n : String(n);
      }

      function toIcsUtc(ms) {
        var d = new Date(ms);
        return d.getUTCFullYear()
          + padIcs(d.getUTCMonth() + 1)
          + padIcs(d.getUTCDate())
          + 'T'
          + padIcs(d.getUTCHours())
          + padIcs(d.getUTCMinutes())
          + padIcs(d.getUTCSeconds())
          + 'Z';
      }

      function cleanIcsText(s) {
        return String(s || '').replace(/[\\r\\n]+/g, ' ').replace(/[;,\\\\]/g, ' ').trim();
      }

      function exportMintIcs(r) {
        var p = r.project || {};
        if (typeof p.mintDate !== 'number') return;
        var start = p.mintDate;
        var end = start + 3600000;
        var desc = 'Mint ' + cleanIcsText(p.name)
          + ' | Chain: ' + cleanIcsText(p.blockchain || '?')
          + ' | Price: ' + cleanIcsText(formatMint(p))
          + ' | Skor: ' + r.overallScore + '/100 (' + r.verdict + ')';
        var ics = [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//Alphabot Research//Mint Schedule//ID',
          'BEGIN:VEVENT',
          'UID:mint-' + cleanIcsText(r.id) + '@' + (window.location.hostname || 'alphabot.local'),
          'DTSTAMP:' + toIcsUtc(Date.now()),
          'DTSTART:' + toIcsUtc(start),
          'DTEND:' + toIcsUtc(end),
          'SUMMARY:NFT Mint: ' + cleanIcsText(p.name),
          'DESCRIPTION:' + desc,
          'BEGIN:VALARM',
          'TRIGGER:-PT30M',
          'ACTION:DISPLAY',
          'DESCRIPTION:Mint 30 menit lagi',
          'END:VALARM',
          'END:VEVENT',
          'END:VCALENDAR'
        ].join('\\r\\n');
        var blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = (p.slug || 'mint-schedule') + '.ics';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      }

      function renderPreviewContent(r, idx) {
        var p = r.project || {};
        var s = r.social || null;
        var f = r.factors || {};
        var dp = r.discordPulse || null;
        var sec = r.security || null;
        var vm = verdictMeta(r.verdict);

        document.getElementById('previewTitle').textContent = p.name || '-';
        var verdictEl = document.getElementById('previewVerdict');
        verdictEl.className = 'inline-flex px-2 py-0.5 rounded-md text-[10px] mono font-semibold uppercase ' + vm.cls;
        verdictEl.textContent = vm.label;

        var subParts = [
          p.twitterHandle ? '@' + p.twitterHandle : null,
          p.blockchain || 'Unknown Chain',
          triggerLabel(r.trigger),
          formatDateTime(r.researchedAt),
          r.lastRefreshedAt
            ? ('Update ' + formatDateTime(r.lastRefreshedAt) + (r.lastRefreshKind === 'full' ? ' (Full)' : ' (Light)'))
            : null
        ].filter(Boolean);
        document.getElementById('previewSubtitle').textContent = subParts.join(' · ');

        var previewDeltaHtml = '';
        if (typeof r.scoreDelta === 'number' && r.scoreDelta !== 0) {
          var pDeltaCls = r.scoreDelta > 0 ? 'text-[var(--status-good-text)]' : 'text-[var(--status-bad-text)]';
          var pDeltaLabel = r.scoreDelta > 0 ? ('\\u25B2+' + r.scoreDelta) : ('\\u25BC' + r.scoreDelta);
          previewDeltaHtml = '<span class="ml-1.5 text-xs font-semibold ' + pDeltaCls + '">' + esc(pDeltaLabel) + '</span>';
        }
        document.getElementById('previewScore').innerHTML = esc(r.overallScore)
          + '<span class="text-xs font-normal text-[var(--text-muted)]">/100</span>'
          + previewDeltaHtml;
        var confEl = document.getElementById('previewConfidence');
        confEl.className = 'text-[11px] mono ' + confidenceClass(r.confidence);
        confEl.textContent = 'Confidence: ' + (r.confidence || 'LOW')
          + (r.previousVerdict && r.previousVerdict !== r.verdict ? ' (dari ' + r.previousVerdict + ')' : '');

        document.getElementById('previewCounter').textContent = idx >= 0
          ? (idx + 1) + ' / ' + filteredReports.length
          : '';
        document.getElementById('btnPrevTopic').disabled = idx <= 0;
        document.getElementById('btnNextTopic').disabled = idx < 0 || idx >= filteredReports.length - 1;

        var bmBtn = document.getElementById('btnPreviewBookmark');
        var bmIcon = document.getElementById('bookmarkIcon');
        if (bmBtn && bmIcon) {
          var isBm = Boolean(r.bookmarked);
          bmBtn.setAttribute('aria-pressed', isBm ? 'true' : 'false');
          bmBtn.className = isBm
            ? 'btn-touch inline-flex items-center justify-center px-2.5 rounded-xl bg-[var(--status-warn-bg)] border border-[var(--status-warn-border)] text-[var(--accent)]'
            : 'btn-touch inline-flex items-center justify-center px-2.5 rounded-xl surface-elevated hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]';
          bmIcon.setAttribute('fill', isBm ? 'currentColor' : 'none');
        }

        var mkt = r.market || null;
        var floorDisplay = (mkt && mkt.floorNative != null)
          ? mkt.floorNative + ' ' + (mkt.nativeSymbol || '')
            + (mkt.roiLabel ? ' · ' + mkt.roiLabel : '')
          : '-';

        var metricCards = [
          ['Mint Price', formatMint(p)],
          ['Supply', p.supply || '-'],
          ['Floor & ROI', floorDisplay],
          ['Raffle & Demand', (p.raffleCount || 0) + 'x · ' + (p.avgCompetitionRatio != null ? p.avgCompetitionRatio + 'x/slot' : '-')],
          ['Followers X', (s && s.followers != null) ? s.followers.toLocaleString('id-ID') : '-'],
          ['Umur Akun X', (s && s.accountAgeDays != null) ? s.accountAgeDays + ' hari' : '-'],
          ['Ethos / Sorsa', [
            (s && s.ethosScore != null) ? 'Ethos ' + s.ethosScore : null,
            (s && s.sorsaScore != null) ? 'Sorsa ' + s.sorsaScore : null
          ].filter(Boolean).join(' · ') || '-'],
          ['Discord Online', dp ? (dp.onlineCount + '/' + dp.memberCount + ' (' + dp.onlineRatio + '%)') : '-'],
          ['Umur Domain', sec ? (sec.phishingBlacklisted ? 'BLACKLISTED' : (sec.domainAgeDays != null ? sec.domainAgeDays + ' hari' : '-')) : '-'],
          ['Jadwal Mint', p.mintDate ? formatDateTime(p.mintDate) : '-']
        ];

        var phishingBanner = (sec && sec.phishingBlacklisted)
          ? '<div role="alert" class="rounded-xl p-3.5 bg-[var(--status-bad-bg)] border border-[var(--status-bad-border)] text-[var(--status-bad-text)] text-xs font-semibold">'
            + 'PERINGATAN KEAMANAN: Domain ' + esc(sec.websiteDomain || '-') + ' terdaftar dalam blacklist PHISHING / DRAINER (' + esc(sec.phishingSource || 'MetaMask') + '). Jangan hubungkan wallet utama!'
            + '</div>'
          : '';

        var metricsHtml = '<div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">';
        for (var m = 0; m < metricCards.length; m++) {
          metricsHtml += '<div class="surface-elevated rounded-xl p-3">'
            + '<div class="text-[11px] text-[var(--text-muted)]">' + esc(metricCards[m][0]) + '</div>'
            + '<div class="text-xs font-semibold text-[var(--text-primary)] mono mt-1 truncate">' + esc(metricCards[m][1]) + '</div>'
            + '</div>';
        }
        metricsHtml += '</div>';

        var summaryHtml = '<section class="surface-elevated rounded-xl p-4">'
          + '<h3 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-2">Ringkasan Eksekutif</h3>'
          + '<p class="text-sm text-[var(--text-secondary)] leading-relaxed max-w-prose">' + esc(r.summary) + '</p>'
          + '</section>';

        var factorDefs = [
          ['Mutual & Founder', f.mutualsAndFounder],
          ['Narasi & Meta', f.narrativeAndMeta],
          ['WL Scarcity', f.wlScarcity],
          ['Tech & Keunikan', f.techAndUniqueness],
          ['Chain Fit', f.chainFit],
          ['Mint Pricing', f.mintPricing]
        ];
        var factorsHtml = '<section class="space-y-2.5">'
          + '<h3 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Skor per Faktor</h3>'
          + '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">';
        for (var fi = 0; fi < factorDefs.length; fi++) {
          var item = factorDefs[fi][1] || { score: 0, summary: '-' };
          var barVal = Math.max(0, Math.min(100, Number(item.score || 0)));
          factorsHtml += '<div class="surface-elevated rounded-xl p-3">'
            + '<div class="flex items-center justify-between text-xs mb-1.5">'
            + '  <span class="font-medium text-[var(--text-secondary)]">' + esc(factorDefs[fi][0]) + '</span>'
            + '  <span class="mono font-semibold text-[var(--text-primary)]">' + barVal + '</span>'
            + '</div>'
            + '<div class="w-full h-1.5 bg-[var(--bg-canvas)] rounded-full overflow-hidden mb-2">'
            + '  <div class="h-1.5 rounded-full" style="width:' + barVal + '%;background-color:' + scoreColor(barVal) + '"></div>'
            + '</div>'
            + '<p class="text-xs text-[var(--text-muted)] leading-relaxed">' + esc(item.summary) + '</p>'
            + '</div>';
        }
        factorsHtml += '</div></section>';

        var greens = r.greenFlags || [];
        var reds = r.redFlags || [];
        var flagsHtml = '';
        if (greens.length > 0 || reds.length > 0) {
          flagsHtml += '<section class="grid grid-cols-1 sm:grid-cols-2 gap-3">';
          flagsHtml += '<div class="surface-elevated rounded-xl p-3.5 space-y-2">'
            + '<div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--status-good-text)]">'
            + '  <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"></path></svg>'
            + '  <span>Green Flags</span>'
            + '</div>'
            + '<ul class="space-y-1.5 text-xs text-[var(--text-secondary)]">';
          if (greens.length === 0) {
            flagsHtml += '<li class="text-[var(--text-muted)]">Tidak ada catatan positif khusus.</li>';
          } else {
            for (var gi = 0; gi < greens.length; gi++) {
              flagsHtml += '<li class="leading-snug">+ ' + esc(greens[gi]) + '</li>';
            }
          }
          flagsHtml += '</ul></div>';

          flagsHtml += '<div class="surface-elevated rounded-xl p-3.5 space-y-2">'
            + '<div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--status-bad-text)]">'
            + '  <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 9v4"></path><path d="M12 17h.01"></path><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path></svg>'
            + '  <span>Red Flags</span>'
            + '</div>'
            + '<ul class="space-y-1.5 text-xs text-[var(--text-secondary)]">';
          if (reds.length === 0) {
            flagsHtml += '<li class="text-[var(--text-muted)]">Tidak ada red flag mencolok.</li>';
          } else {
            for (var ri = 0; ri < reds.length; ri++) {
              flagsHtml += '<li class="leading-snug">- ' + esc(reds[ri]) + '</li>';
            }
          }
          flagsHtml += '</ul></div></section>';
        }

        var socialSignalsHtml = '';
        var mentions = (s && s.communityMentions) ? s.communityMentions.slice(0, 5) : [];
        var tweets = (s && s.recentTweets) ? s.recentTweets.slice(0, 5) : [];
        var webSummary = (s && s.websiteSummary) ? s.websiteSummary : '';
        if (webSummary || mentions.length > 0 || tweets.length > 0) {
          socialSignalsHtml += '<section class="surface-elevated rounded-xl p-3.5 space-y-3">'
            + '<h3 class="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Sinyal Website &amp; X Terbaru</h3>';
          if (webSummary) {
            socialSignalsHtml += '<div class="text-xs text-[var(--text-secondary)] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-lg p-2.5">'
              + '<span class="text-[var(--text-muted)] mono">Website:</span> ' + esc(webSummary)
              + '</div>';
          }
          if (mentions.length > 0) {
            socialSignalsHtml += '<div class="space-y-1.5">'
              + '<div class="text-[11px] font-medium text-[var(--text-muted)]">Mention Komunitas</div>';
            for (var mi = 0; mi < mentions.length; mi++) {
              var mItem = mentions[mi];
              socialSignalsHtml += '<div class="text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-lg p-2.5 space-y-1">'
                + '<div class="flex items-center justify-between text-[11px] text-[var(--text-muted)] mono">'
                + '  <span>' + esc(mItem.author ? '@' + mItem.author : 'X User') + '</span>'
                + '  <span>' + esc(mItem.likes) + ' likes · ' + esc(mItem.views) + ' views</span>'
                + '</div>'
                + '<p class="text-[var(--text-secondary)] leading-snug">' + esc(mItem.text) + '</p>'
                + '</div>';
            }
            socialSignalsHtml += '</div>';
          }
          if (tweets.length > 0) {
            socialSignalsHtml += '<div class="space-y-1.5">'
              + '<div class="text-[11px] font-medium text-[var(--text-muted)]">Tweet Akun Resmi</div>';
            for (var ti = 0; ti < tweets.length; ti++) {
              var tItem = tweets[ti];
              socialSignalsHtml += '<div class="text-xs bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded-lg p-2.5 space-y-1">'
                + '<div class="text-[11px] text-[var(--text-muted)] mono">' + esc(tItem.likes) + ' likes · ' + esc(tItem.retweets) + ' RT · ' + esc(tItem.views) + ' views</div>'
                + '<p class="text-[var(--text-secondary)] leading-snug">' + esc(tItem.text) + '</p>'
                + '</div>';
            }
            socialSignalsHtml += '</div>';
          }
          socialSignalsHtml += '</section>';
        }

        document.getElementById('previewBody').innerHTML = phishingBanner + metricsHtml + summaryHtml + factorsHtml + flagsHtml + socialSignalsHtml;

        var links = [];
        var abUrl = (p.slug && p.projectKey && p.projectKey.indexOf('x:') !== 0 && p.projectKey.indexOf('manual:') !== 0)
          ? 'https://www.alphabot.app/' + encodeURIComponent(p.slug)
          : '';
        if (abUrl) links.push(['Alphabot', abUrl]);
        if (p.twitterHandle) links.push(['X Profile', 'https://x.com/' + encodeURIComponent(p.twitterHandle)]);
        var webUrl = safeHttpUrl(s && s.websiteUrl);
        if (webUrl) links.push(['Website', webUrl]);
        var discUrl = safeHttpUrl(p.discordUrl);
        if (discUrl) links.push(['Discord', discUrl]);

        var linksHtml = '<div class="flex flex-wrap items-center gap-2">';
        if (typeof p.mintDate === 'number') {
          linksHtml += '<button type="button" id="btnExportIcs" '
            + 'class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--status-warn-bg)] border border-[var(--status-warn-border)] text-xs font-medium text-[var(--accent)] cursor-pointer">'
            + 'Kalender (.ics)</button>';
        }
        for (var li = 0; li < links.length; li++) {
          linksHtml += '<a href="' + esc(links[li][1]) + '" target="_blank" rel="noopener noreferrer" '
            + 'class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg surface-elevated hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-secondary)]">'
            + esc(links[li][0])
            + '</a>';
        }
        linksHtml += '</div>';
        var srcHtml = '<span class="text-[11px] text-[var(--text-muted)] mono">Sources: ' + esc((r.dataSources || []).join(', ')) + '</span>';
        document.getElementById('previewFooter').innerHTML = srcHtml + linksHtml;
        var icsBtn = document.getElementById('btnExportIcs');
        if (icsBtn) {
          icsBtn.addEventListener('click', function () { exportMintIcs(r); });
        }
      }

      function openPreviewById(id, triggerEl) {
        var idx = findReportIndex(id);
        if (idx < 0) return;
        if (triggerEl) lastTriggerEl = triggerEl;
        activePreviewId = id;
        document.getElementById('previewActionStatus').classList.add('hidden');
        renderPreviewContent(filteredReports[idx], idx);

        previewRoot.classList.remove('hidden');
        previewRoot.setAttribute('aria-hidden', 'false');

        savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        document.documentElement.classList.add('scroll-locked');
        document.body.classList.add('scroll-locked');
        document.body.style.position = 'fixed';
        document.body.style.top = (-savedScrollY) + 'px';
        document.body.style.left = '0';
        document.body.style.right = '0';
        document.body.style.width = '100%';

        requestAnimationFrame(function () {
          previewBackdrop.classList.add('open');
          previewDrawer.classList.add('open');
          previewDrawer.focus();
        });
      }

      function closePreview() {
        if (previewRoot.classList.contains('hidden')) return;
        activePreviewId = null;
        previewBackdrop.classList.remove('open');
        previewDrawer.classList.remove('open');
        previewRoot.setAttribute('aria-hidden', 'true');

        document.documentElement.classList.remove('scroll-locked');
        document.body.classList.remove('scroll-locked');
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        document.body.style.width = '';
        window.scrollTo(0, savedScrollY);

        setTimeout(function () {
          if (activePreviewId === null) {
            previewRoot.classList.add('hidden');
          }
        }, 190);

        if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
          lastTriggerEl.focus();
          lastTriggerEl = null;
        }
      }

      function stepPreview(delta) {
        if (!activePreviewId) return;
        var idx = findReportIndex(activePreviewId);
        var nextIdx = idx + delta;
        if (nextIdx < 0 || nextIdx >= filteredReports.length) return;
        var nextReport = filteredReports[nextIdx];
        activePreviewId = nextReport.id;
        renderPreviewContent(nextReport, nextIdx);
      }

      function trapModalFocus(e) {
        if (previewRoot.classList.contains('hidden')) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          closePreview();
          return;
        }
        var activeTag = document.activeElement ? document.activeElement.tagName : '';
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            stepPreview(-1);
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            stepPreview(1);
            return;
          }
        }
        if (e.key !== 'Tab') return;
        var focusables = previewDrawer.querySelectorAll(
          'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }

      async function loadReports(openIdAfterLoad) {
        var res = await fetch(isPublicMode ? '/api/public/research' : '/api/research');
        if (res.status === 401 && !isPublicMode) {
          window.location.reload();
          return;
        }
        var data = await res.json();
        if (data && data.capabilities) {
          var c = data.capabilities;
          var active = [
            'Alphabot',
            c.freeX ? 'FxTwitter + Ethos' : null,
            c.twitterApiIo ? 'twitterapi.io' : null,
            c.sorsa ? 'Sorsa' : null,
            c.llm ? (c.llmModel || 'LLM') : null
          ].filter(Boolean);
          document.getElementById('capProviders').textContent = active.join(' · ');
          var hdr = document.getElementById('mainHeader');
          if (hdr) hdr.title = 'Provider aktif: ' + active.join(' · ');
        }
        if (data && data.botStats) {
          var bs = data.botStats;
          var pill = document.getElementById('botStatsPill');
          if (pill) {
            pill.textContent = 'Entered ' + (bs.entered || 0)
              + ' · Won ' + (bs.won || 0)
              + ' · Pending ' + (bs.pending || 0)
              + ' · GET ' + (bs.getBudgetRemaining || 0) + '/' + (bs.getBudgetMax || 28);
          }
        }
        allReports = (data && data.reports) ? data.reports : [];
        renderList();
        if (openIdAfterLoad) {
          openPreviewById(openIdAfterLoad);
        }
      }

      async function toggleBookmarkForPreview() {
        if (!activePreviewId) return;
        var idx = findReportIndex(activePreviewId);
        if (idx < 0) return;
        var current = filteredReports[idx];
        var nextState = !current.bookmarked;
        var box = document.getElementById('previewActionStatus');
        var btn = document.getElementById('btnPreviewBookmark');
        btn.disabled = true;
        try {
          var res = await fetch('/api/research/bookmark', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: current.id, bookmarked: nextState })
          });
          var data = await res.json();
          if (data && data.ok && data.report) {
            for (var i = 0; i < allReports.length; i++) {
              if (allReports[i].id === data.report.id) allReports[i] = data.report;
            }
            renderList();
            var newIdx = findReportIndex(data.report.id);
            if (newIdx >= 0) renderPreviewContent(filteredReports[newIdx], newIdx);
            box.classList.remove('hidden');
            box.textContent = nextState
              ? 'Ditambahkan ke Watchlist (pengingat mint H-24j & H-1j aktif).'
              : 'Dihapus dari Watchlist.';
          }
        } catch (_e) {
          box.classList.remove('hidden');
          box.textContent = 'Gagal mengubah status Watchlist.';
        } finally {
          btn.disabled = false;
        }
      }

      async function refreshMarketForPreview() {
        if (!activePreviewId) return;
        var idx = findReportIndex(activePreviewId);
        if (idx < 0) return;
        var current = filteredReports[idx];
        var box = document.getElementById('previewActionStatus');
        var btn = document.getElementById('btnPreviewMarket');
        btn.disabled = true;
        box.classList.remove('hidden');
        box.textContent = 'Mengecek floor price di CoinGecko / Magic Eden...';
        try {
          var res = await fetch(isPublicMode ? '/api/public/market' : '/api/research/market', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: current.id })
          });
          var data = await res.json();
          if (data && data.ok && data.report) {
            for (var i = 0; i < allReports.length; i++) {
              if (allReports[i].id === data.report.id) allReports[i] = data.report;
            }
            renderList();
            var newIdx = findReportIndex(data.report.id);
            if (newIdx >= 0) renderPreviewContent(filteredReports[newIdx], newIdx);
            if (data.found && data.report.market && data.report.market.floorNative != null) {
              var m = data.report.market;
              box.textContent = 'Floor: ' + m.floorNative + ' ' + m.nativeSymbol
                + (m.floorUsd != null ? ' (~$' + m.floorUsd + ')' : '')
                + (m.roiLabel ? ' · ' + m.roiLabel : '');
            } else {
              box.textContent = 'Data floor belum terdaftar di CoinGecko / Magic Eden untuk collection ini.';
            }
          } else {
            box.textContent = 'Gagal cek floor: ' + ((data && data.error) || 'Request ditolak');
          }
        } catch (_e) {
          box.textContent = 'Gagal menghubungi server untuk cek floor.';
        } finally {
          btn.disabled = false;
        }
      }

      async function deletePreviewReport() {
        if (!activePreviewId) return;
        var idx = findReportIndex(activePreviewId);
        if (idx < 0) return;
        var target = filteredReports[idx];
        var name = (target.project && target.project.name) || 'laporan ini';
        if (!window.confirm('Hapus laporan ' + name + '?')) return;
        var btn = document.getElementById('btnPreviewDelete');
        btn.disabled = true;
        try {
          var res = await fetch('/api/research/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: target.id })
          });
          var data = await res.json();
          if (data && data.ok) {
            allReports = allReports.filter(function (r) { return r.id !== target.id; });
            closePreview();
            renderList();
            setStatus('Laporan ' + name + ' dihapus.', false);
          }
        } catch (_e) {
          setStatus('Gagal menghapus laporan.', true);
        } finally {
          btn.disabled = false;
        }
      }

      async function runActionForPreview(forceRefresh, notifyDiscord) {
        if (!activePreviewId) return;
        var idx = findReportIndex(activePreviewId);
        if (idx < 0) return;
        var r = filteredReports[idx];
        var p = r.project || {};
        var query = p.twitterHandle ? ('@' + p.twitterHandle) : (p.slug || p.name);
        if (!query) return;

        var box = document.getElementById('previewActionStatus');
        var refreshBtn = document.getElementById('btnPreviewRefresh');
        var discordBtn = document.getElementById('btnPreviewDiscord');
        refreshBtn.disabled = true;
        discordBtn.disabled = true;
        box.classList.remove('hidden');
        box.textContent = forceRefresh ? 'Menjalankan riset ulang...' : 'Mengirim laporan ke Discord...';

        try {
          var res = await fetch('/api/research', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: query, force: forceRefresh, notify: notifyDiscord })
          });
          var data = await res.json();
          if (data && data.ok && data.report) {
            await loadReports();
            var newIdx = findReportIndex(data.report.id);
            if (newIdx >= 0) {
              activePreviewId = data.report.id;
              renderPreviewContent(filteredReports[newIdx], newIdx);
            }
            box.textContent = forceRefresh
              ? 'Riset diperbarui: skor ' + data.report.overallScore + '/100 (' + data.report.verdict + ').'
              : 'Laporan dikirim ke channel Discord research.';
          } else {
            box.textContent = 'Gagal: ' + ((data && data.error) || 'Request ditolak');
          }
        } catch (_e) {
          box.textContent = 'Koneksi gagal saat menghubungi server.';
        } finally {
          refreshBtn.disabled = false;
          discordBtn.disabled = false;
        }
      }

      reportsList.addEventListener('click', function (e) {
        var row = e.target.closest('[data-report-id]');
        if (!row) return;
        openPreviewById(row.getAttribute('data-report-id'), row);
      });

      pageControls.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-page]');
        if (!btn || btn.disabled) return;
        var next = Number(btn.getAttribute('data-page'));
        if (Number.isFinite(next) && next >= 1) {
          currentPage = next;
          renderList();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });

      document.getElementById('filterTabs').addEventListener('click', function (e) {
        var btn = e.target.closest('.tab-btn');
        if (!btn) return;
        currentFilter = btn.getAttribute('data-filter') || 'all';
        currentPage = 1;
        var tabs = document.querySelectorAll('.tab-btn');
        for (var i = 0; i < tabs.length; i++) {
          var isSelected = tabs[i] === btn;
          tabs[i].setAttribute('aria-selected', isSelected ? 'true' : 'false');
          tabs[i].className = isSelected
            ? 'tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[var(--text-primary)] cursor-pointer'
            : 'tab-btn whitespace-nowrap h-8 px-2.5 rounded-lg text-xs font-medium surface text-[var(--text-muted)] cursor-pointer';
        }
        renderList();
      });

      document.getElementById('btnHideSkip').addEventListener('click', function () {
        hideSkip = !hideSkip;
        try { localStorage.setItem('ab_hide_skip', hideSkip ? '1' : '0'); } catch (_e) {}
        currentPage = 1;
        syncHideSkipBtn();
        renderList();
      });

      document.getElementById('listSearchInput').addEventListener('input', function (e) {
        searchText = e.target.value || '';
        currentPage = 1;
        renderList();
      });

      document.getElementById('sortSelect').addEventListener('change', function (e) {
        sortBy = e.target.value || 'recent';
        currentPage = 1;
        renderList();
      });

      var researchFormEl = document.getElementById('researchForm');
      if (researchFormEl) researchFormEl.addEventListener('submit', async function (e) {
        e.preventDefault();
        var input = document.getElementById('queryInput');
        var query = input.value.trim();
        var notify = document.getElementById('notifyChk').checked;
        var btn = document.getElementById('btnResearch');
        var lbl = document.getElementById('researchBtnLabel');
        if (!query) return;

        btn.disabled = true;
        lbl.textContent = 'Menganalisis...';
        setStatus('Menjalankan riset untuk ' + query + '...', false);
        try {
          var res = await fetch('/api/research', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: query, force: true, notify: notify })
          });
          var data = await res.json();
          if (data && data.ok && data.report) {
            input.value = '';
            setStatus('Selesai: ' + data.report.project.name + ' (' + data.report.overallScore + '/100, ' + data.report.verdict + ')', false);
            currentPage = 1;
            await loadReports(data.report.id);
          } else {
            setStatus('Error: ' + ((data && data.error) || 'Gagal menjalankan riset'), true);
          }
        } catch (_err) {
          setStatus('Request riset gagal.', true);
        } finally {
          btn.disabled = false;
          lbl.textContent = 'Riset';
        }
      });

      var radarBtnEl = document.getElementById('btnRadar');
      if (radarBtnEl) radarBtnEl.addEventListener('click', async function () {
        var btn = document.getElementById('btnRadar');
        var icon = document.getElementById('radarIcon');
        var lbl = document.getElementById('radarLabel');
        btn.disabled = true;
        icon.classList.add('spin-icon');
        lbl.textContent = 'Memindai...';
        setStatus('Memindai project aktif terbaru di Alphabot...', false);
        try {
          var res = await fetch('/api/radar/run', { method: 'POST' });
          var data = await res.json();
          if (data && data.ok) {
            setStatus('Alpha Radar selesai: ' + data.count + ' project baru dianalisis.', false);
            currentPage = 1;
            await loadReports();
          } else {
            setStatus('Error: ' + ((data && data.error) || 'Scan radar gagal'), true);
          }
        } catch (_err) {
          setStatus('Scan Alpha Radar gagal.', true);
        } finally {
          btn.disabled = false;
          icon.classList.remove('spin-icon');
          lbl.textContent = 'Scan Radar';
        }
      });

      var logoutBtn = document.getElementById('btnLogout');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', async function () {
          await fetch('/api/research/logout', { method: 'POST' });
          window.location.reload();
        });
      }

      document.getElementById('btnClosePreview').addEventListener('click', closePreview);
      previewBackdrop.addEventListener('click', closePreview);
      previewBackdrop.addEventListener('wheel', function (e) { e.preventDefault(); }, { passive: false });
      previewBackdrop.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
      document.getElementById('btnPrevTopic').addEventListener('click', function () { stepPreview(-1); });
      document.getElementById('btnNextTopic').addEventListener('click', function () { stepPreview(1); });
      var bmBtnEl = document.getElementById('btnPreviewBookmark');
      if (bmBtnEl) bmBtnEl.addEventListener('click', toggleBookmarkForPreview);
      var delBtnEl = document.getElementById('btnPreviewDelete');
      if (delBtnEl) delBtnEl.addEventListener('click', deletePreviewReport);
      var refBtnEl = document.getElementById('btnPreviewRefresh');
      if (refBtnEl) refBtnEl.addEventListener('click', function () { runActionForPreview(true, false); });
      var mktBtnEl = document.getElementById('btnPreviewMarket');
      if (mktBtnEl) mktBtnEl.addEventListener('click', refreshMarketForPreview);
      var discBtnEl = document.getElementById('btnPreviewDiscord');
      if (discBtnEl) discBtnEl.addEventListener('click', function () { runActionForPreview(false, true); });
      document.addEventListener('keydown', trapModalFocus);

      syncHideSkipBtn();
      loadReports().catch(function () {
        setStatus('Gagal memuat daftar laporan.', true);
      });
    })();
  </script>
</body>
</html>`;
}
