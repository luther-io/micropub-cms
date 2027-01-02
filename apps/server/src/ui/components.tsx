import { env } from "cloudflare:workers";
import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { version } from "../../package.json";
import { TOKEN_SCOPES, TOKEN_SCOPE_VALUES } from "../auth/token-repo";
import type { Bindings } from "../env";
import { signInAddress } from "../sites/handle";
import { destinationUid } from "../sites/resolve-site";
import type { NoticeBanner } from "./notices";
import { BRAND_MARK_SVG, FAVICON_PATH } from "./brand-mark";
import { UI_STYLESHEET } from "./styles";

/** Navigation tab identifier in the authenticated admin shell. */
export type AdminNavSection = "sites" | "connected-apps" | "settings";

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
  noindex?: boolean;
  showSettings?: boolean;
  layout?: PageLayout;
  children?: Child;
}

const STATUS_ROLE = "status" as const;

const FOUC_THEME_SCRIPT =
  'document.documentElement.classList.add("js");try{var s=localStorage.getItem("color-scheme");if(s==="dark"||s==="light"){var m=document.querySelector(\'meta[name="color-scheme"]\');if(m)m.content=s;var tc=document.querySelector(\'meta[name="theme-color"]\');if(tc)tc.content=s==="dark"?"#090a0f":"#f4f6fb";}}catch{}';

