import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { TOKEN_SCOPES, type TokenScopeDefinition } from "../auth/token-repo";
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

const STATUS_ROLE = "status" as const;

const FOUC_THEME_SCRIPT =
  'try{var s=localStorage.getItem("color-scheme");if(s==="dark"||s==="light"){var m=document.querySelector(\'meta[name="color-scheme"]\');if(m)m.content=s;var tc=document.querySelector(\'meta[name="theme-color"]\');if(tc)tc.content=s==="dark"?"#090a0f":"#f4f6fb";}}catch{}';

const UI_RUNTIME_SCRIPT = [
  "(function(){",
  "  function applyColorScheme(scheme){",
  "    var meta=document.querySelector('meta[name=\"color-scheme\"]');",
  "    if(meta){meta.content=scheme;}",
  "    var tc=document.querySelector('meta[name=\"theme-color\"]');",
  '    if(tc){tc.content=scheme==="dark"?"#090a0f":"#f4f6fb";}',
  "  }",
  "  var copyTimers=new WeakMap();",
  '  var lastCopyMsg="";',
  "  function reportCopy(btn,ok){",
  '    var tip=btn.parentElement?btn.parentElement.querySelector(".tip"):null;',
  "    if(!tip){return;}",
  "    clearTimeout(copyTimers.get(btn));",
  '    btn.removeAttribute("data-copied");',
  '    btn.removeAttribute("data-failed");',
  '    var msg=ok?"Copied":"Copy failed";',
  '    if(msg===lastCopyMsg){msg+="\\u00A0";}',
  "    lastCopyMsg=msg;",
  '    tip.textContent="";',
  '    btn.setAttribute(ok?"data-copied":"data-failed","");',
  "    requestAnimationFrame(function(){tip.textContent=msg;});",
  "    copyTimers.set(btn,setTimeout(function(){",
  '      btn.removeAttribute("data-copied");',
  '      btn.removeAttribute("data-failed");',
  '      tip.textContent="";',
  "    },2000));",
  "  }",
  "  async function copyTargetText(btn,target){",
  '    var text=target.matches("input, textarea")?target.value:(target.textContent||"").trim();',
  "    if(!text){return;}",
  "    try{",
  "      await navigator.clipboard.writeText(text);",
  "      reportCopy(btn,true);",
  "    }catch{",
  "      reportCopy(btn,false);",
  "    }",
  "  }",
  '  if("CommandEvent" in window){',
  '    document.addEventListener("command",function(event){',
  '      if(event.command==="--copy"&&event.source&&event.target){',
  "        copyTargetText(event.source,event.target);",
  "      }",
  "    },true);",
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
  '    var presetBtn=target.closest("[data-scope-preset]");',
  "    if(presetBtn){",
  '      var rawScopes=(presetBtn.getAttribute("data-scope-preset")||"").split(/\\s+/).filter(Boolean);',
  "      var desired=new Set(rawScopes);",
  '      var form=presetBtn.closest("form");',
  "      if(form){",
  '        form.querySelectorAll(\'input[type="checkbox"][name="scopes"],input[type="checkbox"][name="scope"]\').forEach(function(box){',
  "          box.checked=desired.has(box.value);",
  "        });",
  '        var scopeGroup=form.querySelector("fieldset.scope-group");',
  '        var scopeErr=scopeGroup?scopeGroup.querySelector(".field-error"):null;',
  '        if(scopeErr){scopeErr.textContent="";}',
  '        if(scopeGroup){scopeGroup.removeAttribute("aria-invalid");}',
  "      }",
  "      return;",
  "    }",
  "    var copyBtn=target.closest('button[command=\"--copy\"]');",
  '    if(copyBtn&&!("CommandEvent" in window)){',
  '      var copyId=copyBtn.getAttribute("commandfor");',
  "      var copyEl=copyId?document.getElementById(copyId):null;",
  "      if(copyEl){copyTargetText(copyBtn,copyEl);}",
  "      return;",
  "    }",
  "    var openBtn=target.closest('[command=\"show-modal\"][commandfor]');",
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
  '  document.querySelectorAll("form[data-require-scopes]").forEach(function(form){',
  '    var group=form.querySelector("fieldset.scope-group");',
  '    var errorEl=group?group.querySelector(".field-error"):null;',
  '    var boxes=Array.from(form.querySelectorAll(\'input[type="checkbox"][name="scopes"],input[type="checkbox"][name="scope"]\'));',
  "    if(!group||!errorEl||boxes.length===0){return;}",
  '    form.addEventListener("submit",function(event){',
  "      var submitter=event.submitter;",
  '      if(submitter&&(submitter.hasAttribute("formnovalidate")||submitter.getAttribute("value")==="deny")){return;}',
  "      if(!boxes.some(function(b){return b.checked;})){",
  "        event.preventDefault();",
  '        errorEl.textContent="Select at least one scope.";',
  '        group.setAttribute("aria-invalid","true");',
  "        if(boxes[0]){boxes[0].focus();}",
  "      }",
  "    });",
  '    group.addEventListener("change",function(){',
  "      if(boxes.some(function(b){return b.checked;})){",
  '        errorEl.textContent="";',
  '        group.removeAttribute("aria-invalid");',
  "      }",
  "    });",
  "  });",
  "  var dirtyForms=new Set();",
  '  document.querySelectorAll("form[data-warn-unsaved]").forEach(function(form){',
  "    var markDirty=function(){dirtyForms.add(form);};",
  '    form.addEventListener("input",markDirty);',
  '    form.addEventListener("change",markDirty);',
  '    form.addEventListener("submit",function(){dirtyForms.delete(form);});',
  "  });",
  '  window.addEventListener("beforeunload",function(event){',
  "    if(dirtyForms.size>0){event.preventDefault();}",
  "  });",
  '  var rtf=typeof Intl!=="undefined"&&typeof Intl.RelativeTimeFormat==="function"?new Intl.RelativeTimeFormat(undefined,{numeric:"auto"}):null;',
  '  var dtf=typeof Intl!=="undefined"&&typeof Intl.DateTimeFormat==="function"?new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}):null;',
  "  function formatRelativeTime(iso){",
  "    var d=new Date(iso);",
  "    if(Number.isNaN(d.getTime())||!dtf){return iso;}",
  "    var formatted=dtf.format(d);",
  "    if(!rtf){return formatted;}",
  "    try{",
  "      var diff=Math.round((d.getTime()-Date.now())/1000);",
  "      var abs=Math.abs(diff);",
  "      var rel;",
  '      if(abs<60){rel=rtf.format(diff,"second");}',
  '      else if(abs<3600){rel=rtf.format(Math.round(diff/60),"minute");}',
  '      else if(abs<86400){rel=rtf.format(Math.round(diff/3600),"hour");}',
  '      else if(abs<2592000){rel=rtf.format(Math.round(diff/86400),"day");}',
  '      else{rel=rtf.format(Math.round(diff/2592000),"month");}',
  '      return rel+" ("+formatted+")";',
  "    }catch{return formatted;}",
  "  }",
  '  document.querySelectorAll("time[data-relative][datetime]").forEach(function(el){',
  '    var iso=el.getAttribute("datetime");',
  "    if(iso){el.textContent=formatRelativeTime(iso);}",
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

/** Renders a full HTML5 document string with leading `<!doctype html>`. */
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

/** Accessible copy button paired with a polite live status tip. */
export interface CopyButtonProps {
  targetId: string;
  label?: string;
  className?: string;
}

export function CopyButton({
  targetId,
  label = "Copy",
  className = "copy-button",
}: CopyButtonProps) {
  return (
    <span class="copy">
      <button type="button" class={className} command="--copy" commandfor={targetId}>
        {label}
      </button>
      <span class="tip" role={STATUS_ROLE}></span>
    </span>
  );
}

/** Button that opens a confirmation `<dialog>` using standard Invoker Commands. */
export interface ConfirmTriggerButtonProps {
  dialogId: string;
  label: string;
  variant?: "secondary" | "danger";
  className?: string;
}

export function ConfirmTriggerButton({
  dialogId,
  label,
  variant = "danger",
  className,
}: ConfirmTriggerButtonProps) {
  return (
    <button
      type="button"
      class={className ?? `btn btn-sm btn-${variant}`}
      command="show-modal"
      commandfor={dialogId}
    >
      {label}
    </button>
  );
}

/** Accessible native `<dialog>` confirmation prompt backed by a POST form. */
export interface ConfirmDialogProps {
  id: string;
  titleId?: string;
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
  titleId,
  title,
  description,
  action,
  csrfToken,
  confirmLabel = "Confirm",
  confirmVariant = "danger",
  hiddenFields,
}: ConfirmDialogProps) {
  const resolvedTitleId = titleId ?? `${id}-title`;

  return (
    <dialog id={id} aria-labelledby={resolvedTitleId}>
      <h2 id={resolvedTitleId}>{title}</h2>
      <p>{description}</p>
      <div class="actions">
        <button
          type="button"
          class="btn btn-secondary"
          commandfor={id}
          command="close"
          data-dialog-close="true"
          autofocus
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

const SCOPE_PRESETS: ReadonlyArray<{ label: string; scopes: string }> = [
  { label: "Authoring Client", scopes: "create update delete media read draft" },
  { label: "Site Consumer", scopes: "read" },
  { label: "Media Importer", scopes: "create media read" },
];

/** Checkbox fieldset for selecting IndieAuth/Micropub token scopes with 44px touch targets. */
export interface ScopeCheckboxesProps {
  idPrefix?: string;
  legend?: string;
  selectedScopes: readonly string[];
  availableScopes?: readonly TokenScopeDefinition[];
  errorMessage?: string;
  errorId?: string;
  name?: string;
  showPresets?: boolean;
}

export function ScopeCheckboxes({
  idPrefix = "",
  legend = "Scopes",
  selectedScopes,
  availableScopes = TOKEN_SCOPES,
  errorMessage,
  errorId,
  name = "scopes",
  showPresets = false,
}: ScopeCheckboxesProps) {
  const selected = new Set(selectedScopes);
  const resolvedErrorId = errorId ?? (idPrefix ? `${idPrefix}-scopes-error` : "scopes-error");

  return (
    <fieldset class="scope-group" aria-describedby={resolvedErrorId}>
      <legend>{legend}</legend>
      {showPresets && (
        <div class="preset-row" aria-label="Scope presets">
          {SCOPE_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              class="preset-btn"
              data-scope-preset={preset.scopes}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}
      {availableScopes.map((scope) => {
        const inputId = idPrefix ? `${idPrefix}-scope-${scope.value}` : `scope-${scope.value}`;
        return (
          <label key={scope.value} class="checkbox-row" for={inputId}>
            <input
              id={inputId}
              type="checkbox"
              name={name}
              value={scope.value}
              checked={selected.has(scope.value)}
              aria-invalid={errorMessage ? "true" : undefined}
            />
            <span>
              <span translate="no">
                <code>{scope.value}</code>
              </span>{" "}
              — {scope.description}
            </span>
          </label>
        );
      })}
      <output id={resolvedErrorId} class="field-error">
        {errorMessage ?? ""}
      </output>
    </fieldset>
  );
}

/** Full HTML document wrapper with skip link, sticky Liquid Glass header bar, theme toggle, and main container. */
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
        <meta name="theme-color" content="#f4f6fb" />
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
            {hasNav && csrfToken && (
              <div class="topbar-actions">
                <form method="post" action="/admin/logout">
                  <input type="hidden" name="csrf_token" value={csrfToken} />
                  <button type="submit" class="btn btn-sm btn-secondary">
                    Sign Out
                  </button>
                </form>
              </div>
            )}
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
        <footer class="site-footer">
          <div class="site-footer-inner">
            <span class="muted">Micropub CMS</span>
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
          </div>
        </footer>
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

/** Styled Liquid Glass error panel rendered inside `PageShell`. */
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
