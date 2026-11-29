import { html, raw } from "hono/html";
import type { Child } from "hono/jsx";
import { TOKEN_SCOPES } from "../auth/token-repo";
import type { NoticeBanner } from "./notices";
import { UI_STYLESHEET } from "./styles";

export type AdminNavSection = "overview" | "sites" | "tokens";
export type PageLayout = "centered" | "wide";

export interface HeadLink {
  readonly rel: string;
  readonly href: string;
}

const FOUC_THEME_SCRIPT = `try{var s=localStorage.getItem("color-scheme");if(s==="dark"||s==="light"){var m=document.querySelector('meta[name="color-scheme"]');if(m)m.content=s;var tc=document.querySelector('meta[name="theme-color"]');if(tc)tc.content=s==="dark"?"#0d1016":"#f2f2f7";}}catch{}`;

const UI_RUNTIME_SCRIPT = `(() => {
  if (!("commandForElement" in HTMLButtonElement.prototype)) {
    document.addEventListener("click", (event) => {
      if (event.defaultPrevented) return;
      const trigger = event.target instanceof Element
        ? event.target.closest("button[command][commandfor]")
        : null;
      if (!trigger) return;
      const targetId = trigger.getAttribute("commandfor");
      const target = targetId ? document.getElementById(targetId) : null;
      if (!(target instanceof HTMLDialogElement)) return;
      const command = trigger.getAttribute("command");
      if (command === "show-modal" && !target.open) target.showModal();
      else if (command === "close" && target.open) target.close();
    });
  }

  function applyColorScheme(scheme) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", scheme);
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.setAttribute("content", scheme === "dark" ? "#0d1016" : "#f2f2f7");
  }

  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("[data-theme-toggle]") : null;
    if (!button) return;
    const meta = document.querySelector('meta[name="color-scheme"]');
    const next = meta?.getAttribute("content") === "dark" ? "light" : "dark";
    applyColorScheme(next);
    try {
      localStorage.setItem("color-scheme", next);
    } catch {}
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== "color-scheme") return;
    applyColorScheme(event.newValue === "dark" ? "dark" : "light");
  });
})();`;

export function BrandIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 19l7-7 3 3-7 7-3-3z" />
      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
      <path d="M2 2l7.586 7.586" />
      <circle cx="11" cy="11" r="2" />
    </svg>
  );
}

export function SunIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  );
}

export function MoonIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

export function GitHubIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

export function AlertIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

/** Render a root `hono/jsx` element with a leading HTML5 doctype. */
export function renderDocument(node: Child) {
  return html`<!doctype html>${node}`;
}

export interface PageShellProps {
  title: string;
  showNav?: boolean;
  activeNav?: AdminNavSection;
  layout?: PageLayout;
  csrfToken?: string;
  notice?: NoticeBanner | null;
  headLinks?: readonly HeadLink[];
  children?: Child;
}

/** Shared server-rendered document shell with frosted sticky header, theme toggle, landmarks, and Mac-style tokens. */
export function PageShell({
  title,
  showNav = false,
  activeNav,
  layout,
  csrfToken,
  notice,
  headLinks,
  children,
}: PageShellProps) {
  const resolvedLayout: PageLayout = layout ?? (showNav ? "wide" : "centered");
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <script>{raw(FOUC_THEME_SCRIPT)}</script>
        <meta name="theme-color" content="#f2f2f7" />
        {headLinks?.map((link) => (
          <link rel={link.rel} href={link.href} />
        ))}
        <title>{title}</title>
        <style>{raw(UI_STYLESHEET)}</style>
      </head>
      <body>
        <a href="#main" class="skip-link visually-hidden">
          Skip to main content
        </a>
        <header class="topbar">
          <div class="topbar-inner">
            <a href={showNav ? "/admin" : "/"} class="brand-link">
              <span class="brand-badge">
                <BrandIcon />
              </span>
              <span>Micropub CMS</span>
            </a>
            {showNav && (
              <nav aria-label="Primary" class="nav-segmented">
                <a href="/admin" aria-current={activeNav === "overview" ? "page" : undefined}>
                  Overview
                </a>
                <a href="/admin/sites" aria-current={activeNav === "sites" ? "page" : undefined}>
                  Sites
                </a>
                <a href="/admin/tokens" aria-current={activeNav === "tokens" ? "page" : undefined}>
                  Tokens
                </a>
              </nav>
            )}
            <div class="topbar-actions">
              <button type="button" class="theme-toggle" data-theme-toggle>
                <span class="theme-option theme-option-dark">
                  <MoonIcon />
                  <span>Dark</span>
                  <span class="visually-hidden"> mode (switch to dark)</span>
                </span>
                <span class="theme-option theme-option-light">
                  <SunIcon />
                  <span>Light</span>
                  <span class="visually-hidden"> mode (switch to light)</span>
                </span>
              </button>
              {showNav && csrfToken && (
                <form method="post" action="/admin/logout">
                  <input type="hidden" name="csrf_token" value={csrfToken} />
                  <button type="submit" class="btn-secondary">
                    Log out
                  </button>
                </form>
              )}
            </div>
          </div>
        </header>
        <main
          id="main"
          tabindex={-1}
          class={resolvedLayout === "wide" ? "main-wide" : "main-centered"}
        >
          {notice && <StatusBanner notice={notice} />}
          {children}
        </main>
        <script>{raw(UI_RUNTIME_SCRIPT)}</script>
      </body>
    </html>
  );
}

