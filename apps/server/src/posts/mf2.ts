import { BodyTooLargeError, readFormDataWithLimit } from "../body-limit";
import { parseHttpUrl } from "../http-url";
import {
  nextMonotonicTimestamp,
  type ContentFormat,
  type PhotoItem,
  type PostRecord,
  type PostStatus,
  type PostType,
  type PostVisibility,
  POST_VISIBILITIES,
  type UpdatePostInput,
  type VideoItem,
} from "./types";

export interface MicroformatsEntry {
  type: ["h-entry"];
  properties: Record<string, unknown[]>;
}

export function toMicroformatsEntry(post: PostRecord): MicroformatsEntry {
  const properties: Record<string, unknown[]> = {
    uid: [post.id],
    url: [post.canonicalUrl],
    published: [post.publishedAt],
    updated: [post.updatedAt],
    "post-status": [post.status],
    visibility: [post.visibility],
    "mp-slug": [post.slug],
  };

  if (post.syndication) properties.syndication = post.syndication;
  if (post.title) {
    properties.name = [post.title];
  }
  if (post.summary) {
    properties.summary = [post.summary];
  }
  if (post.content !== "") {
    properties.content = post.contentFormat === "html" ? [{ html: post.content }] : [post.content];
  }
  if (post.photos.length > 0) {
    properties.photo = post.photos.map((p) => (p.alt ? { value: p.value, alt: p.alt } : p.value));
  }
  if (post.videos.length > 0) {
    properties.video = post.videos.map((v) => (v.alt ? { value: v.value, alt: v.alt } : v.value));
  }
  if (post.bookmarkOf) {
    properties["bookmark-of"] = [post.bookmarkOf];
  }
  if (post.inReplyTo) {
    properties["in-reply-to"] = [post.inReplyTo];
  }
  if (post.tags.length > 0) {
    properties.category = [...post.tags];
  }

  return {
    type: ["h-entry"],
    properties,
  };
}

export function filterProperties(
  entry: MicroformatsEntry,
  requestedProps: string[],
): { properties: Record<string, unknown[]> } {
  const properties: Record<string, unknown[]> = {};
  for (const key of requestedProps) {
    if (Object.prototype.hasOwnProperty.call(entry.properties, key)) {
      properties[key] = entry.properties[key]!;
    }
  }
  return { properties };
}

export const MAX_MICROPUB_PHOTO_FILES = 10;
/** Request cap for multipart creates: 20 MB of photos plus a little multipart framing overhead. */
export const MAX_MICROPUB_MULTIPART_BYTES = 20 * 1024 * 1024 + 64 * 1024;

export class MicropubError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 413,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ParsedMicropubCreate {
  type: PostType;
  status: PostStatus;
  visibility: PostVisibility;
  mpSlug: string | null;
  mpDestination: string | null;
  title: string | null;
  summary: string | null;
  content: string;
  contentFormat: ContentFormat;
  photos: PhotoItem[];
  /** Multipart `photo` file parts still to be stored; each URL is inserted into `photos` at its `index`. */
  photoFiles: PendingPhotoFile[];
  videos: VideoItem[];
  bookmarkOf: string | null;
  inReplyTo: string | null;
  tags: string[];
  publishedAt: string;
}

export interface PendingPhotoFile {
  file: File;
  /** Index this photo takes in the Post's final photo list, in ascending order across files. */
  index: number;
  alt?: string;
}

/** A multipart `photo` file part and its position among all `photo` parts of the request. */
export interface PhotoFilePart {
  file: File;
  position: number;
}