export const READ_ONLY_SCOPES: readonly string[] = ["read"];
export const READ_WRITE_SCOPES: readonly string[] = TOKEN_SCOPE_VALUES;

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
  "  function revealAddSite(){",
  '    if(location.hash==="#add-site"){',
  '      var addSite=document.getElementById("add-site");',
  "      if(addSite){addSite.open=true;}",
  "    }",
  "  }",
  "  revealAddSite();",
  '  window.addEventListener("hashchange",revealAddSite);',
  '  document.querySelectorAll("dialog[data-reopen-dialog][open]").forEach(function(dialog){',
  '    if(typeof dialog.showModal==="function"){dialog.removeAttribute("open");dialog.showModal();}',
  "  });",
  '  document.addEventListener("click",function(event){',
  "    var target=event.target;",
  "    if(!(target instanceof Element)){return;}",
  `    if(target.closest('a[href="#add-site"]')){`,
  '      var addSite=document.getElementById("add-site");',
  "      if(addSite){addSite.open=true;}",
  "    }",
  '    var themeBtn=target.closest("[data-theme-toggle]");',
  "    if(themeBtn){",
  "      var meta=document.querySelector('meta[name=\"color-scheme\"]');",
  '      var next=meta&&meta.content==="dark"?"light":"dark";',
  "      applyColorScheme(next);",
  '      try{localStorage.setItem("color-scheme",next);}catch{}',
  "      return;",
  "    }",
  "    var copyBtn=target.closest('button[command=\"--copy\"]');",
  '    if(copyBtn&&!("CommandEvent" in window)){',
  '      var copyId=copyBtn.getAttribute("commandfor");',
  "      var copyEl=copyId?document.getElementById(copyId):null;",
  "      if(copyEl){copyTargetText(copyBtn,copyEl);}",
  "      return;",
  "    }",
  '    var previewLink=target.closest("a[data-preview-dialog]");',
  "    if(previewLink&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){",
  '      var preview=document.getElementById(previewLink.getAttribute("data-preview-dialog"));',
  '      if(preview&&typeof preview.showModal==="function"){',
  "        event.preventDefault();previewLink.focus();preview.showModal();return;",
  "      }",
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
  `  var READ_ONLY_VALUES=${JSON.stringify(READ_ONLY_SCOPES)};`,
  `  var READ_WRITE_VALUES=${JSON.stringify(READ_WRITE_SCOPES)};`,
  "  document.querySelectorAll('fieldset[data-access-picker]').forEach(function(picker){",
  "    var boxes=Array.from(picker.querySelectorAll('input[type=\"checkbox\"]'));",
  "    var radios=Array.from(picker.querySelectorAll('input[type=\"radio\"]'));",
  '    var customRadio=picker.querySelector(\'input[type="radio"][value="custom"]\');',
  '    var customWrap=customRadio?customRadio.closest(".access-level"):null;',
  "    function setCustomVisible(visible){if(customWrap){customWrap.hidden=!visible;}}",
  "    function pick(level){radios.forEach(function(r){r.checked=r.value===level;});}",
  '    picker.addEventListener("change",function(event){',
  "      var t=event.target;",
  "      if(!(t instanceof HTMLInputElement)){return;}",
  '      if(t.type==="radio"){',
  '        if(t.value==="custom"){return;}',
  '        boxes.forEach(function(b){b.checked=(t.value==="read-write"?READ_WRITE_VALUES:READ_ONLY_VALUES).indexOf(b.value)!==-1;});',
  "        setCustomVisible(false);",
  "        return;",
  "      }",
  '      if(t.type!=="checkbox"){return;}',
  "      var on=boxes.filter(function(b){return b.checked;}).map(function(b){return b.value;});",
  "      function matches(preset){return on.length===preset.length&&preset.every(function(v){return on.indexOf(v)!==-1;});}",
  '      if(matches(READ_ONLY_VALUES)){pick("read-only");setCustomVisible(false);}',
  '      else if(matches(READ_WRITE_VALUES)){pick("read-write");setCustomVisible(false);}',
  '      else{setCustomVisible(true);pick("custom");}',
  "    });",
  "  });",
  '  document.querySelectorAll("[data-consent-sites]").forEach(function(group){',
  '    var all=group.querySelector("input[name=all_sites]");',
  '    var sites=Array.from(group.querySelectorAll("input[name=site_id]"));',
  '    var error=group.querySelector(".field-error");',
  '    group.addEventListener("change",function(event){',
  '      error.textContent="";',
  "      if(!event.target.checked){return;}",
  "      if(event.target===all){sites.forEach(function(site){site.checked=false;});}",
  "      else{all.checked=false;}",
  "    });",
  '    group.form.addEventListener("submit",function(event){',
  '      if(event.submitter&&event.submitter.hasAttribute("formnovalidate")){return;}',
  "      if(!all.checked&&!sites.some(function(site){return site.checked;})){",
  "        event.preventDefault();",
  '        error.textContent="Select at least one Site.";',
  "        sites[0].focus();",
  "      }",
  "    });",
  "  });",
  '  document.querySelectorAll("form[data-require-scopes]").forEach(function(form){',
  '    var group=form.querySelector("fieldset.access-picker");',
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
  '        var details=boxes[0]?boxes[0].closest("details"):null;',
  "        if(details){details.open=true;}",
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
  '  var backfills=Array.from(document.querySelectorAll("form[data-backfill]"));',
  "  backfills.forEach(function(form){",
  '    var button=form.querySelector("button");',
  "    var label=button.textContent;",
  '    var status=document.getElementById("backfill-status");',
  '    var bar=document.getElementById("backfill-progress");',
  '    var media=form.dataset.backfill==="media";',
  "    var checked=0,updated=0,failed=0,total=Number(form.dataset.total);",
  "    function setBusy(busy){",
  '      backfills.forEach(function(f){f.querySelector("button").disabled=busy;});',
  "      bar.hidden=!busy;",
  "      if(busy){dirtyForms.add(form);}else{dirtyForms.delete(form);}",
  "    }",
  '    function count(){return media?checked+" of "+total+" photos":checked+" photos";}',
  '    form.addEventListener("submit",async function(event){',
  "      event.preventDefault();",
  "      if(button.disabled){return;}",
  "      setBusy(true);",
  '      button.textContent="Backfilling\u2026";',
  '      if(media){bar.max=total;bar.value=checked;}else{bar.removeAttribute("value");}',
  '      status.textContent="Backfill started. Checked "+count()+". Keep this page open.";',
  '      bar.scrollIntoView({block:"nearest"});',
  "      try{",
  "        while(true){",
  "          var data=new FormData(form);",
  '          data.set("batch","1");',
  '          var response=await fetch(form.action,{method:"POST",body:data,headers:{Accept:"application/json"},redirect:"manual"});',
  "          if(!response.ok){throw new Error();}",
  "          var batch=await response.json();",
  "          updated+=batch.processed;",
  "          failed+=batch.failed;",
  "          if(media){",
  "            checked=batch.checked;",
  "            total=batch.total;",
  "            bar.max=total;",
  "            bar.value=checked;",
  "          }else{",
  "            checked+=batch.processed+batch.skipped+batch.failed;",
  '            if(batch.status!=="more"){',
  "              dirtyForms.delete(form);",
  '              location.href=new URL("../",form.action).href;',
  "              return;",
  "            }",
  '            form.elements.partial.value=batch.partial?"1":"0";',
  "          }",
  '          form.elements.after.value=batch.next||"";',
  "          if(media&&!batch.next){break;}",
  '          status.textContent="Checked "+count()+". "+(media?"Updated ":"Saved locations for ")+updated+". Keep this page open.";',
  "        }",
  '        status.textContent="Backfill finished. Checked "+count()+" and updated "+updated+"."+(failed?" "+failed+" could not be updated. Run it again to retry.":"");',
  "        checked=updated=failed=0;",
  "        button.textContent=label;",
  "      }catch{",
  '        status.textContent="Backfill stopped after "+count()+". Finished photos are saved. Choose Continue Backfill, or reload Media if it stops again.";',
  '        button.textContent="Continue Backfill";',
  "      }",
  "      setBusy(false);",
  "    });",
  "  });",
  '  var rtf=typeof Intl!=="undefined"&&typeof Intl.RelativeTimeFormat==="function"?new Intl.RelativeTimeFormat(undefined,{numeric:"auto"}):null;',
  '  var dtf=typeof Intl!=="undefined"&&typeof Intl.DateTimeFormat==="function"?new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}):null;',
  '  var deployed=document.querySelector("time[data-deployed]");',
  "  if(deployed&&dtf){",
  '    deployed.textContent=new Date(deployed.dateTime).toLocaleString(undefined,{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"});',
  "  }",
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
  '  document.querySelectorAll("form[data-handle-form]").forEach(function(form){',
  '    var base=form.getAttribute("data-server-base")||"";',
  '    var exclude=form.getAttribute("data-exclude")||"";',
  '    var nameInput=form.querySelector("[data-name-input]");',
  '    var handleInput=form.querySelector("[data-handle-input]");',
  '    var preview=form.querySelector("[data-signin-preview]");',
  '    var statusEl=form.querySelector("[data-handle-status]");',
  "    if(!handleInput){return;}",
  '    var touched=handleInput.value!=="";',
  "    var timer=null;",
  "    var latestCheck=0;",
  '    function slugify(s){return s.normalize("NFKD").replace(/[\\u0300-\\u036f]/g,"").toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/-+/g,"-").replace(/^-+|-+$/g,"").slice(0,40).replace(/-+$/g,"");}',
  "    function renderPreview(){",
  '      if(preview){preview.textContent=base+"/sites/"+handleInput.value.trim()+"/";}',
  "    }",
  "    function check(){",
  "      renderPreview();",
  "      if(!statusEl){return;}",
  "      var checkId=++latestCheck;",
  "      clearTimeout(timer);",
  '      statusEl.textContent="";',
  "      var h=handleInput.value.trim();",
  "      if(!h){return;}",
  "      timer=setTimeout(function(){",
  '        fetch("/admin/sites/handle-availability?handle="+encodeURIComponent(h)+"&exclude="+encodeURIComponent(exclude),{headers:{Accept:"application/json"}})',
  "          .then(function(r){return r.json();})",
  "          .then(function(d){",
  "            if(checkId!==latestCheck){return;}",
  '            var msgs={available:"Handle is available.",taken:"Handle is already in use.",reserved:"Handle is reserved.",invalid:"Handle is invalid."};',
  '            statusEl.textContent=msgs[d.status]||"";',
  "          })",
  "          .catch(function(){/* Status remains clear if the current request fails. */});",
  "      },250);",
  "    }",
  '    handleInput.addEventListener("input",function(){touched=true;check();});',
  '    if(nameInput){nameInput.addEventListener("input",function(){if(!touched){handleInput.value=slugify(nameInput.value);check();}});}',
  "    renderPreview();",
  "  });",
  "})();",
].join("\n");