/** Accessible live status/error banner driven by allowlisted notice state or form errors. */
export function StatusBanner({ notice }: { notice: NoticeBanner }) {
  const isError = notice.tone === "error";
  return (
    <div
      class={`banner banner-${notice.tone}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
    >
      {notice.text}
    </div>
  );
}

export interface ConfirmTriggerButtonProps {
  dialogId: string;
  label: string;
  danger?: boolean;
}

/** Declarative button that opens a modal `<ConfirmDialog>` via `command="show-modal"`. */
export function ConfirmTriggerButton({
  dialogId,
  label,
  danger = true,
}: ConfirmTriggerButtonProps) {
  return (
    <button
      type="button"
      class={danger ? "btn btn-danger" : "btn btn-secondary"}
      {...({ command: "show-modal", commandfor: dialogId } as Record<string, string>)}
    >
      {label}
    </button>
  );
}

export interface ConfirmDialogProps {
  id: string;
  title: string;
  description: string;
  action: string;
  csrfToken: string;
  confirmLabel: string;
  danger?: boolean;
}

/** Native modal `<dialog>` confirmation box with Cancel and CSRF-protected POST action. */
export function ConfirmDialog({
  id,
  title,
  description,
  action,
  csrfToken,
  confirmLabel,
  danger = true,
}: ConfirmDialogProps) {
  const titleId = `${id}-title`;
  return (
    <dialog id={id} aria-labelledby={titleId}>
      <h1 id={titleId}>{title}</h1>
      <p>{description}</p>
      <div class="actions-row">
        <form method="dialog">
          <button type="submit" value="cancel" class="btn btn-secondary">
            Cancel
          </button>
        </form>
        <form method="post" action={action}>
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <button type="submit" class={danger ? "btn btn-danger" : "btn btn-primary"}>
            {confirmLabel}
          </button>
        </form>
      </div>
    </dialog>
  );
}

export interface ScopeCheckboxesProps {
  idPrefix: string;
  fieldName?: string;
  legend?: string;
  selectedScopes?: readonly string[];
  error?: string | null;
}

/** Accessible `TOKEN_SCOPES` checkbox group with full-row 44px labels and explicit `for`/`id`. */
export function ScopeCheckboxes({
  idPrefix,
  fieldName = "scopes",
  legend = "Scopes",
  selectedScopes = ["create"],
  error,
}: ScopeCheckboxesProps) {
  const selected = new Set(selectedScopes);
  const errorId = `${idPrefix}-scopes-error`;
  return (
    <fieldset
      class="scope-group"
      aria-describedby={errorId}
      aria-invalid={error ? "true" : undefined}
    >
      <legend>{legend}</legend>
      {TOKEN_SCOPES.map((scope) => {
        const inputId = `${idPrefix}-scope-${scope.value}`;
        return (
          <label class="checkbox-row" for={inputId}>
            <input
              type="checkbox"
              id={inputId}
              name={fieldName}
              value={scope.value}
              checked={selected.has(scope.value)}
            />
            <span>
              <code translate="no">{scope.value}</code> — {scope.description}
            </span>
          </label>
        );
      })}
      <output id={errorId} class="field-error">
        {error ?? ""}
      </output>
    </fieldset>
  );
}

export interface ErrorPageProps {
  title?: string;
  heading: string;
  message: string;
  backHref: string;
  backLabel: string;
  showNav?: boolean;
  csrfToken?: string;
}

/** Styled HTML error and recovery screen for browser requests. */
export function ErrorPage({
  title,
  heading,
  message,
  backHref,
  backLabel,
  showNav = false,
  csrfToken,
}: ErrorPageProps) {
  return (
    <PageShell
      title={title ?? `${heading} — Micropub CMS`}
      showNav={showNav}
      layout={showNav ? "wide" : "centered"}
      csrfToken={csrfToken}
    >
      <div class="card auth-card">
        <span class="hero-mark hero-mark-danger">
          <AlertIcon />
        </span>
        <h1>{heading}</h1>
        <p class="muted">{message}</p>
        <div class="actions-row actions-row-center">
          <a href={backHref} class="btn btn-primary">
            {backLabel}
          </a>
        </div>
      </div>
    </PageShell>
  );
}