export type MicropubPayload =
  | { kind: "create"; data: ParsedMicropubCreate }
  | { kind: "action"; action: string; raw: Record<string, unknown>; mpDestination: string | null };

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function firstString(values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

function assertHttpUrl(raw: string, fieldName: string): string {
  let validUrl: URL;
  try {
    validUrl = new URL(raw);
  } catch {
    throw new MicropubError(400, "invalid_request", `Invalid URL for ${fieldName}: ${raw}`);
  }
  if (!parseHttpUrl(validUrl.toString())) {
    throw new MicropubError(400, "invalid_request", `${fieldName} must use http:// or https://`);
  }
  return raw;
}

export function extractContentValue(values: unknown[]): {
  content: string;
  contentFormat: ContentFormat;
} {
  const first = values[0];
  if (typeof first === "string") {
    return { content: first, contentFormat: "markdown" };
  }
  if (first && typeof first === "object") {
    const obj = first as { html?: unknown; value?: unknown };
    if (typeof obj.html === "string") {
      return { content: obj.html, contentFormat: "html" };
    }
    if (typeof obj.value === "string") {
      return { content: obj.value, contentFormat: "markdown" };
    }
  }
  return { content: "", contentFormat: "markdown" };
}

export function extractPhotos(
  values: unknown[],
  photoAlts: unknown[] = [],
  fieldName: "photo" | "video" = "photo",
): PhotoItem[] {
  const photos: PhotoItem[] = [];
  values.forEach((entry, idx) => {
    if (typeof entry === "string" && entry.trim()) {
      const url = assertHttpUrl(entry.trim(), fieldName);
      const alt =
        typeof photoAlts[idx] === "string" && photoAlts[idx]!.trim()
          ? photoAlts[idx]!.trim()
          : undefined;
      photos.push(alt ? { value: url, alt } : { value: url });
    } else if (entry && typeof entry === "object") {
      const obj = entry as { value?: unknown; alt?: unknown };
      if (typeof obj.value === "string" && obj.value.trim()) {
        const url = assertHttpUrl(obj.value.trim(), fieldName);
        const alt = typeof obj.alt === "string" && obj.alt.trim() ? obj.alt.trim() : undefined;
        photos.push(alt ? { value: url, alt } : { value: url });
      }
    }
  });
  return photos;
}

export function extractVideos(values: unknown[]): VideoItem[] {
  return extractPhotos(values, [], "video");
}

const VIDEO_BLOCK = /<video\b([^>]*)>([\s\S]*?)<\/video>/gi;
const SRC = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

/**
 * Some clients put an uploaded video in the post body as a `<video>` tag. Take each one that
 * `isUploaded` recognizes out of the body, so it can be saved in the `video` property.
 */
export async function moveEmbeddedVideos(
  original: string,
  isUploaded: (url: string) => Promise<boolean>,
): Promise<{ content: string; videos: VideoItem[] }> {
  const videos: VideoItem[] = [];
  let content = original;
  for (const [block, attributes, children] of original.matchAll(VIDEO_BLOCK)) {
    const src = SRC.exec(attributes!) ?? SRC.exec(children!);
    const value = (src?.[1] ?? src?.[2])?.trim();
    if (!value || !/^https?:\/\//i.test(value) || !(await isUploaded(value))) continue;
    videos.push({ value });
    content = content.replace(block, "");
  }
  return { content: videos.length > 0 ? content.trim() : original, videos };
}

export function extractTags(values: unknown[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const val of values) {
    if (typeof val === "string") {
      const cleaned = val.trim();
      if (cleaned && !seen.has(cleaned)) {
        seen.add(cleaned);
        tags.push(cleaned);
      }
    }
  }
  return tags;
}

export function parseVisibility(raw: string | null): PostVisibility {
  const visibility = POST_VISIBILITIES.find((value) => value === raw);
  if (!visibility) {
    throw new MicropubError(400, "invalid_request", `Unsupported visibility: ${raw ?? ""}`);
  }
  return visibility;
}

function classifyAndValidateProperties(
  props: Record<string, unknown[]>,
  files: PhotoFilePart[] = [],
): ParsedMicropubCreate {
  const unsupportedProps = ["like-of", "repost-of", "rsvp"] as const;
  for (const prop of unsupportedProps) {
    if ((props[prop]?.length ?? 0) > 0) {
      throw new MicropubError(400, "invalid_request", `Unsupported post type property: ${prop}`);
    }
  }

  const bookmarkOfRaw = firstString(props["bookmark-of"] ?? []);
  const inReplyToRaw = firstString(props["in-reply-to"] ?? []);
  const bookmarkOf = bookmarkOfRaw ? assertHttpUrl(bookmarkOfRaw, "bookmark-of") : null;
  const inReplyTo = inReplyToRaw ? assertHttpUrl(inReplyToRaw, "in-reply-to") : null;

  const photoAlts = props["mp-photo-alt"] ?? [];
  // Photos keep the order they were sent in, and `mp-photo-alt` is positional across URL and
  // file photos alike. URL photos take the positions not used by a file part.
  const photoValues = props.photo ?? [];
  const filePositions = new Set(files.map((part) => part.position));
  const urlPositions: number[] = [];
  for (let position = 0; urlPositions.length < photoValues.length; position++) {
    if (!filePositions.has(position)) urlPositions.push(position);
  }
  const ordered: Array<{ position: number; photo?: PhotoItem; file?: File }> = [];
  photoValues.forEach((entry, idx) => {
    const position = urlPositions[idx]!;
    const [photo] = extractPhotos([entry], [photoAlts[position]]);
    if (photo) ordered.push({ position, photo });
  });
  for (const part of files) ordered.push({ position: part.position, file: part.file });
  ordered.sort((a, b) => a.position - b.position);

  const photos: PhotoItem[] = [];
  const photoFiles: PendingPhotoFile[] = [];
  ordered.forEach((entry, index) => {
    if (entry.photo) {
      photos.push(entry.photo);
      return;
    }
    const rawAlt = photoAlts[entry.position];
    const alt = typeof rawAlt === "string" && rawAlt.trim() ? rawAlt.trim() : undefined;
    const file = entry.file!;
    photoFiles.push(alt ? { file, index, alt } : { file, index });
  });
  const hasPhotos = photos.length > 0 || photoFiles.length > 0;
  const videos = extractVideos(props.video ?? []);
  const title = firstString(props.name ?? []);
  const summary = firstString(props.summary ?? []);
  const { content, contentFormat } = extractContentValue(props.content ?? []);
  const tags = extractTags(props.category ?? []);
  const mpSlug = firstString(props["mp-slug"] ?? []);
  const mpDestination = parseDestination(props["mp-destination"]);

  const rawStatus = firstString(props["post-status"] ?? []);
  let status: PostStatus = "published";
  if (rawStatus !== null) {
    if (rawStatus !== "published" && rawStatus !== "draft") {
      throw new MicropubError(400, "invalid_request", `Unsupported post-status: ${rawStatus}`);
    }
    status = rawStatus;
  }

  const visibility =
    props.visibility === undefined ? "public" : parseVisibility(firstString(props.visibility));

  const rawPublished = firstString(props.published ?? []);
  let publishedAt = new Date().toISOString();
  if (rawPublished !== null) {
    const parsedDate = new Date(rawPublished);
    if (Number.isNaN(parsedDate.valueOf())) {
      throw new MicropubError(
        400,
        "invalid_request",
        `Invalid published timestamp: ${rawPublished}`,
      );
    }
    publishedAt = parsedDate.toISOString();
  }

  let type: PostType;
  if (bookmarkOf) {
    type = "bookmark";
  } else if (inReplyTo) {
    type = "reply";
  } else if (videos.length > 0) {
    type = "video";
  } else if (hasPhotos) {
    type = "photo";
  } else if (title) {
    type = "article";
  } else {
    type = "note";
  }

  if (type === "note" && !content.trim() && !summary && !hasPhotos && !bookmarkOf && !inReplyTo) {
    throw new MicropubError(400, "invalid_request", "Post must include content or media");
  }

  return {
    type,
    status,
    visibility,
    mpSlug,
    mpDestination,
    title,
    summary,
    content,
    contentFormat,
    photos,
    photoFiles,
    videos,
    bookmarkOf,
    inReplyTo,
    tags,
    publishedAt,
  };
}

// An explicitly empty or conflicting field must never become an omitted destination.
function parseDestination(...fields: unknown[]): string | null {
  let destination: string | null = null;
  for (const field of fields) {
    if (field === undefined) continue;
    const values = Array.isArray(field) ? field : [field];
    const value = values[0];
    if (
      typeof value !== "string" ||
      !value ||
      values.some((v) => v !== value) ||
      (destination !== null && value !== destination)
    ) {
      throw new MicropubError(400, "invalid_request", "Expected one mp-destination UID");
    }
    destination = value;
  }
  return destination;
}

function normalizeFormPairs(entries: Iterable<[string, unknown]>): {
  action: string | null;
  mpDestination: string | null;
  raw: Record<string, unknown>;
  props: Record<string, unknown[]>;
} {
  const props: Record<string, unknown[]> = {};
  const raw: Record<string, unknown> = {};
  let action: string | null = null;

  for (const [rawKey, value] of entries) {
    if (typeof value !== "string") continue;
    const key = rawKey.endsWith("[]") ? rawKey.slice(0, -2) : rawKey;
    if (key === "access_token" || key === "h") continue;
    if (key === "action") {
      action = value.trim();
      raw.action = action;
      continue;
    }
    if (key === "url") {
      raw.url = value.trim();
      continue;
    }
    props[key] ??= [];
    props[key]!.push(value);
  }

  return { action, mpDestination: parseDestination(props["mp-destination"]), raw, props };
}

/** Without `acceptsVideo`, `video` is ignored like any property the server doesn't support. */
export async function parseMicropubPostRequest(
  req: Request,
  acceptsVideo: boolean,
): Promise<MicropubPayload> {
  const classify = (props: Record<string, unknown[]>, files?: PhotoFilePart[]) => {
    if (!acceptsVideo) delete props.video;
    return classifyAndValidateProperties(props, files);
  };
  const contentType = (req.headers.get("Content-Type") ?? "").toLowerCase();

  if (contentType.includes("application/json")) {
    let parsed: unknown;
    try {
      parsed = await req.json();
    } catch {
      throw new MicropubError(400, "invalid_request", "Malformed JSON request body");
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new MicropubError(400, "invalid_request", "Expected a JSON object");
    }

    const json = parsed as Record<string, unknown>;

    const rawProps = (json.properties ?? {}) as Record<string, unknown>;
    if (!rawProps || typeof rawProps !== "object" || Array.isArray(rawProps)) {
      throw new MicropubError(400, "invalid_request", "Expected microformats2 properties object");
    }

    const mpDestination = parseDestination(
      json["mp-destination"],
      rawProps["mp-destination"],
      json["mp-destination[]"],
      rawProps["mp-destination[]"],
    );
    if (typeof json.action === "string") {
      return { kind: "action", action: json.action.trim(), raw: json, mpDestination };
    }
    const normalizedProps: Record<string, unknown[]> = {};
    for (const [k, v] of Object.entries(rawProps)) {
      normalizedProps[k] = asArray(v);
    }

    if (mpDestination !== null) normalizedProps["mp-destination"] = [mpDestination];

    return { kind: "create", data: classify(normalizedProps) };
  }

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(await req.text());
    const { action, mpDestination, raw, props } = normalizeFormPairs(params.entries());
    if (action) {
      return { kind: "action", action, raw, mpDestination };
    }
    return { kind: "create", data: classify(props) };
  }

  if (contentType.includes("multipart/form-data")) {
    const declaredLength = Number.parseInt(req.headers.get("Content-Length") ?? "", 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MICROPUB_MULTIPART_BYTES) {
      throw new MicropubError(
        413,
        "invalid_request",
        "Multipart upload exceeds the 20 MB request limit",
      );
    }

    let formData: FormData;
    try {
      // Count bytes as they are read: Content-Length is optional and cannot be trusted alone.
      formData = await readFormDataWithLimit(req, MAX_MICROPUB_MULTIPART_BYTES);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        throw new MicropubError(
          413,
          "invalid_request",
          "Multipart upload exceeds the 20 MB request limit",
        );
      }
      throw new MicropubError(400, "invalid_request", "Malformed multipart request body");
    }
    const textPairs: Array<[string, string]> = [];
    const photoFiles: PhotoFilePart[] = [];
    let photoPosition = 0;
    for (const [rawKey, value] of formData.entries()) {
      const key = rawKey.endsWith("[]") ? rawKey.slice(0, -2) : rawKey;
      if (typeof value === "string") {
        textPairs.push([rawKey, value]);
        if (key === "photo") photoPosition++;
        continue;
      }
      // Browsers submit an empty unnamed part for a file input left blank.
      if (key !== "mp-destination" && value.size === 0 && !value.name) continue;
      if (key !== "photo") {
        throw new MicropubError(
          400,
          "invalid_request",
          `Unsupported file upload property: ${key} (only photo is supported)`,
        );
      }
      photoFiles.push({ file: value, position: photoPosition++ });
      if (photoFiles.length > MAX_MICROPUB_PHOTO_FILES) {
        throw new MicropubError(
          400,
          "invalid_request",
          `At most ${MAX_MICROPUB_PHOTO_FILES} photo uploads are allowed per post`,
        );
      }
    }
    const { action, mpDestination, raw, props } = normalizeFormPairs(textPairs);
    if (action) {
      return { kind: "action", action, raw, mpDestination };
    }
    return { kind: "create", data: classify(props, photoFiles) };
  }

  throw new MicropubError(
    400,
    "invalid_request",
    `Unsupported Content-Type: ${contentType || "none"}`,
  );
}

