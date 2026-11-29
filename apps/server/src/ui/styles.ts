export const UI_STYLESHEET = `
:root {
  color-scheme: light dark;

  --paper-bg-light: #f6f7f8;
  --paper-surface-light: #ffffff;
  --paper-muted-light: #eef1f5;
  --ink-light: #111822;
  --ink-muted-light: #4b5563;
  --border-light: #d6dde6;
  --border-strong-light: #6b7280;
  --cobalt-light: #1d4ed8;
  --cobalt-hover-light: #1e40af;
  --cobalt-ink-light: #ffffff;
  --danger-light: #b91c1c;
  --danger-bg-light: #fef2f2;
  --danger-border-light: #fca5a5;
  --success-light: #166534;
  --success-bg-light: #f0fdf4;
  --success-border-light: #86efac;
  --info-light: #1e40af;
  --info-bg-light: #eff6ff;
  --info-border-light: #93c5fd;

  --paper-bg-dark: #0f1419;
  --paper-surface-dark: #161d26;
  --paper-muted-dark: #1e2733;
  --ink-dark: #e7edf5;
  --ink-muted-dark: #9fb0c3;
  --border-dark: #2a3646;
  --border-strong-dark: #5b6b80;
  --cobalt-dark: #60a5fa;
  --cobalt-hover-dark: #93c5fd;
  --cobalt-ink-dark: #0b1220;
  --danger-dark: #fca5a5;
  --danger-bg-dark: #3b1518;
  --danger-border-dark: #7f1d1d;
  --success-dark: #86efac;
  --success-bg-dark: #112e1d;
  --success-border-dark: #166534;
  --info-dark: #93c5fd;
  --info-bg-dark: #132642;
  --info-border-dark: #1d4ed8;

  --color-bg: var(--paper-bg-light);
  --color-surface: var(--paper-surface-light);
  --color-surface-muted: var(--paper-muted-light);
  --color-ink: var(--ink-light);
  --color-ink-muted: var(--ink-muted-light);
  --color-border: var(--border-light);
  --color-border-strong: var(--border-strong-light);
  --color-accent: var(--cobalt-light);
  --color-accent-hover: var(--cobalt-hover-light);
  --color-accent-ink: var(--cobalt-ink-light);
  --color-focus: var(--cobalt-light);
  --color-danger: var(--danger-light);
  --color-danger-bg: var(--danger-bg-light);
  --color-danger-border: var(--danger-border-light);
  --color-success: var(--success-light);
  --color-success-bg: var(--success-bg-light);
  --color-success-border: var(--success-border-light);
  --color-info: var(--info-light);
  --color-info-bg: var(--info-bg-light);
  --color-info-border: var(--info-border-light);

  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 10px;
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  accent-color: var(--color-accent);
}

@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: var(--paper-bg-dark);
    --color-surface: var(--paper-surface-dark);
    --color-surface-muted: var(--paper-muted-dark);
    --color-ink: var(--ink-dark);
    --color-ink-muted: var(--ink-muted-dark);
    --color-border: var(--border-dark);
    --color-border-strong: var(--border-strong-dark);
    --color-accent: var(--cobalt-dark);
    --color-accent-hover: var(--cobalt-hover-dark);
    --color-accent-ink: var(--cobalt-ink-dark);
    --color-focus: var(--cobalt-dark);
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
}

@supports (color: light-dark(white, black)) {
  :root {
    --color-bg: light-dark(var(--paper-bg-light), var(--paper-bg-dark));
    --color-surface: light-dark(var(--paper-surface-light), var(--paper-surface-dark));
    --color-surface-muted: light-dark(var(--paper-muted-light), var(--paper-muted-dark));
    --color-ink: light-dark(var(--ink-light), var(--ink-dark));
    --color-ink-muted: light-dark(var(--ink-muted-light), var(--ink-muted-dark));
    --color-border: light-dark(var(--border-light), var(--border-dark));
    --color-border-strong: light-dark(var(--border-strong-light), var(--border-strong-dark));
    --color-accent: light-dark(var(--cobalt-light), var(--cobalt-dark));
    --color-accent-hover: light-dark(var(--cobalt-hover-light), var(--cobalt-hover-dark));
    --color-accent-ink: light-dark(var(--cobalt-ink-light), var(--cobalt-ink-dark));
    --color-focus: light-dark(var(--cobalt-light), var(--cobalt-dark));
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
  background-color: var(--color-bg);
  color: var(--color-ink);
  font-family: var(--font-sans);
  line-height: 1.55;
}

.shell {
  max-inline-size: 48rem;
  margin-inline: auto;
  padding-inline: 1rem;
  padding-block: 1.25rem 3rem;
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
  padding: 0.625rem 0.875rem;
  border-radius: var(--radius-sm);
  background: var(--color-accent);
  color: var(--color-accent-ink);
  font-weight: 600;
  text-decoration: none;
}

.site-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.25rem;
  padding-block-end: 0.875rem;
  margin-block-end: 1.5rem;
  border-block-end: 1px solid var(--color-border);
}

.brand {
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--color-ink);
  text-decoration: none;
}

nav {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
}

nav a {
  display: inline-flex;
  align-items: center;
  min-block-size: 44px;
  padding-inline: 0.25rem;
  color: var(--color-ink-muted);
  text-decoration: none;
  font-weight: 500;
}

nav a[aria-current="page"] {
  color: var(--color-ink);
  font-weight: 700;
  box-shadow: inset 0 -2px 0 var(--color-accent);
}

nav a:hover {
  color: var(--color-ink);
}

nav form {
  margin-block: 0;
  margin-inline-start: auto;
}

nav button {
  margin-block: 0;
}

main:focus {
  outline: none;
}

h1, h2, h3 {
  text-wrap: balance;
  line-height: 1.25;
  letter-spacing: -0.015em;
  margin-block: 0 0.75rem;
}

h1 {
  font-size: 1.625rem;
}

h2 {
  font-size: 1.25rem;
}

h3 {
  font-size: 1.0625rem;
}

p {
  margin-block: 0 0.875rem;
}

a {
  color: var(--color-accent);
  text-underline-offset: 0.18em;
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
}

code, pre {
  font-family: var(--font-mono);
  font-size: 0.9em;
  background-color: var(--color-surface-muted);
  color: var(--color-ink);
  padding: 0.125rem 0.375rem;
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
}

pre {
  padding: 0.75rem 1rem;
  overflow-x: auto;
}

time, .tabular-nums {
  font-variant-numeric: tabular-nums;
}

.muted {
  color: var(--color-ink-muted);
  font-size: 0.9375rem;
}

.card {
  background-color: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 1.25rem;
  margin-block: 1rem;
}

.banner {
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  padding: 0.75rem 1rem;
  margin-block: 0 1rem;
  font-weight: 500;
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
  border-radius: 6px;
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
  gap: 0.4rem;
  min-block-size: 44px;
  padding: 0.5rem 1rem;
  margin-block-start: 1rem;
  border-radius: 6px;
  border: 1px solid var(--color-border-strong);
  background-color: var(--color-surface);
  color: var(--color-ink);
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}

button:hover, .btn:hover {
  background-color: var(--color-surface-muted);
}

button:active, .btn:active {
  transform: translateY(1px);
}

.btn-primary {
  background-color: var(--color-accent);
  border-color: var(--color-accent);
  color: var(--color-accent-ink);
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
  margin-block-start: 0.875rem;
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
  padding: 0.25rem 0.375rem;
  margin-block: 0;
  font-weight: 400;
  cursor: pointer;
  border-radius: var(--radius-sm);
}

.checkbox-row:hover {
  background-color: var(--color-surface-muted);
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
  padding: 1.375rem;
  max-inline-size: min(28rem, calc(100vw - 2rem));
}

dialog::backdrop {
  overflow: hidden;
  overscroll-behavior: contain;
  background: rgb(15 20 25 / 0.58);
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
  button:active, .btn:active {
    transform: none;
  }
  .copy .tip {
    transition: opacity 0.15s linear;
  }
}
`;
