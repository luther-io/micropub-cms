/**
 * Brand mark: a perforated postage stamp with an up arrow (publish), served as the favicon and
 * reused in the header. The white perforated edge keeps the mark visible on dark and light
 * browser tab bars.
 */
const STAMP_INK = "#0b6e4f";

const PERFORATIONS = [4, 10, 16, 22, 28]
  .flatMap((p) => [
    `<circle cx="${p}" cy="1" r="1.75"/>`,
    `<circle cx="${p}" cy="31" r="1.75"/>`,
    `<circle cx="1" cy="${p}" r="1.75"/>`,
    `<circle cx="31" cy="${p}" r="1.75"/>`,
  ])
  .join("");

export const BRAND_MARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><mask id="stamp-perforations"><rect width="32" height="32" fill="#fff"/><g fill="#000">${PERFORATIONS}</g></mask><rect x="1" y="1" width="30" height="30" fill="#fff" mask="url(#stamp-perforations)"/><rect x="5" y="5" width="22" height="22" rx="1.5" fill="${STAMP_INK}"/><path d="M16 21.5V10.5M10.5 16 16 10.5 21.5 16" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/** Path the favicon is served from; linked from every HTML page. */
export const FAVICON_PATH = "/favicon.svg";
