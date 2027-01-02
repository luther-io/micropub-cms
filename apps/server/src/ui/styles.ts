/**
 * Shared CSS stylesheet for the Micropub CMS server-rendered shell.
 *
 * Combines macOS Liquid Glass surfaces (translucent frosted panels, specular
 * inner highlights, ambient canvas washes, capsule nav pills) with a crisp
 * developer-console typography & hairline hierarchy.
 *
 * Uses CSS `light-dark(<color>, <color>)` and `:root:has(> head > meta[name="color-scheme"])`
 * with light mode as default and `@media (prefers-reduced-transparency: reduce)` fallback.
 */
export const UI_STYLESHEET = `
:root {
  color-scheme: light;

  /* Canvas & ambient glass washes */
  --bg: light-dark(#f4f6fb, #090a0f);
  --wash-1: light-dark(rgba(99, 102, 241, 0.14), rgba(99, 102, 241, 0.18));
  --wash-2: light-dark(rgba(56, 189, 248, 0.13), rgba(56, 189, 248, 0.12));
  --wash-3: light-dark(rgba(168, 85, 247, 0.08), rgba(168, 85, 247, 0.1));

  /* Liquid Glass translucent surfaces */
  --glass-bg: light-dark(rgba(255, 255, 255, 0.72), rgba(22, 24, 31, 0.72));
  --glass-bg-elevated: light-dark(rgba(255, 255, 255, 0.88), rgba(32, 35, 45, 0.86));
  --glass-bg-subtle: light-dark(rgba(241, 244, 251, 0.65), rgba(255, 255, 255, 0.04));
  --glass-bg-muted: light-dark(rgba(241, 244, 251, 0.52), rgba(22, 24, 31, 0.48));
  --glass-header-bg: light-dark(rgba(248, 250, 255, 0.76), rgba(13, 15, 22, 0.76));
  --glass-track-bg: light-dark(rgba(15, 23, 42, 0.055), rgba(255, 255, 255, 0.06));
  --glass-pill-bg: light-dark(rgba(255, 255, 255, 0.94), rgba(255, 255, 255, 0.14));
  --glass-hover-bg: light-dark(rgba(255, 255, 255, 0.96), rgba(255, 255, 255, 0.12));
  --glass-input-bg: light-dark(rgba(255, 255, 255, 0.84), rgba(12, 14, 20, 0.78));

  --glass-border: light-dark(rgba(15, 23, 42, 0.09), rgba(255, 255, 255, 0.12));
  --glass-border-strong: light-dark(rgba(15, 23, 42, 0.16), rgba(255, 255, 255, 0.22));
  --glass-rim: light-dark(rgba(255, 255, 255, 0.92), rgba(255, 255, 255, 0.15));
  --glass-blur: blur(22px) saturate(185%);

  /* Solid / semantic ink & text */
  --text: light-dark(#09090b, #fafafa);
  --text-secondary: light-dark(#52525b, #a1a1aa);
  --text-muted: light-dark(#71717a, #8b8b96);

  --ink-btn: light-dark(#18181b, #fafafa);
  --ink-btn-hover: light-dark(#27272a, #e4e4e7);
  --ink-btn-text: light-dark(#ffffff, #09090b);
  --ink-rim: light-dark(rgba(255, 255, 255, 0.24), rgba(255, 255, 255, 0.65));

  --accent: light-dark(#4f46e5, #818cf8);
  --accent-hover: light-dark(#4338ca, #a5b4fc);
  --accent-soft: light-dark(rgba(79, 70, 229, 0.1), rgba(129, 140, 248, 0.18));
  --accent-border: light-dark(rgba(79, 70, 229, 0.24), rgba(129, 140, 248, 0.34));

  --success: light-dark(#15803d, #4ade80);
  --success-bg: light-dark(rgba(240, 253, 244, 0.85), rgba(34, 197, 94, 0.14));
  --success-border: light-dark(rgba(22, 163, 74, 0.24), rgba(74, 222, 128, 0.28));

  --warning: light-dark(#b45309, #fbbf24);
  --warning-bg: light-dark(rgba(255, 251, 235, 0.88), rgba(245, 158, 11, 0.14));
  --warning-border: light-dark(rgba(217, 119, 6, 0.26), rgba(251, 191, 36, 0.3));

  --danger: light-dark(#dc2626, #f87171);
  --danger-hover: light-dark(#b91c1c, #ef4444);
  --danger-bg: light-dark(rgba(254, 242, 242, 0.88), rgba(239, 68, 68, 0.14));
  --danger-border: light-dark(rgba(220, 38, 38, 0.25), rgba(248, 113, 113, 0.32));

  /* Shadow color tokens composed cleanly outside light-dark() */
  --shadow-color-sm: light-dark(rgba(15, 23, 42, 0.06), rgba(0, 0, 0, 0.38));
  --shadow-color-md: light-dark(rgba(15, 23, 42, 0.08), rgba(0, 0, 0, 0.48));
  --shadow-color-modal: light-dark(rgba(15, 23, 42, 0.18), rgba(0, 0, 0, 0.68));
  --backdrop-tint: light-dark(rgba(15, 23, 42, 0.28), rgba(0, 0, 0, 0.6));

  --shadow-sm: 0 1px 2px var(--shadow-color-sm), inset 0 1px 0 var(--glass-rim);
  --shadow-panel: 0 10px 30px -12px var(--shadow-color-md), 0 1px 3px var(--shadow-color-sm), inset 0 1px 0 var(--glass-rim);
  --shadow-pill: 0 2px 8px -2px var(--shadow-color-sm), inset 0 1px 0 var(--glass-rim);
  --shadow-modal: 0 24px 64px -12px var(--shadow-color-modal), inset 0 1px 0 var(--glass-rim);

  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 16px;
  --radius-pill: 999px;

  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) {
  color-scheme: dark;
}

:root:has(> head > meta[name="color-scheme"][content="light"]) {
  color-scheme: light;
}

@media (prefers-reduced-transparency: reduce) {
  :root {
    --glass-bg: light-dark(#ffffff, #14151b);
    --glass-bg-elevated: light-dark(#ffffff, #1b1d25);
    --glass-bg-subtle: light-dark(#f4f6fb, #181a22);
    --glass-bg-muted: light-dark(#f1f3f8, #121319);
    --glass-header-bg: light-dark(#ffffff, #121319);
    --glass-track-bg: light-dark(#eaedf4, #1e202a);
    --glass-pill-bg: light-dark(#ffffff, #282b37);
    --glass-input-bg: light-dark(#ffffff, #0e1015);
    --glass-blur: none;
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html {
  -webkit-text-size-adjust: 100%;
}

body {
  margin: 0;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  background-color: var(--bg);
  background-image:
    radial-gradient(64rem 38rem at 12% -6%, var(--wash-1), transparent 60%),
    radial-gradient(52rem 34rem at 92% 4%, var(--wash-2), transparent 58%),
    radial-gradient(48rem 36rem at 52% 100%, var(--wash-3), transparent 62%);
  background-attachment: fixed;
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 0.9375rem;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

a {
  color: var(--accent);
  text-decoration: none;
}

a:hover {
  color: var(--accent-hover);
  text-decoration: underline;
  text-underline-offset: 3px;
}

a:focus-visible,
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

time {
  font-variant-numeric: tabular-nums;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.skip-link:focus {
  position: fixed;
  top: 0.75rem;
  left: 0.75rem;
  z-index: 200;
  width: auto;
  height: auto;
  margin: 0;
  padding: 0.5rem 0.875rem;
  clip-path: none;
  border-radius: var(--radius-md);
  background: var(--ink-btn);
  color: var(--ink-btn-text);
  font-size: 0.8125rem;
  font-weight: 600;
  text-decoration: none;
}

/* Sticky Liquid Glass top bar */
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  width: 100%;
  background: var(--glass-header-bg);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border-bottom: 1px solid var(--glass-border);
  box-shadow: 0 4px 20px -8px var(--shadow-color-sm), inset 0 -1px 0 var(--glass-rim);
}

.topbar-inner {
  max-width: 66rem;
  margin: 0 auto;
  padding: 0.55rem clamp(1rem, 3vw, 2rem);
  min-height: 3.5rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem 1rem;
  flex-wrap: wrap;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 1.15rem;
  min-width: 0;
  flex-wrap: wrap;
}

.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  color: var(--text);
  font-weight: 600;
  font-size: 0.9375rem;
  letter-spacing: -0.015em;
  text-decoration: none;
}

.brand-link:hover {
  color: var(--text);
  text-decoration: none;
}

.brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.75rem;
  height: 1.75rem;
  flex-shrink: 0;
  filter: drop-shadow(0 1px 2px var(--shadow-color-md));
}

.brand-mark svg {
  width: 100%;
  height: 100%;
}

/* Liquid Glass segmented capsule nav */
.nav-tabs {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--glass-track-bg);
  border: 1px solid var(--glass-border);
  box-shadow: inset 0 1px 2px var(--shadow-color-sm);
}

.nav-tabs a {
  display: inline-flex;
  align-items: center;
  padding: 0.34rem 0.85rem;
  border-radius: var(--radius-pill);
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--text-secondary);
  text-decoration: none;
  transition: color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.nav-tabs a:hover {
  color: var(--text);
  text-decoration: none;
}

.nav-tabs a[aria-current="page"] {
  background: var(--glass-pill-bg);
  color: var(--text);
  font-weight: 600;
  box-shadow: var(--shadow-pill);
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.theme-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  min-height: 2.05rem;
  padding: 0.32rem 0.78rem;
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-pill);
  background: var(--glass-bg);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--shadow-sm);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.theme-toggle:hover {
  background: var(--glass-hover-bg);
  border-color: var(--glass-border-strong);
  color: var(--text);
}

.theme-toggle svg {
  width: 0.9rem;
  height: 0.9rem;
  flex-shrink: 0;
}

.theme-option-light {
  display: none;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) .theme-option-dark {
  display: none;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) .theme-option-light {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}

.theme-option-dark {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}

/* Main page containers */
main {
  width: 100%;
  flex: 1 0 auto;
  margin: 0 auto;
  padding: clamp(1.75rem, 4.5vw, 3.25rem) clamp(1rem, 3vw, 2rem) 3.5rem;
}

.site-footer {
  width: 100%;
  border-top: 1px solid var(--glass-border);
  background: var(--glass-bg-subtle);
}

.site-footer-inner {
  max-width: 66rem;
  margin: 0 auto;
  padding: 0.9rem clamp(1rem, 3vw, 2rem);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.deployment-time::before {
  content: " · ";
}

.main-centered {
  max-width: 44rem;
}

.main-wide {
  max-width: 66rem;
}

main:focus {
  outline: none;
}

.stack {
  display: flex;
  flex-direction: column;
  gap: 1.35rem;
}

.stack-sm {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
}

/* Typography & headers */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.page-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem 1.25rem;
  flex-wrap: wrap;
}

h1 {
  margin: 0;
  font-size: clamp(1.45rem, 2.4vw, 1.85rem);
  font-weight: 600;
  line-height: 1.2;
  letter-spacing: -0.025em;
  color: var(--text);
}

h2 {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--text);
}

h3 {
  margin: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--text);
}

p {
  margin: 0;
}

.subtitle {
  color: var(--text-secondary);
  font-size: 0.9375rem;
  line-height: 1.55;
  max-width: 40rem;
}

.muted {
  color: var(--text-muted);
  font-size: 0.8125rem;
}

.tag-row {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.tag {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.58rem;
  border-radius: var(--radius-pill);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-elevated);
  box-shadow: var(--shadow-sm);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 500;
  line-height: 1.4;
}

.tag-accent {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--accent);
}

.tag-success {
  border-color: var(--success-border);
  background: var(--success-bg);
  color: var(--success);
}

.tag-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}

/* Liquid Glass panels & cards */
.panel,
.card {
  background: var(--glass-bg);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-panel);
  overflow: hidden;
}

.card {
  padding: 1.25rem 1.35rem;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.8rem 1.25rem;
  background: var(--glass-bg-subtle);
  border-bottom: 1px solid var(--glass-border);
}

.panel-title-group {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.panel-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--danger);
}

.panel-icon svg {
  width: 1.05rem;
  height: 1.05rem;
}

.panel-body {
  padding: 1.25rem;
}

.panel-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.875rem 1.25rem;
  background: var(--glass-bg-subtle);
  border-top: 1px solid var(--glass-border);
}

.auth-panel {
  max-width: 28rem;
  width: 100%;
  margin: clamp(0.75rem, 3vw, 2rem) auto 0;
}

.consent-panel {
  max-width: 38rem;
  width: 100%;
  margin: 0 auto;
}

.auth-panel .panel-body,
.consent-panel .panel-body {
  padding: 1.45rem;
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.auth-copy {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.auth-copy p {
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.55;
}

.consent-host {
  font-size: 1.15rem;
  font-weight: 600;
  color: var(--text);
  letter-spacing: -0.015em;
}

/* Dashboard metrics grid */
/* Read-only data tables (instance user list) */
#settings-users-table {
  overflow-x: auto;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}

.data-table th,
.data-table td {
  text-align: left;
  padding: 0.625rem 0.875rem;
  border-bottom: 1px solid var(--glass-border);
}

.data-table th {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.data-table tr:last-child td {
  border-bottom: 0;
}

/* Structured endpoint & metadata rows */
.kv-list {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.kv-list-bordered {
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
}

.kv-row {
  display: grid;
  grid-template-columns: minmax(9.5rem, 11.5rem) minmax(0, 1fr);
  gap: 0.75rem 1.25rem;
  align-items: center;
  padding: 0.875rem 1.25rem;
  border-bottom: 1px solid var(--glass-border);
}

.kv-row:last-child {
  border-bottom: 0;
}

.kv-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--text-secondary);
}

.kv-value {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  min-width: 0;
  flex-wrap: wrap;
}

.method-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 3.1rem;
  padding: 0.14rem 0.42rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-elevated);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.method-badge-post {
  border-color: var(--accent-border);
  background: var(--accent-soft);
  color: var(--accent);
}

.code-uri {
  display: block;
  overflow-x: auto;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  color: var(--text);
}

.code-uri-wrap {
  display: inline-block;
  max-width: 100%;
  overflow-wrap: anywhere;
  word-break: break-word;
  white-space: normal;
  font-family: var(--font-mono);
  font-size: 0.8rem;
  color: var(--text);
}

.code-block-row {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  padding: 0.95rem 1.25rem 1.1rem;
  border-top: 1px solid var(--glass-border);
}

code {
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  padding: 0.14rem 0.4rem;
  border-radius: var(--radius-sm);
  background: var(--glass-bg-elevated);
  border: 1px solid var(--glass-border);
  color: var(--text);
}

pre {
  margin: 0;
  padding: 0.85rem 1rem;
  border-radius: var(--radius-md);
  background: var(--glass-input-bg);
  border: 1px solid var(--glass-border);
  font-family: var(--font-mono);
  font-size: 0.78rem;
  line-height: 1.55;
  overflow-x: auto;
}

/* Status notices */
.notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.78rem 1rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-elevated);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  box-shadow: var(--shadow-sm);
  font-size: 0.84375rem;
  color: var(--text);
}

.notice-success {
  border-color: var(--success-border);
  background: var(--success-bg);
}

.notice-warning {
  border-color: var(--warning-border);
  background: var(--warning-bg);
}

.notice-info {
  border-color: var(--accent-border);
  background: var(--accent-soft);
}

.notice-error,
.notice-danger {
  border-color: var(--danger-border);
  background: var(--danger-bg);
}

/* Actions, Liquid Glass buttons, and Copy controls */
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.55rem;
}

.inline-form {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.btn,
.copy-button,
button.danger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 2.35rem;
  padding: 0.45rem 0.95rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-elevated);
  box-shadow: var(--shadow-sm);
  color: var(--text);
  font: inherit;
  font-size: 0.84375rem;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.08s ease;
}

.btn:hover,
.copy-button:hover {
  background: var(--glass-hover-bg);
  border-color: var(--glass-border-strong);
  color: var(--text);
  text-decoration: none;
}

.btn:active,
.copy-button:active,
button.danger:active {
  transform: translateY(0.5px);
}

.btn svg {
  width: 0.95rem;
  height: 0.95rem;
  flex-shrink: 0;
}

.btn-full {
  width: 100%;
  min-height: 2.6rem;
}

.btn-sm {
  min-height: 2rem;
  padding: 0.3rem 0.72rem;
  font-size: 0.8125rem;
}

.btn-primary {
  background: var(--ink-btn);
  border-color: var(--ink-btn);
  box-shadow: 0 4px 12px -4px var(--shadow-color-md), inset 0 1px 0 var(--ink-rim);
  color: var(--ink-btn-text);
}

.btn-primary:hover {
  background: var(--ink-btn-hover);
  border-color: var(--ink-btn-hover);
  color: var(--ink-btn-text);
}

.btn-secondary {
  background: var(--glass-bg-elevated);
  border-color: var(--glass-border);
  color: var(--text);
}

.btn-danger,
button.danger {
  background: var(--danger);
  border-color: var(--danger);
  box-shadow: 0 2px 8px -2px var(--danger-border);
  color: #ffffff;
}

.btn-danger:hover,
button.danger:hover {
  background: var(--danger-hover);
  border-color: var(--danger-hover);
  color: #ffffff;
}

button.danger {
  min-height: 2rem;
  padding: 0.3rem 0.72rem;
  font-size: 0.8125rem;
}

.copy {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.copy-button {
  min-height: 44px;
  padding: 0.45rem 0.7rem;
}

.copy-button svg {
  width: 1.05rem;
  height: 1.05rem;
}

.copy-button[data-copied] {
  border-color: var(--success-border);
  background: var(--success-bg);
  color: var(--success);
}

.copy-button[data-failed] {
  border-color: var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger);
}

.tip {
  color: var(--text-muted);
  font-size: 0.8125rem;
  min-width: 3.5rem;
}

/* Sites & Tokens lists + drawers */
.site-list,
.token-list {
  display: flex;
  flex-direction: column;
}

.site-item,
.token-item {
  padding: 1.1rem 1.25rem;
  border-bottom: 1px solid var(--glass-border);
  display: flex;
  flex-direction: column;
  gap: 0.8rem;
}

.site-item:last-child,
.token-item:last-child {
  border-bottom: 0;
}

.token-item-revoked {
  background: var(--glass-bg-muted);
  opacity: 0.82;
}

.site-item-header,
.token-item-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.85rem 1rem;
  flex-wrap: wrap;
}

.site-item-main,
.token-item-main {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 0;
}

.site-title-row,
.token-title-row {
  display: flex;
  align-items: center;
  gap: 0.55rem;
  flex-wrap: wrap;
}

.site-meta-row,
.token-meta-row {
  display: flex;
  align-items: center;
  gap: 0.45rem 0.75rem;
  flex-wrap: wrap;
  font-size: 0.8125rem;
  color: var(--text-secondary);
}

.site-connections {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.connection-row {
  display: flex;
  align-items: center;
  gap: 0.45rem 0.75rem;
  flex-wrap: wrap;
  font-size: 0.8125rem;
  color: var(--text-secondary);
}

.connection-label {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  flex: 0 0 12rem;
}

.connection-label > span:first-child {
  font-weight: 600;
  color: var(--text);
}

.connection-hint {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.connection-row .code-uri {
  flex: 1 1 14rem;
  min-width: 0;
}

.code-uri-link {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  flex: 1 1 14rem;
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  padding: 0.14rem 0.4rem;
  border-radius: var(--radius-sm);
  background: var(--glass-bg-elevated);
  border: 1px solid var(--glass-border);
}

.code-uri-link svg {
  width: 0.85rem;
  height: 0.85rem;
  flex-shrink: 0;
}

details.edit-drawer {
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-subtle);
  padding: 0.65rem 0.9rem;
}

details.edit-drawer > summary {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  min-height: 2rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text);
  cursor: pointer;
  list-style: none;
}

details.edit-drawer > summary::-webkit-details-marker {
  display: none;
}

details.edit-drawer > summary::before {
  content: "▸";
  font-size: 0.75rem;
  color: var(--text-muted);
  transition: transform 0.14s ease;
}

details.edit-drawer[open] > summary::before {
  transform: rotate(90deg);
}

details.edit-drawer[open] > summary {
  margin-bottom: 0.9rem;
}

/* Segmented Liquid Glass filter bar */
.filter-bar {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  padding: 3px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--glass-border);
  background: var(--glass-track-bg);
}

.filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.8rem;
  border-radius: var(--radius-pill);
  font-size: 0.8rem;
  font-weight: 500;
  color: var(--text-secondary);
  text-decoration: none;
}

.filter-pill:hover {
  color: var(--text);
  text-decoration: none;
}

.filter-pill[aria-current] {
  background: var(--glass-pill-bg);
  color: var(--text);
  font-weight: 600;
  box-shadow: var(--shadow-pill);
}

.token-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding: 0.95rem 1.15rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-input-bg);
}

.token-row code {
  font-size: 0.875rem;
  word-break: break-all;
}

/* Forms */
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.95rem 1rem;
}

.form-span-full {
  grid-column: 1 / -1;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
}

.field label {
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--text);
}

.field input[type="text"],
.field input[type="password"],
.field input[type="url"],
.field input[type="search"],
.field select,
.field textarea {
  width: 100%;
  min-height: 2.45rem;
  padding: 0.45rem 0.75rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-input-bg);
  color: var(--text);
  font: inherit;
  font-size: max(1rem, 1em);
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.field input:focus,
.field select:focus,
.field textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.field-error {
  display: block;
  margin: 0.25rem 0 0;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--danger);
}

.field-error:empty {
  display: none;
}

.field-hint {
  margin: 0.3rem 0 0;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}

.access-picker,
.checkbox-list {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.access-picker legend,
.checkbox-list legend {
  margin-bottom: 0.45rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text);
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-height: 44px;
  padding: 0.38rem 0.65rem;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.checkbox-row:hover {
  background: var(--glass-bg-subtle);
}

.checkbox-row input[type="checkbox"] {
  width: 1.05em;
  height: 1.05em;
  accent-color: var(--ink-btn);
  flex-shrink: 0;
  cursor: pointer;
}

/* Access picker */
.access-levels {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  margin-bottom: 0.35rem;
}

.access-level {
  display: flex;
  align-items: flex-start;
  gap: 0.65rem;
  padding: 0.5rem 0.65rem;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.access-level[hidden] {
  display: none;
}

.access-level:hover {
  background: var(--glass-bg-subtle);
}

.access-level input[type="radio"] {
  width: 1.05em;
  height: 1.05em;
  margin-top: 0.2em;
  accent-color: var(--ink-btn);
  flex-shrink: 0;
  cursor: pointer;
}

.access-level-label {
  display: block;
  font-weight: 600;
  color: var(--text);
}

.access-level-hint {
  display: block;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--text-secondary);
}

.scope-details > summary {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  list-style: none;
  min-height: 2rem;
  padding: 0.25rem 0.65rem;
  border-radius: var(--radius-md);
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--text-secondary);
  cursor: pointer;
}

.scope-details > summary::-webkit-details-marker {
  display: none;
}

/* Disclosure marker: \`display: flex\` drops the native one. Reduced motion is handled globally. */
.scope-details > summary::before {
  content: "▸";
  font-size: 0.75rem;
  color: var(--text-muted);
  transition: transform 0.14s ease;
}

.scope-details[open] > summary::before {
  transform: rotate(90deg);
}

.scope-details > summary:hover {
  color: var(--text);
}

.scope-details > summary:focus-visible,
.access-level:has(input:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

/* Without JavaScript the radios cannot drive the checkboxes, so hide them and expand the list. */
html:not(.js) [data-js-only] {
  display: none;
}

@supports selector(::details-content) {
  html:not(.js) .scope-details::details-content {
    content-visibility: visible;
    display: block;
  }

  html:not(.js) .scope-details > summary {
    display: none;
  }
}

/* Native confirmation modal */
dialog {
  width: min(27rem, calc(100vw - 2rem));
  padding: 1.4rem;
  border: 1px solid var(--glass-border-strong);
  border-radius: var(--radius-lg);
  background: var(--glass-bg-elevated);
  backdrop-filter: var(--glass-blur);
  -webkit-backdrop-filter: var(--glass-blur);
  color: var(--text);
  box-shadow: var(--shadow-modal);
}

dialog::backdrop {
  background: var(--backdrop-tint);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

dialog h2 {
  margin-bottom: 0.45rem;
}

dialog p {
  color: var(--text-secondary);
  font-size: 0.875rem;
  line-height: 1.55;
}

dialog .actions {
  margin-top: 1.2rem;
  justify-content: flex-end;
}

.breadcrumb {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.breadcrumb li {
  max-width: 18rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.breadcrumb li + li::before {
  content: "/" / "";
  margin-inline: 0.4rem;
}

.backfill progress {
  width: 100%;
  accent-color: var(--accent);
}

.viewer-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  flex-wrap: wrap;
}

.viewer-title {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.viewer-url {
  font-family: var(--font-mono);
  font-size: 0.78rem;
  overflow-wrap: anywhere;
}

.tag-danger {
  border-color: var(--danger-border);
  background: var(--danger-bg);
  color: var(--danger);
}

.empty-state {
  padding: 2rem 1.25rem;
  color: var(--text-secondary);
  text-align: center;
}

.pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.source-block {
  margin: 0;
  padding: 1rem 1.25rem;
  max-height: 32rem;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 2;
}

.media-grid,
.photo-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
  gap: 1rem;
  padding: 1.25rem;
}

.photo-grid {
  grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
}

.media-card {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}

.media-thumb {
  display: block;
  aspect-ratio: 4 / 3;
  border-radius: var(--radius-md);
  border: 1px solid var(--glass-border);
  background: var(--glass-bg-muted);
  overflow: hidden;
}

.media-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.media-thumb > span {
  display: grid;
  place-items: center;
  height: 100%;
}

.media-card figcaption {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}

@media (max-width: 720px) {
  .form-grid {
    grid-template-columns: 1fr;
  }

  .kv-row {
    grid-template-columns: 1fr;
    gap: 0.35rem;
  }

  .panel-footer {
    flex-direction: column;
    align-items: stretch;
  }
}

/* Touch screens get 44px targets; pointer devices keep the denser sizing. */
@media (pointer: coarse) {
  .btn,
  .btn-sm,
  button.danger,
  .nav-tabs a,
  .filter-pill,
  .access-level,
  .scope-details > summary,
  .theme-toggle,
  details.edit-drawer > summary {
    min-height: 44px;
  }
}

@media (max-width: 560px) {
  .deployment-time {
    display: block;
  }

  .deployment-time::before {
    content: none;
  }

  /* Topbar: brand + sign out on the first row, full-width nav underneath. */
  .topbar-left {
    display: contents;
  }

  .brand-link {
    order: 1;
  }

  .topbar-actions {
    order: 2;
  }

  .nav-tabs {
    order: 3;
    flex-basis: 100%;
    display: flex;
  }

  .nav-tabs a {
    flex: 1 1 auto;
    padding-inline: 0.45rem;
    justify-content: center;
  }

  /* Row actions and filters become even, full-width button rows. */
  .page-header-row > .actions,
  .site-item-header > .actions,
  .token-item-header > .actions,
  dialog .actions {
    width: 100%;
  }

  .page-header-row > .actions > *,
  .site-item-header > .actions > *,
  .token-item-header > .actions > *,
  dialog .actions > * {
    flex: 1 1 auto;
  }

  .actions > form > button {
    width: 100%;
  }

  .filter-bar {
    display: flex;
    width: 100%;
    overflow-x: auto;
  }

  .filter-pill {
    flex: 1 0 auto;
    justify-content: center;
  }

  dialog .actions {
    flex-direction: column-reverse;
    align-items: stretch;
  }

  .panel-header,
  .panel-footer,
  .site-item,
  .token-item {
    padding-inline: 1rem;
  }

  .panel-body {
    padding: 1rem;
  }
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    transition-duration: 0.01ms !important;
    animation-duration: 0.01ms !important;
  }
}

.site-list,
.token-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.site-item-header { align-items: center; }
.site-item-main, .token-item-main, .token-item dialog { overflow-wrap: anywhere; }
.add-site:not(:target):not([open]) { display: none; }

.account-menu { position: relative; }
.account-menu-actions {
  position: absolute;
  z-index: 2;
  right: 0;
  display: grid;
  gap: 0.4rem;
  min-width: max-content;
  padding: 0.5rem;
  margin-top: 0.35rem;
  background: var(--glass-bg-elevated);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-panel);
}
.account-menu-actions .btn { width: 100%; justify-content: flex-start; }

.btn-quiet-danger { color: var(--danger); background: transparent; box-shadow: none; }
.btn-quiet-danger:hover { color: var(--danger-hover); border-color: var(--danger-border); }
.reserved-handle-row { flex-direction: row; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.reserved-handle-actions { margin: 0; padding: 0; border: 0; min-width: 0; }
.reserved-handle-row > code { overflow-wrap: anywhere; }

dialog { max-height: calc(100dvh - 2rem); overflow: auto; }
.preview-dialog { width: min(38rem, calc(100vw - 2rem)); overflow-wrap: anywhere; }
.preview-image { display: block; max-width: 100%; max-height: 55vh; object-fit: contain; margin: 0.75rem auto; }

@media (max-width: 560px) {
  .token-toolbar .filter-bar { width: fit-content; max-width: 100%; }
  .media-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem; padding: 0.75rem; }
}
`;