function normalizeUpdateSection(raw: unknown, sectionName: string): Record<string, unknown[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new MicropubError(400, "invalid_request", `Expected object for update.${sectionName}`);
  }
  const normalized: Record<string, unknown[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    normalized[key] = asArray(val);
  }
  return normalized;
}

/** The URLs of `photo` or `video` values, given as strings or `{ value }` objects. */
function mediaUrls(values: unknown[]): Set<string> {
  return new Set(
    values.map((v) =>
      typeof v === "string"
        ? v.trim()
        : v &&
            typeof v === "object" &&
            "value" in v &&
            typeof (v as { value?: unknown }).value === "string"
          ? (v as { value: string }).value.trim()
          : "",
    ),
  );
}

export function applyMicropubUpdate(
  post: PostRecord,
  raw: Record<string, unknown>,
): UpdatePostInput {
  const patch: UpdatePostInput = {
    updatedAt: nextMonotonicTimestamp(post.updatedAt),
  };

  let currentTags = [...post.tags];
  let currentPhotos = [...post.photos];
  let currentVideos = [...post.videos];

  if (raw.replace !== undefined) {
    const replace = normalizeUpdateSection(raw.replace, "replace");
    if (replace.name !== undefined) {
      patch.title = firstString(replace.name);
    }
    if (replace.summary !== undefined) {
      patch.summary = firstString(replace.summary);
    }
    if (replace.content !== undefined) {
      const { content, contentFormat } = extractContentValue(replace.content);
      patch.content = content;
      patch.contentFormat = contentFormat;
    }
    if (replace.category !== undefined) {
      currentTags = extractTags(replace.category);
      patch.tags = currentTags;
    }
    if (replace.photo !== undefined) {
      currentPhotos = extractPhotos(replace.photo, replace["mp-photo-alt"] ?? []);
      patch.photos = currentPhotos;
    }
    if (replace.video !== undefined) {
      currentVideos = extractVideos(replace.video);
      patch.videos = currentVideos;
    }
    if (replace["bookmark-of"] !== undefined) {
      const val = firstString(replace["bookmark-of"]);
      patch.bookmarkOf = val ? assertHttpUrl(val, "bookmark-of") : null;
    }
    if (replace["in-reply-to"] !== undefined) {
      const val = firstString(replace["in-reply-to"]);
      patch.inReplyTo = val ? assertHttpUrl(val, "in-reply-to") : null;
    }
    if (replace["post-status"] !== undefined) {
      const status = firstString(replace["post-status"]);
      if (status !== "published" && status !== "draft") {
        throw new MicropubError(400, "invalid_request", `Unsupported post-status: ${status ?? ""}`);
      }
      patch.status = status;
    }
    if (replace.visibility !== undefined) {
      patch.visibility = parseVisibility(firstString(replace.visibility));
    }
    if (replace.published !== undefined) {
      const rawDate = firstString(replace.published);
      if (rawDate) {
        const parsed = new Date(rawDate);
        if (Number.isNaN(parsed.valueOf())) {
          throw new MicropubError(
            400,
            "invalid_request",
            `Invalid published timestamp: ${rawDate}`,
          );
        }
        patch.publishedAt = parsed.toISOString();
      }
    }
  }

  if (raw.add !== undefined) {
    const add = normalizeUpdateSection(raw.add, "add");
    if (add.category !== undefined) {
      const seen = new Set(currentTags);
      for (const tag of extractTags(add.category)) {
        if (!seen.has(tag)) {
          seen.add(tag);
          currentTags.push(tag);
        }
      }
      patch.tags = currentTags;
    }
    if (add.photo !== undefined) {
      const existingUrls = new Set(currentPhotos.map((p) => p.value));
      for (const photo of extractPhotos(add.photo, add["mp-photo-alt"] ?? [])) {
        if (!existingUrls.has(photo.value)) {
          existingUrls.add(photo.value);
          currentPhotos.push(photo);
        }
      }
      patch.photos = currentPhotos;
    }
    if (add.video !== undefined) {
      const existingUrls = new Set(currentVideos.map((v) => v.value));
      for (const video of extractVideos(add.video)) {
        if (!existingUrls.has(video.value)) {
          existingUrls.add(video.value);
          currentVideos.push(video);
        }
      }
      patch.videos = currentVideos;
    }
  }

  if (raw.delete !== undefined) {
    if (Array.isArray(raw.delete)) {
      for (const item of raw.delete) {
        if (typeof item !== "string") continue;
        switch (item) {
          case "name":
            patch.title = null;
            break;
          case "summary":
            patch.summary = null;
            break;
          case "content":
            patch.content = "";
            break;
          case "category":
            currentTags = [];
            patch.tags = [];
            break;
          case "photo":
            currentPhotos = [];
            patch.photos = [];
            break;
          case "video":
            currentVideos = [];
            patch.videos = [];
            break;
          case "bookmark-of":
            patch.bookmarkOf = null;
            break;
          case "in-reply-to":
            patch.inReplyTo = null;
            break;
        }
      }
    } else {
      const del = normalizeUpdateSection(raw.delete, "delete");
      if (del.category !== undefined) {
        const toRemove = new Set(extractTags(del.category));
        currentTags = currentTags.filter((t) => !toRemove.has(t));
        patch.tags = currentTags;
      }
      if (del.photo !== undefined) {
        const toRemoveUrls = mediaUrls(del.photo);
        currentPhotos = currentPhotos.filter((p) => !toRemoveUrls.has(p.value));
        patch.photos = currentPhotos;
      }
      if (del.video !== undefined) {
        const toRemoveUrls = mediaUrls(del.video);
        currentVideos = currentVideos.filter((v) => !toRemoveUrls.has(v.value));
        patch.videos = currentVideos;
      }
    }
  }

  return patch;
}
