export const UI_STYLESHEET = `
:root {
  color-scheme: light dark;

  --bg-light: #f2f2f7;
  --surface-light: #ffffff;
  --surface-subtle-light: #f5f6fa;
  --header-bg-light: rgb(255 255 255 / 0.82);
  --ink-light: #1d1d1f;
  --ink-muted-light: #5c6370;
  --border-light: rgb(15 23 42 / 0.09);
  --border-strong-light: rgb(15 23 42 / 0.22);
  --accent-light: #0071e3;
  --accent-hover-light: #005ec4;
  --accent-ink-light: #ffffff;
  --accent-soft-light: rgb(0 113 227 / 0.1);
  --focus-ring-light: rgb(0 113 227 / 0.28);
  --shadow-card-light: 0 1px 2px rgb(15 23 42 / 0.04), 0 8px 24px -6px rgb(15 23 42 / 0.08);
  --shadow-pill-light: 0 1px 3px rgb(15 23 42 / 0.12);

  --danger-light: #b91c1c;
  --danger-bg-light: #fef2f2;
  --danger-border-light: #fca5a5;
  --success-light: #166534;
  --success-bg-light: #f0fdf4;
  --success-border-light: #86efac;
  --info-light: #0055ad;
  --info-bg-light: #eff6ff;
  --info-border-light: #93c5fd;

  --bg-dark: #0d1016;
  --surface-dark: #171b23;
  --surface-subtle-dark: #202632;
  --header-bg-dark: rgb(23 27 35 / 0.84);
  --ink-dark: #f3f5f8;
  --ink-muted-dark: #9aa4b5;
  --border-dark: rgb(255 255 255 / 0.1);
  --border-strong-dark: rgb(255 255 255 / 0.24);
  --accent-dark: #409cff;
  --accent-btn-dark: #0a84ff;
  --accent-hover-dark: #3399ff;
  --accent-ink-dark: #ffffff;
  --accent-soft-dark: rgb(64 156 255 / 0.16);
  --focus-ring-dark: rgb(64 156 255 / 0.35);
  --shadow-card-dark: 0 1px 2px rgb(0 0 0 / 0.45), 0 12px 28px -8px rgb(0 0 0 / 0.58);
  --shadow-pill-dark: 0 1px 3px rgb(0 0 0 / 0.48);

  --danger-dark: #fca5a5;
  --danger-bg-dark: #3b1518;
  --danger-border-dark: #7f1d1d;
  --success-dark: #86efac;
  --success-bg-dark: #112e1d;
  --success-border-dark: #166534;
  --info-dark: #93c5fd;
  --info-bg-dark: #132642;
  --info-border-dark: #1d4ed8;

  --color-bg: var(--bg-light);
  --color-surface: var(--surface-light);
  --color-surface-subtle: var(--surface-subtle-light);
  --color-header-bg: var(--header-bg-light);
  --color-ink: var(--ink-light);
  --color-ink-muted: var(--ink-muted-light);
  --color-border: var(--border-light);
  --color-border-strong: var(--border-strong-light);
  --color-accent: var(--accent-light);
  --color-accent-btn: var(--accent-light);
  --color-accent-hover: var(--accent-hover-light);
  --color-accent-ink: var(--accent-ink-light);
  --color-accent-soft: var(--accent-soft-light);
  --color-focus: var(--accent-light);
  --color-focus-ring: var(--focus-ring-light);
  --shadow-card: var(--shadow-card-light);
  --shadow-pill: var(--shadow-pill-light);
  --color-danger: var(--danger-light);
  --color-danger-bg: var(--danger-bg-light);
  --color-danger-border: var(--danger-border-light);
  --color-success: var(--success-light);
  --color-success-bg: var(--success-bg-light);
  --color-success-border: var(--success-border-light);
  --color-info: var(--info-light);
  --color-info-bg: var(--info-bg-light);
  --color-info-border: var(--info-border-light);

  --radius-sm: 6px;
  --radius-md: 12px;
  --radius-lg: 16px;
  --radius-pill: 999px;
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  accent-color: var(--color-accent);
}

:root:has(> head > meta[name="color-scheme"][content="light"]) {
  color-scheme: light;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) {
  color-scheme: dark;
  --color-bg: var(--bg-dark);
  --color-surface: var(--surface-dark);
  --color-surface-subtle: var(--surface-subtle-dark);
  --color-header-bg: var(--header-bg-dark);
  --color-ink: var(--ink-dark);
  --color-ink-muted: var(--ink-muted-dark);
  --color-border: var(--border-dark);
  --color-border-strong: var(--border-strong-dark);
  --color-accent: var(--accent-dark);
  --color-accent-btn: var(--accent-btn-dark);
  --color-accent-hover: var(--accent-hover-dark);
  --color-accent-ink: var(--accent-ink-dark);
  --color-accent-soft: var(--accent-soft-dark);
  --color-focus: var(--accent-dark);
  --color-focus-ring: var(--focus-ring-dark);
  --shadow-card: var(--shadow-card-dark);
  --shadow-pill: var(--shadow-pill-dark);
  --color-danger: var(--danger-dark);
  --color-danger-bg: var(--danger-bg-dark);
  --color-danger-border: var(--danger-border-dark);
  --color-success: var(--success-dark);
  --color-success-bg: var(--success-bg-dark);
  --color-success-border: var(--success-border-dark);
  --color-info: var(--info-dark);
  --color-info-bg: var(--info-bg-dark);
  --color-info-border: var(--info-border-dark);
}

@supports (color: light-dark(white, black)) {
  :root {
    --color-bg: light-dark(var(--bg-light), var(--bg-dark));
    --color-surface: light-dark(var(--surface-light), var(--surface-dark));
    --color-surface-subtle: light-dark(var(--surface-subtle-light), var(--surface-subtle-dark));
    --color-header-bg: light-dark(var(--header-bg-light), var(--header-bg-dark));
    --color-ink: light-dark(var(--ink-light), var(--ink-dark));
    --color-ink-muted: light-dark(var(--ink-muted-light), var(--ink-muted-dark));
    --color-border: light-dark(var(--border-light), var(--border-dark));
    --color-border-strong: light-dark(var(--border-strong-light), var(--border-strong-dark));
    --color-accent: light-dark(var(--accent-light), var(--accent-dark));
    --color-accent-btn: light-dark(var(--accent-light), var(--accent-btn-dark));
    --color-accent-hover: light-dark(var(--accent-hover-light), var(--accent-hover-dark));
    --color-accent-ink: light-dark(var(--accent-ink-light), var(--accent-ink-dark));
    --color-accent-soft: light-dark(var(--accent-soft-light), var(--accent-soft-dark));
    --color-focus: light-dark(var(--accent-light), var(--accent-dark));
    --color-focus-ring: light-dark(var(--focus-ring-light), var(--focus-ring-dark));
    --color-danger: light-dark(var(--danger-light), var(--danger-dark));
    --color-danger-bg: light-dark(var(--danger-bg-light), var(--danger-bg-dark));
    --color-danger-border: light-dark(var(--danger-border-light), var(--danger-border-dark));
    --color-success: light-dark(var(--success-light), var(--success-dark));
    --color-success-bg: light-dark(var(--success-bg-light), var(--success-bg-dark));
    --color-success-border: light-dark(var(--success-border-light), var(--success-border-dark));
    --color-info: light-dark(var(--info-light), var(--info-dark));
    --color-info-bg: light-dark(var(--info-bg-light), var(--info-bg-dark));
    --color-info-border: light-dark(var(--info-border-light), var(--info-border-dark));
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-block-size: 100dvh;
  background-color: var(--color-bg);
  color: var(--color-ink);
  font-family: var(--font-sans);
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}

.visually-hidden:where(:not(:focus-within, :active)) {
  position: absolute !important;
  clip-path: inset(50%) !important;
  overflow: hidden !important;
  width: 1px !important;
  height: 1px !important;
  margin: -1px !important;
  padding: 0 !important;
  border: 0 !important;
  white-space: nowrap !important;
}

.skip-link:focus,
.skip-link:focus-visible {
  position: fixed;
  inset-block-start: 0.75rem;
  inset-inline-start: 0.75rem;
  z-index: 100;
  padding: 0.625rem 1rem;
  border-radius: var(--radius-md);
  background: var(--color-accent-btn);
  color: var(--color-accent-ink);
  font-weight: 600;
  text-decoration: none;
  box-shadow: var(--shadow-card);
}

.topbar {
  position: sticky;
  inset-block-start: 0;
  z-index: 40;
  inline-size: 100%;
  background: var(--color-header-bg);
  backdrop-filter: blur(20px) saturate(180%);
  -webkit-backdrop-filter: blur(20px) saturate(180%);
  border-block-end: 1px solid var(--color-border);
}

.topbar-inner {
  max-inline-size: 62rem;
  margin-inline: auto;
  padding: 0.625rem 1.25rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.25rem;
}

.brand-link {
  display: inline-flex;
  align-items: center;
  gap: 0.625rem;
  min-block-size: 40px;
  color: var(--color-ink);
  text-decoration: none;
  font-weight: 650;
  font-size: 1rem;
  letter-spacing: -0.015em;
}

.brand-link:hover {
  color: var(--color-ink);
}

.brand-badge {
  display: inline-grid;
  place-items: center;
  inline-size: 30px;
  block-size: 30px;
  border-radius: 8px;
  background: linear-gradient(180deg, #1b86ff 0%, #0066cc 100%);
  color: #ffffff;
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.16), inset 0 1px 0 rgb(255 255 255 / 0.28);
  flex: none;
}

.brand-badge svg {
  inline-size: 17px;
  block-size: 17px;
}

.nav-segmented {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 11px;
  background-color: var(--color-surface-subtle);
  border: 1px solid var(--color-border);
}

.nav-segmented a {
  display: inline-flex;
  align-items: center;
  min-block-size: 36px;
  padding-inline: 0.875rem;
  border-radius: 8px;
  color: var(--color-ink-muted);
  text-decoration: none;
  font-size: 0.9375rem;
  font-weight: 550;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.nav-segmented a:hover {
  color: var(--color-ink);
}

.nav-segmented a[aria-current="page"] {
  background-color: var(--color-surface);
  color: var(--color-ink);
  font-weight: 650;
  box-shadow: var(--shadow-pill);
}

@media (pointer: coarse) {
  .nav-segmented a,
  .theme-toggle {
    min-block-size: 44px;
  }
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-inline-start: auto;
}

.topbar-actions form {
  margin: 0;
}

.topbar-actions button {
  margin-block: 0;
}

.theme-toggle {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  min-block-size: 36px;
  padding: 0.375rem 0.75rem;
  margin-block: 0;
  border-radius: var(--radius-pill);
  border: 1px solid var(--color-border);
  background-color: var(--color-surface-subtle);
  color: var(--color-ink);
  font-size: 0.875rem;
  font-weight: 550;
}

.theme-toggle:hover {
  background-color: var(--color-surface);
}

.theme-option {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}

.theme-option svg {
  inline-size: 15px;
  block-size: 15px;
  flex: none;
}

.theme-option-light {
  display: none;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) .theme-option-dark {
  display: none;
}

:root:has(> head > meta[name="color-scheme"][content="dark"]) .theme-option-light {
  display: inline-flex;
}

.main-centered {
  max-inline-size: 38rem;
  margin-inline: auto;
  padding: clamp(2rem, 6vh, 4rem) 1.25rem 3.5rem;
}

.main-wide {
  max-inline-size: 62rem;
  margin-inline: auto;
  padding: 2rem 1.25rem 4rem;
}

/* Transitional styling for legacy <nav> inside unmigrated /admin views (#17-#19). */
.main-wide > nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.875rem;
  padding: 0.625rem 0.875rem;
  margin-block-end: 1.5rem;
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-card);
}

.main-wide > nav a {
  display: inline-flex;
  align-items: center;
  min-block-size: 36px;
  padding-inline: 0.5rem;
  color: var(--color-ink);
  text-decoration: none;
  font-weight: 550;
  border-radius: var(--radius-sm);
}

.main-wide > nav a:hover {
  background-color: var(--color-surface-subtle);
}

.main-wide > nav form {
  margin: 0 0 0 auto;
}

.main-wide > nav button {
  margin: 0;
  min-block-size: 36px;
  padding: 0.375rem 0.875rem;
}

main:focus {
  outline: none;
}

h1, h2, h3 {
  text-wrap: balance;
  line-height: 1.22;
  letter-spacing: -0.02em;
  margin-block: 0 0.625rem;
  font-weight: 680;
}

h1 {
  font-size: clamp(1.5rem, 2.5vw, 1.875rem);
}

h2 {
  font-size: 1.1875rem;
}

h3 {
  font-size: 1.0625rem;
}

p {
  margin-block: 0 0.875rem;
}

a {
  color: var(--color-accent);
  text-underline-offset: 0.2em;
}

a:hover {
  color: var(--color-accent-hover);
}

a, button, label, summary {
  touch-action: manipulation;
}

:where(a:any-link, button, input, select, textarea, summary):focus-visible {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
  box-shadow: 0 0 0 4px var(--color-focus-ring);
}

code, pre {
  font-family: var(--font-mono);
  font-size: 0.875em;
  background-color: var(--color-surface-subtle);
  color: var(--color-ink);
  padding: 0.15rem 0.425rem;
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
}

pre {
  padding: 0.875rem 1rem;
  overflow-x: auto;
}

time, .tabular-nums {
  font-variant-numeric: tabular-nums;
}

.muted {
  color: var(--color-ink-muted);
  font-size: 0.9375rem;
}

.hero-header {
  text-align: center;
  margin-block-end: 1.75rem;
}

.hero-header p {
  max-inline-size: 32rem;
  margin-inline: auto;
  margin-block-end: 0;
}

.hero-mark {
  display: inline-grid;
  place-items: center;
  inline-size: 56px;
  block-size: 56px;
  margin-block-end: 1rem;
  border-radius: 15px;
  background: linear-gradient(180deg, #1b86ff 0%, #0066cc 100%);
  color: #ffffff;
  box-shadow: 0 8px 20px -4px rgb(0 113 227 / 0.4), inset 0 1px 0 rgb(255 255 255 / 0.35);
}

.hero-mark svg {
  inline-size: 28px;
  block-size: 28px;
}

.hero-mark-danger {
  background: linear-gradient(180deg, #ef4444 0%, #b91c1c 100%);
  box-shadow: 0 8px 20px -4px rgb(185 28 28 / 0.35), inset 0 1px 0 rgb(255 255 255 / 0.3);
}

.card {
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: 1.5rem;
  margin-block: 1rem;
  box-shadow: var(--shadow-card);
}

.auth-card {
  max-inline-size: 27rem;
  margin-inline: auto;
  text-align: center;
  padding: 2rem 1.75rem;
}

.inset-list {
  background-color: var(--color-surface-subtle);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
  margin-block: 1rem 1.25rem;
}

.inset-row {
  padding: 0.875rem 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.inset-row + .inset-row {
  border-block-start: 1px solid var(--color-border);
}

.inset-label {
  font-size: 0.8125rem;
  font-weight: 600;
  color: var(--color-ink-muted);
}

.inset-row code {
  align-self: flex-start;
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  padding: 0.25rem 0.5rem;
}

.banner {
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  padding: 0.875rem 1rem;
  margin-block: 0 1.25rem;
  font-weight: 550;
  box-shadow: var(--shadow-card);
}

.banner-success {
  background-color: var(--color-success-bg);
  border-color: var(--color-success-border);
  color: var(--color-success);
}

.banner-error {
  background-color: var(--color-danger-bg);
  border-color: var(--color-danger-border);
  color: var(--color-danger);
}

.banner-info {
  background-color: var(--color-info-bg);
  border-color: var(--color-info-border);
  color: var(--color-info);
}

label {
  display: block;
  margin-block-start: 0.875rem;
  margin-block-end: 0.25rem;
  font-weight: 600;
  font-size: 0.9375rem;
}

input, select, textarea, button {
  font: inherit;
}

input:not([type="checkbox"]), select, textarea {
  display: block;
  inline-size: 100%;
  max-inline-size: 28rem;
  min-block-size: 44px;
  font-size: max(1rem, 1em);
  padding: 0.5rem 0.75rem;
  background-color: var(--color-surface);
  color: var(--color-ink);
  border: 1px solid var(--color-border-strong);
  border-radius: 10px;
}

select option {
  background-color: var(--color-surface);
  color: var(--color-ink);
}

input:user-invalid, select:user-invalid, textarea:user-invalid {
  border-color: var(--color-danger);
}

button, .btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-block-size: 44px;
  padding: 0.5rem 1.125rem;
  margin-block-start: 1rem;
  border-radius: 10px;
  border: 1px solid var(--color-border-strong);
  background-color: var(--color-surface);
  color: var(--color-ink);
  font-weight: 600;
  font-size: 0.9375rem;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
}

button svg, .btn svg {
  inline-size: 18px;
  block-size: 18px;
  flex: none;
}

button:hover, .btn:hover {
  background-color: var(--color-surface-subtle);
}

button:active, .btn:active {
  transform: scale(0.99);
}

.btn-primary {
  background-color: var(--color-accent-btn);
  border-color: var(--color-accent-btn);
  color: var(--color-accent-ink);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.18);
}

.btn-primary:hover {
  background-color: var(--color-accent-hover);
  border-color: var(--color-accent-hover);
  color: var(--color-accent-ink);
}

.btn-secondary {
  background-color: var(--color-surface);
  border-color: var(--color-border-strong);
  color: var(--color-ink);
}

.btn-full {
  inline-size: 100%;
}

button.danger, .btn-danger {
  color: var(--color-danger);
  border-color: var(--color-danger-border);
  background-color: var(--color-danger-bg);
}

.actions-row, .token-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.625rem;
  align-items: center;
  margin-block-start: 1rem;
}

.actions-row-center {
  justify-content: center;
}

.actions-row > *, .token-actions > *, .token-actions form {
  margin-block: 0;
}

.token-actions button {
  margin-block-start: 0;
}

fieldset.scope-group {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 0.5rem 0.75rem 0.75rem;
  margin-block: 1rem 0;
  max-inline-size: 28rem;
  background-color: var(--color-surface-subtle);
}

fieldset.scope-group legend {
  font-weight: 600;
  padding-inline: 0.375rem;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-block-size: 44px;
  padding: 0.25rem 0.5rem;
  margin-block: 0;
  font-weight: 400;
  cursor: pointer;
  border-radius: 8px;
}

.checkbox-row:hover {
  background-color: var(--color-surface);
}

.checkbox-row input[type="checkbox"] {
  accent-color: var(--color-accent);
  inline-size: 1.25em;
  aspect-ratio: 1;
  margin: 0;
  flex: none;
  cursor: pointer;
}

.field-error {
  display: block;
  color: var(--color-danger);
  font-size: 0.9375rem;
  margin: 0.375rem 0 0;
  min-block-size: 1.2em;
}

dialog:modal {
  overscroll-behavior: contain;
  background-color: var(--color-surface);
  color: var(--color-ink);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: 1.5rem;
  max-inline-size: min(28rem, calc(100vw - 2rem));
  box-shadow: var(--shadow-card);
}

dialog::backdrop {
  overflow: hidden;
  overscroll-behavior: contain;
  background: rgb(15 20 28 / 0.48);
  backdrop-filter: blur(4px);
}

dialog h1 {
  font-size: 1.25rem;
  margin-block-start: 0;
}

.token-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-block: 0.75rem;
}

.token-row code {
  padding: 0.375rem 0.55rem;
}

.copy {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}

.copy-button {
  margin-block-start: 0;
}

.copy .tip {
  opacity: 0;
  font-size: 0.9375rem;
  color: var(--color-ink);
  transition: opacity 0.15s ease;
}

.copy-button[data-copied] + .tip,
.copy-button[data-failed] + .tip {
  opacity: 1;
}

.copy-button[data-copied] + .tip {
  color: var(--color-success);
}

.copy-button[data-failed] + .tip {
  color: var(--color-danger);
}

@media (prefers-reduced-motion: reduce) {
  button, .btn, .nav-segmented a {
    transition: none;
  }
  button:active, .btn:active {
    transform: none;
  }
  .copy .tip {
    transition: opacity 0.15s linear;
  }
}
`;