function BrandIcon() {
  return raw(BRAND_MARK_SVG);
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

/** Universal two-sheet copy mark rendered `aria-hidden` inside icon-only Copy buttons. */
function CopyIcon() {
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
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

/** External-link arrow mark signalling a link leaves the admin for the public web. */
export function ExternalLinkIcon() {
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
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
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

/** Trail of links to the current page, which comes last and has no link. */
export function Breadcrumb({ items }: { items: ReadonlyArray<{ label: string; href?: string }> }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol class="breadcrumb">
        {items.map(({ label, href }) => (
          <li key={label}>
            {href ? <a href={href}>{label}</a> : <span aria-current="page">{label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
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
      <button
        type="button"
        class={className}
        command="--copy"
        commandfor={targetId}
        aria-label={label}
        title={label}
      >
        <CopyIcon />
      </button>
      <span class="tip" role={STATUS_ROLE}></span>
    </span>
  );
}

/** Connection address kinds shared by the Sites list, editor, Tokens, and token reveal pages. */
export type ConnectionKind =
  | "cms"
  | "signin"
  | "micropub"
  | "media"
  | "base"
  | "site"
  | "destination";

const CONNECTION_LABELS: Record<ConnectionKind, { label: string; hint: string }> = {
  cms: { label: "CMS sign-in address", hint: "For writing apps like OutPost and Studio" },
  signin: { label: "IndieAuth endpoint", hint: "Sign in to this site" },
  micropub: { label: "Micropub endpoint", hint: "Use with a manually created access token" },
  media: { label: "Media endpoint", hint: "For images and their metadata" },
  base: { label: "CMS base URL", hint: "MPCMS_URL for the Astro loader" },
  site: { label: "Public URL", hint: "Where posts are published" },
  destination: { label: "Site destination", hint: "MPCMS_SITE for the Astro loader" },
};

/** One labelled, copyable connection address; `external` renders it as a public-site link. */
function ConnectionRow({
  label,
  hint,
  id,
  value,
  external = false,
}: {
  label: string;
  hint: string;
  id: string;
  value: string;
  external?: boolean;
}) {
  return (
    <div class="connection-row">
      <div class="connection-label">
        <span>{label}</span>
        <span class="connection-hint">{hint}</span>
      </div>
      {external ? (
        <a
          id={id}
          href={value}
          class="code-uri-link"
          title="Opens the public site, outside the admin"
          translate="no"
        >
          {value}
          <ExternalLinkIcon />
        </a>
      ) : (
        <code id={id} class="code-uri" translate="no">
          {value}
        </code>
      )}
      <CopyButton targetId={id} />
    </div>
  );
}

/** Labelled, copyable connection addresses; each page picks the kinds it needs. */
export function ConnectionDetails({
  serverBaseUrl,
  idPrefix,
  kinds,
  handle,
  siteUrl,
  siteId,
}: {
  serverBaseUrl: string;
  /** DOM id prefix; rows use `${idPrefix}-${kind}`. */
  idPrefix: string;
  kinds: readonly ConnectionKind[];
  /** Site handle; required when showing the sign-in address. */
  handle?: string;
  siteUrl?: string;
  siteId?: string;
}) {
  const values: Record<ConnectionKind, string> = {
    cms: `${serverBaseUrl}/`,
    signin: signInAddress(serverBaseUrl, handle ?? ""),
    micropub: `${serverBaseUrl}/micropub`,
    media: `${serverBaseUrl}/media?q=source`,
    base: serverBaseUrl,
    site: siteUrl ?? "",
    destination: siteId ? destinationUid(serverBaseUrl, siteId) : "",
  };
  return (
    <div class="site-connections">
      {kinds.map((kind) => (
        <ConnectionRow
          key={kind}
          label={CONNECTION_LABELS[kind].label}
          hint={CONNECTION_LABELS[kind].hint}
          id={`${idPrefix}-${kind}`}
          value={values[kind]}
          external={kind === "site"}
        />
      ))}
    </div>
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

export function AdminDialog({
  id,
  title,
  children,
  open = false,
  wide = false,
}: {
  id: string;
  title: string;
  children: Child;
  open?: boolean;
  wide?: boolean;
}) {
  return (
    <dialog
      id={id}
      class={wide ? "preview-dialog" : undefined}
      aria-labelledby={`${id}-title`}
      open={open}
      data-reopen-dialog={open ? "" : undefined}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </dialog>
  );
}

export function DialogClose({ id, label = "Cancel" }: { id: string; label?: string }) {
  return (
    <button
      type="button"
      class="btn btn-secondary"
      commandfor={id}
      command="close"
      data-dialog-close="true"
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

/** Access level implied by a scope set. */
export type AccessLevel = "read-only" | "read-write" | "custom";

/** Maps a scope set to its access level (order-insensitive). */
export function accessLevelFor(scopes: readonly string[]): AccessLevel {
  const set = new Set(scopes);
  const matches = (preset: readonly string[]) =>
    set.size === preset.length && preset.every((scope) => set.has(scope));
  if (matches(READ_ONLY_SCOPES)) return "read-only";
  if (matches(READ_WRITE_SCOPES)) return "read-write";
  return "custom";
}

const ACCESS_LEVEL_OPTIONS: ReadonlyArray<{
  value: AccessLevel;
  label: string;
  hint: string;
}> = [
  { value: "read-only", label: "Read-only", hint: "Read posts and settings. For site builds." },
  {
    value: "read-write",
    label: "Read-write",
    hint: "Create, edit, delete and upload. For writing apps.",
  },
  { value: "custom", label: "Custom", hint: "The scopes you chose below." },
];

/** Props for the Read-only / Read-write access picker. */
export interface AccessPickerProps {
  idPrefix: string;
  name: "scopes" | "scope";
  selectedScopes: readonly string[];
  errorMessage?: string;
  errorId?: string;
}

/** Access-level radios over an expandable scope checkbox list; checkboxes are the submitted values. */
export function AccessPicker({
  idPrefix,
  name,
  selectedScopes,
  errorMessage,
  errorId,
}: AccessPickerProps) {
  const selected = new Set(selectedScopes);
  const level = accessLevelFor(selectedScopes);
  const resolvedErrorId = errorId ?? `${idPrefix}-scopes-error`;
  const radioName = `${idPrefix}-access`;

  return (
    <fieldset class="access-picker" data-access-picker aria-describedby={resolvedErrorId}>
      <legend>Access</legend>
      <div class="access-levels" data-js-only>
        {ACCESS_LEVEL_OPTIONS.map((option) => {
          const inputId = `${idPrefix}-access-${option.value}`;
          return (
            // oxlint-disable-next-line jsx-a11y/label-has-associated-control
            <label
              key={option.value}
              class="access-level"
              for={inputId}
              hidden={option.value === "custom" && level !== "custom"}
            >
              <input
                id={inputId}
                type="radio"
                name={radioName}
                value={option.value}
                checked={level === option.value}
              />
              <span>
                <span class="access-level-label">{option.label}</span>
                <span class="access-level-hint">{option.hint}</span>
              </span>
            </label>
          );
        })}
      </div>
      <details class="scope-details" open={level === "custom"}>
        <summary>Choose scopes</summary>
        {TOKEN_SCOPES.map((scope) => {
          const inputId = `${idPrefix}-scope-${scope.value}`;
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
      </details>
      <output id={resolvedErrorId} class="field-error">
        {errorMessage ?? ""}
      </output>
    </fieldset>
  );
}

function DeploymentInfo({ signedIn }: { signedIn: boolean }) {
  const { CMS_BUILD: build, CF_VERSION_METADATA: metadata } = env as Pick<
    Bindings,
    "CMS_BUILD" | "CF_VERSION_METADATA"
  >;
  if (!build) return `v${version}`;
  const repo = `https://github.com/${build.repository}`;
  const release = build.revision.startsWith("v");
  const label = release ? build.revision : `v${version}+${build.revision.slice(0, 7)}`;
  const href = release
    ? `${repo}/releases/tag/${encodeURIComponent(build.revision)}`
    : `${repo}/commit/${build.revision}`;
  const timestamp = metadata?.timestamp;
  return (
    <>
      {build.environment === "staging" && (
        <>
          <strong class="tag tag-accent">Staging</strong>{" "}
        </>
      )}
      {signedIn ? (
        <a href={href} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      ) : (
        <span data-revision={build.revision}>{label}</span>
      )}
      {signedIn && timestamp && Number.isFinite(Date.parse(timestamp)) && (
        <span class="deployment-time">
          Deployed{" "}
          <time data-deployed="" datetime={timestamp} title={timestamp}>
            {new Date(timestamp).toUTCString()}
          </time>
        </span>
      )}
    </>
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
  noindex = false,
  showSettings = false,
  layout,
  children,
}: PageShellProps) {
  const navItems: ReadonlyArray<{ key: AdminNavSection; href: string; label: string }> = [
    { key: "sites", href: "/admin/sites", label: "Sites" },
    { key: "connected-apps", href: "/admin/connected-apps/", label: "Connected Apps" },
    ...(showSettings
      ? [{ key: "settings" as const, href: "/admin/settings/", label: "Settings" }]
      : []),
  ];
  const hasNav = Boolean(showNav ?? authenticated);
  const resolvedLayout: PageLayout = layout ?? (hasNav ? "wide" : "centered");

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light" />
        {noindex && <meta name="robots" content="noindex" />}
        <script>{raw(FOUC_THEME_SCRIPT)}</script>
        <meta name="theme-color" content="#f4f6fb" />
        <link rel="icon" href={FAVICON_PATH} type="image/svg+xml" />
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
              <a href={hasNav ? "/admin/sites" : "/"} class="brand-link">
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
              <details class="topbar-actions account-menu">
                <summary class="btn btn-sm btn-secondary">Account</summary>
                <div class="account-menu-actions">
                  <a class="btn btn-sm btn-secondary" href="/admin/ferryman/">
                    Ferryman
                  </a>
                  <form method="post" action="/admin/logout">
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <button type="submit" class="btn btn-sm btn-secondary">
                      Sign out
                    </button>
                  </form>
                  <form method="post" action="/admin/logout-all">
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <button type="submit" class="btn btn-sm btn-secondary">
                      Sign out everywhere
                    </button>
                  </form>
                </div>
              </details>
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
            <span class="muted">
              Micropub CMS{" "}
              <DeploymentInfo signedIn={authenticated || Boolean(hasNav && csrfToken)} />
            </span>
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
            <h2>Request error</h2>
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
