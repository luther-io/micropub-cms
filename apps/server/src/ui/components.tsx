import { html, raw } from "hono/html";
import type { Child } from "hono/jsx";
import { TOKEN_SCOPES } from "../auth/token-repo";
import type { NoticeBanner } from "./notices";
import { UI_STYLESHEET } from "./styles";

export type AdminNavSection = "overview" | "sites" | "tokens";

export interface HeadLink {
  readonly rel: string;
  readonly href: string;
}

const DIALOG_INVOKER_POLYFILL = `(() => {
  if ("commandForElement" in HTMLButtonElement.prototype) return;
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
})();`;

/** Render a root `hono/jsx` element with a leading HTML5 doctype. */
export function renderDocument(node: Child) {
  return html`<!doctype html>${node}`;
}

export interface PageShellProps {
  title: string;
  showNav?: boolean;
  activeNav?: AdminNavSection;
  csrfToken?: string;
  notice?: NoticeBanner | null;
  headLinks?: readonly HeadLink[];
  children?: Child;
}

/** Shared server-rendered document shell with skip link, landmarks, design tokens, and light/dark support. */
export function PageShell({
  title,
  showNav = false,
  activeNav,
  csrfToken,
  notice,
  headLinks,
  children,
}: PageShellProps) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f6f7f8" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0f1419" />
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
        <div class="shell">
          <header class="site-header">
            <a href={showNav ? "/admin" : "/"} class="brand">
              Micropub CMS
            </a>
            {showNav && (
              <nav aria-label="Primary">
                <a href="/admin" aria-current={activeNav === "overview" ? "page" : undefined}>
                  Overview
                </a>
                <a href="/admin/sites" aria-current={activeNav === "sites" ? "page" : undefined}>
                  Sites
                </a>
                <a href="/admin/tokens" aria-current={activeNav === "tokens" ? "page" : undefined}>
                  Tokens
                </a>
                {csrfToken && (
                  <form method="post" action="/admin/logout">
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <button type="submit" class="btn-secondary">
                      Log out
                    </button>
                  </form>
                )}
              </nav>
            )}
          </header>
          <main id="main" tabindex={-1}>
            {notice && <StatusBanner notice={notice} />}
            {children}
          </main>
        </div>
        <script>{raw(DIALOG_INVOKER_POLYFILL)}</script>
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
    <PageShell title={title ?? `${heading} — Micropub CMS`} showNav={showNav} csrfToken={csrfToken}>
      <div class="card">
        <h1>{heading}</h1>
        <p>{message}</p>
        <div class="actions-row">
          <a href={backHref} class="btn btn-primary">
            {backLabel}
          </a>
        </div>
      </div>
    </PageShell>
  );
}
