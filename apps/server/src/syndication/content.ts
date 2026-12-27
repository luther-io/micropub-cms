import { Parser } from "htmlparser2";
import { marked } from "marked";
import type { PostRecord } from "../posts/types";

export class DeliveryError extends Error {}

const encoder = new TextEncoder();
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

export function shorten(text: string, limit: number, bytes = Infinity) {
  let count = 0;
  let end = 0;
  for (const { segment } of segmenter.segment(text)) {
    bytes -= encoder.encode(segment).length;
    if (++count > limit || bytes < 0) return text.slice(0, end).trimEnd() + "…";
    end += segment.length;
  }
  return text;
}

const blocks = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "div",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "p",
  "pre",
  "section",
  "td",
  "tr",
]);
const hidden = new Set(["script", "style", "template", "video"]);

function plainText(post: PostRecord) {
  const html =
    post.contentFormat === "html" ? post.content : marked.parse(post.content, { async: false });
  const parts: string[] = [];
  let depth = 0;
  new Parser({
    onopentag(name) {
      if (hidden.has(name)) depth++;
      if (!depth && blocks.has(name)) parts.push(" ");
    },
    onclosetag(name) {
      if (hidden.has(name)) depth--;
      if (!depth && blocks.has(name)) parts.push(" ");
    },
    ontext(text) {
      if (!depth) parts.push(text);
    },
  }).end(html);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export function socialContent(post: PostRecord) {
  const content = plainText(post) || post.summary?.trim() || "";
  const title = post.type === "article" || post.type === "video" ? post.title?.trim() : "";
  const body = title && content ? `${shorten(title, 99, 996)}\n\n${content}` : title || content;
  const target =
    post.type === "bookmark" ? post.bookmarkOf : post.type === "reply" ? post.inReplyTo : null;
  const links = target ? [target, post.canonicalUrl] : [post.canonicalUrl];
  return { body, links, target };
}
