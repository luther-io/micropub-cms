import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import type { NoticeBanner } from "./notices";
import { UI_STYLESHEET } from "./styles";

/** Navigation tab identifier in the authenticated admin shell. */
export type AdminNavSection = "overview" | "sites" | "tokens";

/** Page layout width mode: focused centered card or wide workspace. */
export type PageLayout = "centered" | "wide";

/** Additional `<link>` entry injected into the document `<head>`. */
export interface HeadLink {
  rel: string;
  href: string;
}

/** Props for the shared document and navigation shell. */
export interface PageShellProps {
  title: string;
  activeNav?: AdminNavSection;
  showNav?: boolean;
  authenticated?: boolean;
  csrfToken?: string;
  notice?: NoticeBanner | null;
  headLinks?: readonly HeadLink[];
  layout?: PageLayout;
  children?: Child;
}

const FOUC_THEME_SCRIPT =
  'try{var s=localStorage.getItem("color-scheme");if(s==="dark"||s==="light"){var m=document.querySelector(\'meta[name="color-scheme"]\');if(m)m.content=s;var tc=document.querySelector(\'meta[name="theme-color"]\');if(tc)tc.content=s==="dark"?"#09090b":"#fafafa";}}catch{}';

const UI_RUNTIME_SCRIPT = [
  "(function(){",
  "  function applyColorScheme(scheme){",
  "    var meta=document.querySelector('meta[name=\"color-scheme\"]');",
  "    if(meta){meta.content=scheme;}",
  "    var tc=document.querySelector('meta[name=\"theme-color\"]');",
  '    if(tc){tc.content=scheme==="dark"?"#09090b":"#fafafa";}',
  "  }",
  '  document.addEventListener("click",function(event){',
  "    var target=event.target;",
  "    if(!(target instanceof Element)){return;}",
  '    var themeBtn=target.closest("[data-theme-toggle]");',
  "    if(themeBtn){",
  "      var meta=document.querySelector('meta[name=\"color-scheme\"]');",
  '      var next=meta&&meta.content==="dark"?"light":"dark";',
  "      applyColorScheme(next);",
  '      try{localStorage.setItem("color-scheme",next);}catch{}',
  "      return;",
  "    }",
  '    var openBtn=target.closest("[commandfor]");',
  "    if(openBtn){",
  '      if(typeof HTMLDialogElement!=="undefined"&&"commandForElement" in HTMLButtonElement.prototype){return;}',
  '      var dlgId=openBtn.getAttribute("commandfor");',
  "      var dlg=dlgId?document.getElementById(dlgId):null;",
  '      if(dlg&&typeof dlg.showModal==="function"){dlg.showModal();}',
  "      return;",
  "    }",
  '    var closeBtn=target.closest("[data-dialog-close]");',
  "    if(closeBtn){",
  '      var parentDlg=closeBtn.closest("dialog");',
  '      if(parentDlg&&typeof parentDlg.close==="function"){parentDlg.close();}',
  "    }",
  "  });",
  '  window.addEventListener("storage",function(event){',
  '    if(event.key==="color-scheme"&&(event.newValue==="dark"||event.newValue==="light")){',
  "      applyColorScheme(event.newValue);",
  "    }",
  "  });",
  "})();",
].join("\n");

function BrandIcon() {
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
      <polyline points="7 8 3 12 7 16" />
      <polyline points="17 8 21 12 17 16" />
      <line x1="14" y1="4" x2="10" y2="20" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  );
}

function AlertIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

/** GitHub logo mark rendered with `aria-hidden` inside the sign-in button. */
export function GitHubIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.11.78-.25.78-.55 0-.27-.01-.99-.01-1.95-3.2.7-3.87-1.54-3.87-1.54-.52-1.33-1.27-1.68-1.27-1.68-1.04-.71.08-.7.08-.7 1.15.08 1.75 1.18 1.75 1.18 1.02 1.75 2.68 1.24 3.33.95.1-.74.4-1.24.73-1.53-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.9 10.9 0 0 1 5.78 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.41-2.69 5.39-5.26 5.67.41.36.78 1.06.78 2.13 0 1.54-.01 2.78-.01 3.16 0 .31.21.67.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

/**
 * Renders a full HTML5 document string with leading `<!doctype html>`.
 */
export function renderDocument(node: Child): string {
  return `<!doctype html>\n${String(node)}`;
}

