export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderHtmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 760px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; color: #111; }
    nav { display: flex; gap: 1rem; align-items: center; margin-bottom: 1.5rem; padding-bottom: 0.75rem; border-bottom: 1px solid #ddd; }
    nav form { margin-left: auto; }
    label { display: block; margin-top: 0.75rem; font-weight: 600; }
    input:not([type="checkbox"]), select { width: 100%; max-width: 420px; padding: 0.45rem 0.6rem; margin-top: 0.25rem; box-sizing: border-box; }
    button { margin-top: 1rem; padding: 0.5rem 1rem; cursor: pointer; }
    .card { border: 1px solid #ddd; border-radius: 6px; padding: 1rem; margin: 1rem 0; }
    .muted { color: #555; font-size: 0.9rem; }
    code { background: #f4f4f4; padding: 0.15rem 0.35rem; border-radius: 4px; }
    fieldset.scope-group { border: 1px solid #ddd; border-radius: 6px; padding: 0.5rem 0.85rem 0.75rem; margin: 1rem 0 0; max-width: 420px; box-sizing: border-box; }
    fieldset.scope-group legend { font-weight: 600; padding: 0 0.25rem; }
    .checkbox-row { display: flex; align-items: center; gap: 0.65rem; min-block-size: 44px; }
    .checkbox-row input[type="checkbox"] { accent-color: #1a73e8; inline-size: 1.25em; aspect-ratio: 1; margin: 0; flex: none; cursor: pointer; }
    .checkbox-row label { display: inline-flex; align-items: center; gap: 0.4rem; margin-top: 0; font-weight: 400; min-block-size: 44px; cursor: pointer; flex: 1; }
    input:focus-visible, select:focus-visible, button:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
    .field-error { color: #b91c1c; font-size: 0.9rem; margin: 0.4rem 0 0; min-block-size: 1.2em; }
    .token-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem; }
    .token-actions form { margin: 0; }
    .token-actions button { margin-top: 0; }
    button.danger { color: #b91c1c; border: 1px solid #fca5a5; background: #fef2f2; border-radius: 4px; }
    dialog:modal { overscroll-behavior: contain; border: 1px solid #ddd; border-radius: 8px; padding: 1.25rem; max-width: 440px; }
    dialog::backdrop { overflow: hidden; overscroll-behavior: contain; background: rgb(0 0 0 / 0.45); }
    dialog h1 { font-size: 1.25rem; margin-top: 0; }
    .token-row { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin: 0.75rem 0; }
    .token-row code { word-break: break-all; padding: 0.35rem 0.55rem; }
    .copy { display: inline-flex; align-items: center; gap: 0.5rem; }
    .copy-button { margin-top: 0; min-inline-size: 24px; min-block-size: 24px; }
    .copy .tip { opacity: 0; font-size: 0.9rem; color: #111; transition: opacity 0.15s ease; }
    .copy-button[data-copied] + .tip,
    .copy-button[data-failed] + .tip { opacity: 1; }
    .copy-button[data-copied] + .tip { color: #166534; }
    .copy-button[data-failed] + .tip { color: #b91c1c; }
    @media (prefers-reduced-motion: reduce) {
      .copy .tip { transition: opacity 0.15s linear; }
    }
  </style>
</head>
<body>
${body}
</body>
</html>`;
}
