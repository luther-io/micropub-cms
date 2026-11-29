/**
 * Shared CSS stylesheet for the Micropub CMS server-rendered shell.
 *
 * Uses CSS `light-dark(...)` and `:root:has(> head > meta[name="color-scheme"])`
 * with light mode as the default and a modern developer console aesthetic.
 */
export const UI_STYLESHEET = `
:root {
  color-scheme: light;
  --bg: light-dark(#fafafa, #09090b);
  --surface: light-dark(#ffffff, #111114);
  --surface-subtle: light-dark(#f4f4f5, #18181b);
  --surface-hover: light-dark(#f4f4f5, #27272a);
  --topbar-bg: light-dark(rgba(255, 255, 255, 0.88), rgba(9, 9, 11, 0.86));

  --text: light-dark(#09090b, #fafafa);
  --text-secondary: light-dark(#52525b, #a1a1aa);
  --text-muted: light-dark(#71717a, #71717a);

  --border: light-dark(#e4e4e7, #27272a);
  --border-strong: light-dark(#d4d4d8, #3f3f46);

  --ink-btn: light-dark(#18181b, #fafafa);
  --ink-btn-hover: light-dark(#27272a, #e4e4e7);
  --ink-btn-text: light-dark(#ffffff, #09090b);

  --accent: light-dark(#4f46e5, #818cf8);
  --accent-hover: light-dark(#4338ca, #a5b4fc);
  --accent-soft: light-dark(rgba(79, 70, 229, 0.08), rgba(129, 140, 248, 0.14));

  --success: light-dark(#15803d, #4ade80);
  --success-bg: light-dark(#f0fdf4, rgba(34, 197, 94, 0.1));
  --success-border: light-dark(#bbf7d0, rgba(34, 197, 94, 0.25));

  --warning: light-dark(#b45309, #fbbf24);
  --warning-bg: light-dark(#fffbeb, rgba(245, 158, 11, 0.1));
  --warning-border: light-dark(#fde68a, rgba(245, 158, 11, 0.25));

  --danger: light-dark(#dc2626, #f87171);
  --danger-hover: light-dark(#b91c1c, #ef4444);
  --danger-bg: light-dark(#fef2f2, rgba(239, 68, 68, 0.1));
  --danger-border: light-dark(#fecaca, rgba(239, 68, 68, 0.25));

  --shadow-sm: light-dark(
    0 1px 2px rgba(9, 9, 11, 0.04),
    0 1px 2px rgba(0, 0, 0, 0.35)
  );
  --shadow-modal: light-dark(
    0 20px 50px rgba(9, 9, 11, 0.12),
    0 24px 64px rgba(0, 0, 0, 0.65)
  );

  --radius-sm: 5px;
  --radius-md: 7px;
  --radius-lg: 10px;

  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", Roboto, "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, "SF Mono", "SFMono-Regular", Menlo, Monaco, Consolas, monospace;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) {
  color-scheme: dark;
}

:root:has(> head > meta[name="color-scheme"][content="light"]) {
  color-scheme: light;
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
  background: var(--bg);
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

/* Sticky top navigation bar */
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  width: 100%;
  background: var(--topbar-bg);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
}

.topbar-inner {
  max-width: 66rem;
  margin: 0 auto;
  padding: 0 clamp(1rem, 3vw, 2rem);
  min-height: 3.375rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 1.5rem;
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
  width: 1.625rem;
  height: 1.625rem;
  border-radius: var(--radius-sm);
  background: var(--ink-btn);
  color: var(--ink-btn-text);
  flex-shrink: 0;
}

.brand-mark svg {
  width: 0.95rem;
  height: 0.95rem;
}

.nav-tabs {
  display: flex;
  align-items: stretch;
  gap: 0.25rem;
  align-self: stretch;
}

.nav-tabs a {
  display: inline-flex;
  align-items: center;
  padding: 0.45rem 0.65rem;
  min-height: 3.375rem;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  font-size: 0.84375rem;
  font-weight: 500;
  color: var(--text-secondary);
  text-decoration: none;
  transition: color 0.12s ease, border-color 0.12s ease;
}

.nav-tabs a:hover {
  color: var(--text);
  text-decoration: none;
}

.nav-tabs a[aria-current="page"] {
  color: var(--text);
  font-weight: 600;
  border-bottom-color: var(--text);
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
  min-height: 2rem;
  padding: 0.3rem 0.625rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.theme-toggle:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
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
  margin: 0 auto;
  padding: clamp(2rem, 5vw, 3.75rem) clamp(1rem, 3vw, 2rem) 4rem;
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
  gap: 1.5rem;
}

/* Typography & headers */
.page-header {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.page-header-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

h1 {
  margin: 0;
  font-size: clamp(1.5rem, 2.5vw, 1.875rem);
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

p {
  margin: 0;
}

.subtitle {
  color: var(--text-secondary);
  font-size: 0.9375rem;
  line-height: 1.6;
  max-width: 38rem;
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
  gap: 0.3rem;
  padding: 0.15rem 0.5rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  font-weight: 500;
  line-height: 1.4;
}

.tag-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--success);
}

/* Structured developer panels */
.panel,
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-sm);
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
  padding: 0.75rem 1.25rem;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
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
  background: var(--surface-subtle);
  border-top: 1px solid var(--border);
}

.auth-panel {
  max-width: 26rem;
  width: 100%;
  margin: clamp(1rem, 4vw, 2.5rem) auto 0;
}

.auth-panel .panel-body {
  padding: 1.5rem;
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

/* Structured endpoint / metadata list rows */
.kv-list {
  display: flex;
  flex-direction: column;
  margin: 0;
}

.kv-row {
  display: grid;
  grid-template-columns: minmax(9.5rem, 11rem) minmax(0, 1fr);
  gap: 0.75rem 1.25rem;
  align-items: center;
  padding: 0.875rem 1.25rem;
  border-bottom: 1px solid var(--border);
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
}

.method-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 3rem;
  padding: 0.125rem 0.375rem;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.03em;
}

.method-badge-post {
  border-color: var(--accent-soft);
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

code {
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  padding: 0.125rem 0.375rem;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  color: var(--text);
}

pre {
  margin: 0;
  padding: 0.875rem 1rem;
  border-radius: var(--radius-md);
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  font-family: var(--font-mono);
  font-size: 0.8125rem;
  overflow-x: auto;
}

/* Status notices */
.notice {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--surface);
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
  border-color: var(--border-strong);
  background: var(--surface-subtle);
}

.notice-error,
.notice-danger {
  border-color: var(--danger-border);
  background: var(--danger-bg);
}

/* Actions & buttons */
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.45rem;
  min-height: 2.25rem;
  padding: 0.45rem 0.9rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 0.84375rem;
  font-weight: 500;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.btn:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
  color: var(--text);
  text-decoration: none;
}

.btn:active {
  transform: translateY(0.5px);
}

.btn svg {
  width: 0.95rem;
  height: 0.95rem;
  flex-shrink: 0;
}

.btn-full {
  width: 100%;
  min-height: 2.5rem;
}

.btn-sm {
  min-height: 2rem;
  padding: 0.3rem 0.65rem;
  font-size: 0.8125rem;
}

.btn-primary {
  background: var(--ink-btn);
  border-color: var(--ink-btn);
  color: var(--ink-btn-text);
}

.btn-primary:hover {
  background: var(--ink-btn-hover);
  border-color: var(--ink-btn-hover);
  color: var(--ink-btn-text);
}

.btn-secondary {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}

.btn-danger {
  background: var(--danger);
  border-color: var(--danger);
  color: #ffffff;
}

.btn-danger:hover {
  background: var(--danger-hover);
  border-color: var(--danger-hover);
  color: #ffffff;
}

/* Forms */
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
.field input[type="url"],
.field input[type="search"],
.field select,
.field textarea {
  width: 100%;
  min-height: 2.375rem;
  padding: 0.45rem 0.7rem;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: max(1rem, 1em);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.field input:focus,
.field select:focus,
.field textarea:focus {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.field-error {
  display: block;
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 500;
  color: var(--danger);
}

.checkbox-list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin: 0;
  padding: 0;
  border: 0;
}

.checkbox-list legend {
  margin-bottom: 0.375rem;
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--text);
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  min-height: 44px;
  padding: 0.35rem 0.625rem;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.checkbox-row:hover {
  background: var(--surface-subtle);
}

.checkbox-row input[type="checkbox"] {
  width: 1.05em;
  height: 1.05em;
  accent-color: var(--ink-btn);
  cursor: pointer;
}

.tip {
  color: var(--text-muted);
  font-size: 0.8125rem;
}

/* Native confirmation modal */
dialog {
  width: min(26rem, calc(100vw - 2rem));
  padding: 1.35rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  color: var(--text);
  box-shadow: var(--shadow-modal);
}

dialog::backdrop {
  background: rgba(9, 9, 11, 0.52);
  backdrop-filter: blur(4px);
}

dialog h2 {
  margin-bottom: 0.4rem;
}

dialog p {
  color: var(--text-secondary);
  font-size: 0.875rem;
}

dialog .actions {
  margin-top: 1.15rem;
  justify-content: flex-end;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.875rem;
}

th,
td {
  padding: 0.65rem 0.85rem;
  text-align: left;
  border-bottom: 1px solid var(--border);
}

th {
  color: var(--text-secondary);
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

@media (max-width: 640px) {
  .kv-row {
    grid-template-columns: 1fr;
    gap: 0.35rem;
  }

  .panel-footer {
    flex-direction: column;
    align-items: stretch;
  }

  .nav-tabs a {
    min-height: 2.75rem;
    padding: 0.4rem 0.5rem;
  }
}
`;