/** Displays a user-facing status banner (`info`, `success`, or `error`). */
export function StatusBanner({ notice }: { notice: NoticeBanner }) {
  const isError = notice.tone === "error";
  return (
    <div
      class={`notice notice-${notice.tone}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
    >
      <span>{notice.text}</span>
    </div>
  );
}

/** Button that opens a confirmation `<dialog>` using standard Invoker Commands. */
export interface ConfirmTriggerButtonProps {
  dialogId: string;
  label: string;
  variant?: "secondary" | "danger";
}

export function ConfirmTriggerButton({
  dialogId,
  label,
  variant = "danger",
}: ConfirmTriggerButtonProps) {
  return (
    <button
      type="button"
      class={`btn btn-sm btn-${variant}`}
      commandfor={dialogId}
      command="show-modal"
    >
      {label}
    </button>
  );
}

/** Accessible native `<dialog>` confirmation prompt backed by a POST form. */
export interface ConfirmDialogProps {
  id: string;
  title: string;
  description: string;
  action: string;
  csrfToken: string;
  confirmLabel?: string;
  confirmVariant?: "primary" | "danger";
  hiddenFields?: Readonly<Record<string, string>>;
}

export function ConfirmDialog({
  id,
  title,
  description,
  action,
  csrfToken,
  confirmLabel = "Confirm",
  confirmVariant = "danger",
  hiddenFields,
}: ConfirmDialogProps) {
  const titleId = `${id}-title`;

  return (
    <dialog id={id} aria-labelledby={titleId}>
      <h2 id={titleId}>{title}</h2>
      <p>{description}</p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-secondary"
          commandfor={id}
          command="close"
          data-dialog-close="true"
        >
          Cancel
        </button>
        <form method="post" action={action}>
          <input type="hidden" name="csrf_token" value={csrfToken} />
          {hiddenFields &&
            Object.entries(hiddenFields).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
          <button type="submit" class={`btn btn-${confirmVariant}`}>
            {confirmLabel}
          </button>
        </form>
      </div>
    </dialog>
  );
}

/** Checkbox fieldset for selecting IndieAuth/Micropub token scopes with 44px touch targets. */
export interface ScopeCheckboxesProps {
  idPrefix?: string;
  legend?: string;
  selectedScopes: readonly string[];
  availableScopes?: readonly string[];
  errorMessage?: string;
  name?: string;
}

export function ScopeCheckboxes({
  idPrefix = "scope",
  legend = "Token Scopes",
  selectedScopes,
  availableScopes = ["create", "update", "delete", "media"],
  errorMessage,
  name = "scope",
}: ScopeCheckboxesProps) {
  const selected = new Set(selectedScopes);
  const errorId = `${idPrefix}-${name}-error`;

  return (
    <fieldset class="checkbox-list" aria-describedby={errorMessage ? errorId : undefined}>
      <legend>{legend}</legend>
      {availableScopes.map((scope) => {
        const inputId = `${idPrefix}-scope-${scope}`;
        return (
          <label key={scope} class="checkbox-row" for={inputId}>
            <input
              id={inputId}
              type="checkbox"
              name={name}
              value={scope}
              checked={selected.has(scope)}
              aria-invalid={errorMessage ? "true" : undefined}
            />
            <span>{scope}</span>
          </label>
        );
      })}
      {errorMessage && (
        <output id={errorId} class="field-error">
          {errorMessage}
        </output>
      )}
    </fieldset>
  );
}

/** Full HTML document wrapper with skip link, sticky header bar, theme toggle, and main container. */
export function PageShell({
  title,
  activeNav,
  showNav,
  authenticated = false,
  csrfToken,
  notice,
  headLinks,
  layout,
  children,
}: PageShellProps) {
  const navItems: ReadonlyArray<{ key: AdminNavSection; href: string; label: string }> = [
    { key: "overview", href: "/admin", label: "Overview" },
    { key: "sites", href: "/admin/sites", label: "Sites" },
    { key: "tokens", href: "/admin/tokens", label: "Tokens" },
  ];
  const hasNav = Boolean(showNav ?? authenticated);
  const resolvedLayout: PageLayout = layout ?? (hasNav ? "wide" : "centered");

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        <script>{raw(FOUC_THEME_SCRIPT)}</script>
        <meta name="theme-color" content="#fafafa" />
        {headLinks?.map((link) => (
          <link key={`${link.rel}:${link.href}`} rel={link.rel} href={link.href} />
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
            <div class="topbar-left">
              <a href={hasNav ? "/admin" : "/"} class="brand-link">
                <span class="brand-mark">
                  <BrandIcon />
                </span>
                <span>Micropub CMS</span>
              </a>
              {hasNav && (
                <nav aria-label="Primary" class="nav-tabs">
                  {navItems.map((item) => (
                    <a
                      key={item.key}
                      href={item.href}
                      aria-current={activeNav === item.key ? "page" : undefined}
                    >
                      {item.label}
                    </a>
                  ))}
                </nav>
              )}
            </div>
            <div class="topbar-actions">
              <button
                type="button"
                class="theme-toggle"
                data-theme-toggle="true"
                aria-label="Toggle color theme"
              >
                <span class="theme-option-dark">
                  <MoonIcon />
                  <span>Dark</span>
                </span>
                <span class="theme-option-light">
                  <SunIcon />
                  <span>Light</span>
                </span>
              </button>
              {hasNav && csrfToken && (
                <form method="post" action="/auth/logout">
                  <input type="hidden" name="csrf_token" value={csrfToken} />
                  <button type="submit" class="btn btn-sm btn-secondary">
                    Sign out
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
          <div class="stack">
            {notice && <StatusBanner notice={notice} />}
            {children}
          </div>
        </main>
        <script>{raw(UI_RUNTIME_SCRIPT)}</script>
      </body>
    </html>
  );
}

/** Props for shared HTML error pages (OAuth errors, forbidden/not-found browser pages). */
export interface ErrorPageProps {
  title?: string;
  heading: string;
  message: string;
  backHref?: string;
  backLabel?: string;
  showNav?: boolean;
  csrfToken?: string;
  layout?: PageLayout;
}

/** Styled developer-console error panel rendered inside `PageShell`. */
export function ErrorPage({
  title,
  heading,
  message,
  backHref = "/",
  backLabel = "Back to home",
  showNav = false,
  csrfToken,
  layout,
}: ErrorPageProps) {
  return (
    <PageShell
      title={title ?? `${heading} — Micropub CMS`}
      showNav={showNav}
      csrfToken={csrfToken}
      layout={layout}
    >
      <section class="panel auth-panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-icon">
              <AlertIcon />
            </span>
            <h2>Request Error</h2>
          </div>
        </div>
        <div class="panel-body">
          <div class="auth-copy">
            <h1>{heading}</h1>
            <p>{message}</p>
          </div>
        </div>
        <div class="panel-footer">
          <a href={backHref} class="btn btn-primary">
            {backLabel}
          </a>
        </div>
      </section>
    </PageShell>
  );
}
