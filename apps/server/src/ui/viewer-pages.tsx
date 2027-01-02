import type { Child } from "hono/jsx";
import { indicator, type Results } from "../ferryman/results";
import type { MediaExif } from "../media/exif";
import type { MediaLocation } from "../media/location";
import { DISPLAY_VARIANT_TIERS } from "../media/image-processor";
import type { MediaVideo } from "../media/media-repo";
import type { PublicMediaVariants } from "../media/media-service";
import type { MediaRights, MediaRightsField } from "../media/rights";
import type { PostVideoState } from "../media/video";
import type { MediaUsage } from "../routes/post-actions";
import { isOnSite, type PostRecord } from "../posts/types";
import type { SiteRecord } from "../sites/site-repo";
import {
  AdminDialog,
  Breadcrumb,
  ConfirmDialog,
  ConfirmTriggerButton,
  DialogClose,
  PageShell,
  renderDocument,
} from "./components";
import type { NoticeBanner } from "./notices";

/** Page position for a read-only viewer list. */
export interface ViewerPaging {
  page: number;
  totalPages: number;
  total: number;
}

/** A Media Asset with its resolved public URL, variants, and EXIF ready to display. */
export interface MediaAssetView {
  id: string;
  url: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  width: number | null;
  height: number | null;
  variants: PublicMediaVariants;
  exif: MediaExif | null;
  location: MediaLocation | null;
  rights: MediaRights | null;
  video: MediaVideo | null;
}

const POST_TYPE_LABELS: Record<PostRecord["type"], string> = {
  article: "Article",
  note: "Note",
  photo: "Photo",
  bookmark: "Bookmark",
  reply: "Reply",
  video: "Video",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Title for a Post, falling back to the start of its content for untitled types. */
function postHeading(post: PostRecord): string {
  if (post.title) return post.title;
  const source =
    post.summary ??
    (post.contentFormat === "html"
      ? post.content.replace(/<[^>]*(?:>|$)/g, (tag) => (tag.endsWith(">") ? " " : tag))
      : post.content);
  const text = source.replace(/\s+/g, " ").trim();
  if (!text) return `Untitled ${POST_TYPE_LABELS[post.type].toLowerCase()}`;
  return text.length > 90 ? `${text.slice(0, 90)}…` : text;
}

function PostStatusTag({ post }: { post: PostRecord }) {
  if (post.deletedAt) return <span class="tag tag-danger">Deleted</span>;
  return (
    <>
      {post.status === "draft" && <span class="tag">Draft</span>}
      {isOnSite(post) && <span class="tag tag-success">Published</span>}
      {post.visibility === "unlisted" && <span class="tag">Unlisted</span>}
      {post.visibility === "private" && <span class="tag">Private</span>}
    </>
  );
}

/** A player for a video that is ready, otherwise its conversion status. */
function VideoPreview({
  url,
  poster,
  label,
  video,
}: {
  url: string;
  poster?: string;
  label: string;
  video?: Pick<MediaVideo, "status" | "error">;
}) {
  if (video?.status === "processing") return <p>Converting. Reload this page to check on it.</p>;
  if (video?.status === "failed") return <p class="field-error">{video.error}</p>;
  return (
    // Uploads have no caption files.
    // oxlint-disable-next-line jsx-a11y/media-has-caption
    <video
      class="preview-image"
      src={url}
      poster={poster}
      aria-label={label}
      preload={poster ? "none" : "metadata"}
      controls
      playsinline
    ></video>
  );
}

function RetryConversion({
  site,
  id,
  attempt,
  page = 1,
  csrfToken,
}: {
  site: SiteRecord;
  id: string;
  attempt: number;
  page?: number;
  csrfToken: string;
}) {
  return (
    <form method="post" action={`${siteViewerPath(site.slug, "media")}${id}/convert/`}>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="site_id" value={site.id} />
      <input type="hidden" name="attempt" value={attempt} />
      <input type="hidden" name="page" value={page} />
      <button type="submit" class="btn btn-secondary">
        Retry Conversion
      </button>
    </form>
  );
}

function RelativeTime({ iso }: { iso: string }) {
  return (
    <time data-relative="" datetime={iso} title={iso}>
      {iso}
    </time>
  );
}

/** Section of a Site's admin sub-pages. */
export type SiteSection = "posts" | "media" | "tokens" | "edit";

/** Admin path of a Site's sub-page section, keyed by handle with a trailing slash. */
export function siteViewerPath(handle: string, section?: SiteSection): string {
  const base = `/admin/sites/${encodeURIComponent(handle)}/`;
  return section ? `${base}${section}/` : base;
}

/** The lists on the Posts page. A Post is always in exactly one. */
export type PostList = "published" | "private" | "drafts" | "deleted";

const POST_LISTS: ReadonlyArray<{ key: PostList; label: string }> = [
  { key: "published", label: "Published" },
  { key: "private", label: "Private" },
  { key: "drafts", label: "Drafts" },
  { key: "deleted", label: "Deleted" },
];

/** Path of one page of a list. The first page is the list itself. */
export const pagePath = (listPath: string, page: number) =>
  page > 1 ? `${listPath}page/${page}/` : listPath;

/** Admin path of a list of Posts. Published Posts are the default, so they have no segment. */
export function postListPath(handle: string, list: PostList): string {
  const posts = siteViewerPath(handle, "posts");
  return list === "published" ? posts : `${posts}${list}/`;
}

export const postListOf = (post: PostRecord): PostList =>
  post.deletedAt
    ? "deleted"
    : post.status === "draft"
      ? "drafts"
      : post.visibility === "private"
        ? "private"
        : "published";

export function postDetailPath(handle: string, post: Pick<PostRecord, "type" | "slug">): string {
  return `${siteViewerPath(handle, "posts")}${post.type}/${encodeURIComponent(post.slug)}/`;
}

const SITE_SECTIONS: ReadonlyArray<{ key: SiteSection; label: string }> = [
  { key: "posts", label: "Posts" },
  { key: "media", label: "Media" },
  { key: "tokens", label: "Tokens" },
  { key: "edit", label: "Details" },
];

/** Breadcrumb, section tabs, and heading shared by a Site's sub-pages. */
export function SiteViewerHeader({
  site,
  active,
  subtitle,
  heading,
  parentHref,
}: {
  site: SiteRecord;
  active: SiteSection;
  subtitle?: Child;
  heading: string;
  /** Set on a page below the section: the list page to return to. */
  parentHref?: string;
}) {
  const section = SITE_SECTIONS.find(({ key }) => key === active)!;
  return (
    <div class="page-header">
      <div class="page-header-row">
        <Breadcrumb
          items={[
            { label: "Sites", href: "/admin/sites" },
            { label: site.name, href: siteViewerPath(site.slug, "posts") },
            ...(parentHref === undefined
              ? [{ label: section.label }]
              : [{ label: section.label, href: parentHref }, { label: heading }]),
          ]}
        />
        <nav class="filter-bar" aria-label="Site sections">
          {SITE_SECTIONS.map(({ key, label }) => (
            <a
              key={key}
              href={siteViewerPath(site.slug, key)}
              class="filter-pill"
              aria-current={key !== active ? undefined : parentHref === undefined ? "page" : "true"}
            >
              {label}
            </a>
          ))}
        </nav>
      </div>
      <h1>{heading}</h1>
      {subtitle && <div class="subtitle">{subtitle}</div>}
    </div>
  );
}

function Pager({
  paging,
  basePath,
  noun,
}: {
  paging: ViewerPaging;
  basePath: string;
  noun: string;
}) {
  const href = (page: number) => pagePath(basePath, page);
  return (
    <div class="panel-footer pager">
      <span class="muted">
        Page {paging.page} of {paging.totalPages} · {paging.total} {noun}
      </span>
      <div class="actions">
        {paging.page > 1 && (
          <a class="btn btn-sm btn-secondary" href={href(paging.page - 1)} rel="prev">
            Newer
          </a>
        )}
        {paging.page < paging.totalPages && (
          <a class="btn btn-sm btn-secondary" href={href(paging.page + 1)} rel="next">
            Older
          </a>
        )}
      </div>
    </div>
  );
}

export interface AdminPostsPageProps {
  sharing?: Map<string, Results>;
  site: SiteRecord;
  posts: readonly PostRecord[];
  list: PostList;
  paging: ViewerPaging;
  csrfToken: string;
  showSettings?: boolean;
}

/** A Site's published, draft or deleted Posts, newest first. */
export function AdminPostsPage({
  sharing,
  site,
  posts,
  list,
  paging,
  csrfToken,
  showSettings = false,
}: AdminPostsPageProps) {
  return (
    <PageShell
      title={`Posts — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <SiteViewerHeader
        site={site}
        active="posts"
        heading="Posts"
        subtitle="Create and edit posts from your Micropub client."
      />

      <div class="page-header-row token-toolbar">
        <nav class="filter-bar" aria-label="Post status filter">
          {POST_LISTS.map(({ key, label }) => (
            <a
              key={key}
              href={postListPath(site.slug, key)}
              class="filter-pill"
              aria-current={key === list ? "page" : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
      </div>

      <section class="panel" aria-labelledby="posts-heading">
        <div class="panel-header">
          <h2 id="posts-heading">Posts</h2>
        </div>
        {posts.length === 0 ? (
          <p class="empty-state">{list === "drafts" ? "No drafts." : `No ${list} posts.`}</p>
        ) : (
          <div class="token-list">
            {posts.map((post) => {
              const details = postDetailPath(site.slug, post);
              const delivery = sharing?.get(post.id);
              return (
                <article key={post.id} class="token-item">
                  <div class="token-item-main">
                    <div class="token-title-row">
                      <span class="tag tag-accent">{POST_TYPE_LABELS[post.type]}</span>
                      <a class="viewer-title" href={details}>
                        {postHeading(post)}
                      </a>
                      <PostStatusTag post={post} />
                      {delivery && <span class="tag">{indicator(delivery)}</span>}
                    </div>
                    <div class="token-meta-row">
                      <span>
                        Published: <RelativeTime iso={post.publishedAt} />
                      </span>
                      {post.photos.length > 0 && (
                        <span>
                          {post.photos.length} {post.photos.length === 1 ? "photo" : "photos"}
                        </span>
                      )}
                      {post.videos.length > 0 && (
                        <span>
                          {post.videos.length} {post.videos.length === 1 ? "video" : "videos"}
                        </span>
                      )}
                    </div>
                    <div class="token-meta-row muted">
                      <a
                        class="viewer-url"
                        href={post.canonicalUrl}
                        rel="noopener noreferrer"
                        translate="no"
                      >
                        {post.canonicalUrl}
                      </a>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {paging.total > 0 && (
          <Pager paging={paging} basePath={postListPath(site.slug, list)} noun="posts" />
        )}
      </section>
    </PageShell>
  );
}

export function renderAdminPostsPage(props: AdminPostsPageProps): string {
  return renderDocument(<AdminPostsPage {...props} />);
}

/** Props for the Post Details page. */
export interface AdminPostDetailPageProps {
  sharing?: Results;
  publication?: import("../publication/publication").Publication | null;
  /** Conversion status of the post's uploaded videos. */
  videoStates?: PostVideoState[];
  site: SiteRecord;
  post: PostRecord;
  /** The Posts page to return to. */
  listHref: string;
  notice?: NoticeBanner | null;
  csrfToken: string;
  showSettings?: boolean;
}

function PropertyRow({ label, children }: { label: string; children?: unknown }) {
  return (
    <div class="kv-row">
      <dt class="kv-label">{label}</dt>
      <dd class="kv-value">{children}</dd>
    </div>
  );
}

function ExternalLink({ href }: { href: string }) {
  return (
    <a class="viewer-url" href={href} rel="noopener noreferrer" translate="no">
      {href}
    </a>
  );
}

/** One Post: stored properties, photos, and raw source, with delete and restore. */
export function AdminPostDetailPage({
  sharing,
  publication,
  videoStates = [],
  site,
  post,
  listHref,
  notice = null,
  csrfToken,
  showSettings = false,
}: AdminPostDetailPageProps) {
  const action = postDetailPath(site.slug, post);
  const hiddenFields = {
    site_id: site.id,
    post_id: post.id,
  };
  return (
    <PageShell
      title={`${postHeading(post)} — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <SiteViewerHeader
        site={site}
        active="posts"
        heading={postHeading(post)}
        parentHref={listHref}
      />
      <div class="viewer-toolbar">
        <div class="token-title-row">
          <span class="tag tag-accent">{POST_TYPE_LABELS[post.type]}</span>
          <PostStatusTag post={post} />
        </div>
        {post.deletedAt ? (
          <form method="post" action={`${action}restore/`}>
            <input type="hidden" name="csrf_token" value={csrfToken} />
            {Object.entries(hiddenFields).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <button type="submit" class="btn btn-secondary">
              Restore post
            </button>
          </form>
        ) : (
          <ConfirmTriggerButton
            dialogId="delete-post"
            label="Delete post"
            className="btn btn-quiet-danger"
          />
        )}
      </div>
      {!post.deletedAt && (
        <ConfirmDialog
          id="delete-post"
          title="Delete this post?"
          description={`${isOnSite(post) ? "It leaves your site at the next build. " : ""}You can restore it later. Its photos and videos stay in Media.`}
          action={`${action}delete/`}
          csrfToken={csrfToken}
          confirmLabel="Delete post"
          hiddenFields={hiddenFields}
        />
      )}

      {sharing && (
        <section class="panel" aria-label="Crossposting">
          <div class="panel-header">
            <h2>
              Ferryman · {sharing.dryRun ? "Dry run" : "Live"} · {indicator(sharing)}
            </h2>
          </div>
          <div class="panel-body stack-sm">
            {sharing.networks.map((result) => (
              <div class="token-meta-row">
                <strong>{result.network === "TWITTER" ? "X" : result.network}</strong>
                <span>
                  {
                    {
                      preview: "Preview only",
                      published: "Published",
                      failed: "Failed",
                      uncertain: "Uncertain",
                      waiting: "Waiting",
                      sending: "Sending",
                      cancelled: "Cancelled",
                    }[result.status]
                  }
                </span>
                {result.url && (
                  <a href={result.url} rel="noreferrer">
                    View post
                  </a>
                )}
                {result.error && <span>{result.error}</span>}
                {result.retryId && (
                  <form method="post" action={`${action}retry-sharing/`}>
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <input type="hidden" name="post_id" value={post.id} />
                    <input type="hidden" name="retry_id" value={result.retryId} />
                    <button type="submit" class="btn btn-secondary">
                      Retry {result.network === "TWITTER" ? "X" : result.network}
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      {publication && sharing?.website !== "skipped" && (
        <section class="panel" aria-label="Publication">
          <div class="panel-header">
            <h2>Publication</h2>
          </div>
          <div class="panel-body stack-sm">
            <p>
              {
                {
                  waiting: "Waiting for public permalink",
                  ready: "Public permalink confirmed",
                  failed: "Failed",
                }[publication.status]
              }{" "}
              · <RelativeTime iso={publication.updated_at} />
            </p>
            {publication.error && <p>{publication.error}</p>}
            {publication.status === "failed" && !post.deletedAt && isOnSite(post) && (
              <form method="post" action={`${action}retry/`}>
                <input type="hidden" name="csrf_token" value={csrfToken} />
                {Object.entries(hiddenFields).map(([name, value]) => (
                  <input key={name} type="hidden" name={name} value={value} />
                ))}
                <input type="hidden" name="attempt" value={publication.attempt} />
                <button type="submit" class="btn btn-secondary">
                  Retry Publication
                </button>
              </form>
            )}
          </div>
        </section>
      )}
      <section class="panel" aria-labelledby="post-properties-heading">
        <div class="panel-header">
          <h2 id="post-properties-heading">Properties</h2>
        </div>
        <dl class="kv-list">
          <PropertyRow label="Site">{site.name}</PropertyRow>
          <PropertyRow label="Permanent link">
            <ExternalLink href={post.canonicalUrl} />
          </PropertyRow>
          {post.syndication && (
            <PropertyRow label="Shared to">
              {post.syndication.map((url) => (
                <ExternalLink key={url} href={url} />
              ))}
            </PropertyRow>
          )}
          <PropertyRow label="Slug">
            <code translate="no">{post.slug}</code>
          </PropertyRow>
          {post.title && <PropertyRow label="Title">{post.title}</PropertyRow>}
          {post.summary && <PropertyRow label="Summary">{post.summary}</PropertyRow>}
          <PropertyRow label="Published">
            <RelativeTime iso={post.publishedAt} />
          </PropertyRow>
          <PropertyRow label="Updated">
            <RelativeTime iso={post.updatedAt} />
          </PropertyRow>
          {post.deletedAt && (
            <PropertyRow label="Deleted">
              <RelativeTime iso={post.deletedAt} />
            </PropertyRow>
          )}
          {post.bookmarkOf && (
            <PropertyRow label="Bookmark of">
              <ExternalLink href={post.bookmarkOf} />
            </PropertyRow>
          )}
          {post.inReplyTo && (
            <PropertyRow label="In reply to">
              <ExternalLink href={post.inReplyTo} />
            </PropertyRow>
          )}
          <PropertyRow label="Tags">
            {post.tags.length === 0 ? (
              <span class="muted">None</span>
            ) : (
              <span class="tag-row">
                {post.tags.map((tag) => (
                  <span key={tag} class="tag">
                    {tag}
                  </span>
                ))}
              </span>
            )}
          </PropertyRow>
        </dl>
      </section>

      {post.photos.length > 0 && (
        <section class="panel" aria-labelledby="post-photos-heading">
          <div class="panel-header">
            <h2 id="post-photos-heading">Photos</h2>
          </div>
          <div class="photo-grid">
            {post.photos.map((photo) => (
              <figure key={photo.value} class="media-card">
                <a class="media-thumb" href={photo.value} rel="noopener noreferrer">
                  <img
                    src={photo.value}
                    alt={photo.alt ?? ""}
                    loading="lazy"
                    referrerpolicy="no-referrer"
                  />
                </a>
                <figcaption>
                  <span>{photo.alt ? `Alt: ${photo.alt}` : "No alt text"}</span>
                  <ExternalLink href={photo.value} />
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {post.videos.length > 0 && (
        <section class="panel" aria-labelledby="post-videos-heading">
          <div class="panel-header">
            <h2 id="post-videos-heading">Videos</h2>
          </div>
          <div class="panel-body stack-sm">
            {post.videos.map((video) => {
              const state = videoStates.find(({ url }) => url === video.value);
              return (
                <figure key={video.value} class="stack-sm">
                  <VideoPreview url={video.value} label={video.alt ?? "Video"} video={state} />
                  {state?.status === "failed" && (
                    <RetryConversion
                      site={site}
                      id={state.id}
                      attempt={state.attempt}
                      csrfToken={csrfToken}
                    />
                  )}
                  <figcaption class="stack-sm">
                    <p>{video.alt ? `Alt: ${video.alt}` : "No alt text"}</p>
                    <ExternalLink href={video.value} />
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      )}

      <section class="panel" aria-labelledby="post-source-heading">
        <div class="panel-header">
          <h2 id="post-source-heading">
            Source ({post.contentFormat === "html" ? "HTML" : "Markdown"})
          </h2>
        </div>
        {post.content === "" ? (
          <p class="empty-state">This post has no content.</p>
        ) : (
          <pre
            class="source-block"
            translate="no"
            // The block scrolls, so it must be keyboard focusable to be scrollable without a mouse.
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabindex={0}
            aria-labelledby="post-source-heading"
          >
            <code>{post.content}</code>
          </pre>
        )}
      </section>
    </PageShell>
  );
}

export function renderAdminPostDetailPage(props: AdminPostDetailPageProps): string {
  return renderDocument(<AdminPostDetailPage {...props} />);
}

/** A rejected copyright form, kept so the owner can correct it. */
export interface MediaRightsForm {
  assetId: string;
  values: Record<MediaRightsField, string>;
  invalid: readonly MediaRightsField[];
}

const RIGHTS_FIELDS = [
  { field: "creator", name: "creator", label: "Creator" },
  { field: "copyrightNotice", name: "copyright_notice", label: "Copyright notice" },
  { field: "licenseUrl", name: "license_url", label: "License URL", url: true },
  { field: "sourceUrl", name: "source_url", label: "Source URL", url: true },
] as const;

function MediaRightsSection({
  asset,
  action,
  siteId,
  csrfToken,
  page,
  form,
}: {
  asset: MediaAssetView;
  action: string;
  siteId: string;
  csrfToken: string;
  page: number;
  form?: MediaRightsForm;
}) {
  return (
    <form class="stack-sm" method="post" action={action}>
      <h3>Copyright and license</h3>
      <p class="field-hint">
        {asset.rights
          ? "Clear every field to use the Site owner's default."
          : "Nothing saved. The Site owner's default applies."}
      </p>
      <input type="hidden" name="csrf_token" value={csrfToken} />
      <input type="hidden" name="site_id" value={siteId} />
      <input type="hidden" name="page" value={page} />
      {RIGHTS_FIELDS.map(({ field, name, label, ...rest }) => {
        const id = `rights-${asset.id}-${name}`;
        const isUrl = "url" in rest;
        const invalid = form?.invalid.includes(field);
        return (
          <div class="field" key={field}>
            <label for={id}>{label}</label>
            <input
              id={id}
              name={name}
              type={isUrl ? "url" : "text"}
              maxlength={isUrl ? 2048 : 500}
              value={form ? form.values[field] : (asset.rights?.[field] ?? "")}
              autocomplete="off"
              // The reopened dialog starts at the photo, which can push the error out of view.
              // oxlint-disable-next-line jsx-a11y/no-autofocus
              autofocus={form?.invalid[0] === field}
              aria-invalid={invalid ? "true" : undefined}
              aria-describedby={invalid ? `${id}-error` : undefined}
            />
            {invalid && (
              <p id={`${id}-error`} class="field-error">
                {isUrl
                  ? "Enter a full URL starting with http:// or https://."
                  : "Use 500 characters or fewer."}
              </p>
            )}
          </div>
        );
      })}
      <div class="actions">
        <button type="submit" class="btn btn-primary">
          Save details
        </button>
      </div>
    </form>
  );
}

/** Props for the `/admin/sites/:id/media` library. */
export interface AdminMediaPageProps {
  site: SiteRecord;
  locationBackfill?: { after: number; partial: boolean };
  assets: readonly MediaAssetView[];
  rightsForm?: MediaRightsForm;
  paging: ViewerPaging;
  csrfToken: string;
  notice?: NoticeBanner | null;
  showSettings?: boolean;
}

function formatCameraExifSummary(exif: MediaExif | null): string | null {
  if (!exif) return null;
  const make = exif.make?.trim();
  const model = exif.model?.trim();
  const camera =
    make && model
      ? model.toLowerCase().startsWith(make.toLowerCase())
        ? model
        : `${make} ${model}`
      : (model ?? make);
  const parts = [
    camera,
    exif.lens,
    exif.focalLengthMm !== undefined ? `${exif.focalLengthMm} mm` : undefined,
    exif.aperture !== undefined ? `ƒ/${exif.aperture}` : undefined,
    exif.shutterSpeed ? `${exif.shutterSpeed} s` : undefined,
    exif.iso !== undefined ? `ISO ${exif.iso}` : undefined,
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(" · ") : null;
}

function formatCaptureWallClock(exif: MediaExif | null): string | null {
  if (!exif?.capturedAt) return null;
  const display = exif.capturedAt.replace("T", " ").replace(/:00$/, "");
  const suffix = exif.tzOffset ? ` (${exif.tzOffset})` : " (camera time)";
  return `Captured: ${display}${suffix}`;
}

/** Thumbnail grid of a Site's Media Assets, newest first. */
export function AdminMediaPage({
  site,
  locationBackfill,
  assets,
  rightsForm,
  paging,
  csrfToken,
  notice = null,
  showSettings = false,
}: AdminMediaPageProps) {
  const basePath = siteViewerPath(site.slug, "media");
  return (
    <PageShell
      title={`Media — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <SiteViewerHeader
        site={site}
        active="media"
        heading="Media"
        subtitle="Upload photos and videos from your Micropub client."
      />

      <section class="panel" aria-labelledby="media-heading">
        <div class="panel-header">
          <h2 id="media-heading">Media</h2>
          {paging.total > 0 && (
            <div class="actions">
              <form
                method="post"
                action={`${basePath}backfill/`}
                data-backfill="media"
                data-total={paging.total}
              >
                <input type="hidden" name="csrf_token" value={csrfToken} />
                <input type="hidden" name="site_id" value={site.id} />
                <input type="hidden" name="after" value="" />
                <button
                  type="submit"
                  class="btn btn-sm btn-secondary"
                  aria-describedby="backfill-status"
                  autocomplete="off"
                >
                  Backfill WebP &amp; EXIF
                </button>
              </form>
              {locationBackfill && (
                <form
                  method="post"
                  action={`${basePath}backfill-locations/`}
                  data-backfill="locations"
                >
                  <input type="hidden" name="csrf_token" value={csrfToken} />
                  <input type="hidden" name="site_id" value={site.id} />
                  <input type="hidden" name="after" value={locationBackfill.after} />
                  <input
                    type="hidden"
                    name="partial"
                    value={locationBackfill.partial ? "1" : "0"}
                  />
                  <button
                    type="submit"
                    class="btn btn-sm btn-secondary"
                    aria-describedby="backfill-status"
                    autocomplete="off"
                  >
                    {locationBackfill.after ? "Continue Location Backfill" : "Backfill Locations"}
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
        {paging.total > 0 && (
          <div class="panel-body stack-sm backfill">
            <output id="backfill-status" class="muted">
              Backfill WebP &amp; EXIF adds missing image sizes and camera details to older photos.
              {locationBackfill &&
                " Backfill Locations sends GPS coordinates from older photos without a saved location to Maps.co."}
            </output>
            <progress id="backfill-progress" aria-label="Backfill progress" hidden></progress>
          </div>
        )}
        {assets.length === 0 ? (
          <p class="empty-state">No media on this site yet.</p>
        ) : (
          <div class="media-grid">
            {assets.map((asset) => {
              const variantEntries = DISPLAY_VARIANT_TIERS.flatMap((tier) => {
                const variant = asset.variants[tier];
                return variant ? [{ tier, ...variant }] : [];
              });
              const cameraSummary = formatCameraExifSummary(asset.exif);
              const captureSummary = formatCaptureWallClock(asset.exif);
              const thumbnail = variantEntries[0]?.url ?? asset.url;
              const preview = asset.variants["960"]?.url ?? variantEntries.at(-1)?.url ?? asset.url;
              const dialogId = `media-preview-${asset.id}`;
              const rejected = rightsForm?.assetId === asset.id ? rightsForm : undefined;
              const duration = asset.video?.durationSeconds;
              const fileInfo = [
                asset.contentType,
                formatBytes(asset.sizeBytes),
                ...(duration ? [`${Math.round(duration)} s`] : []),
              ].join(" · ");
              const pending = asset.video !== null && asset.video.status !== "ready";
              return (
                <figure key={asset.id} class="media-card">
                  <a
                    class="media-thumb"
                    href={preview}
                    rel="noopener noreferrer"
                    data-preview-dialog={dialogId}
                    aria-label={`Preview ${asset.filename}`}
                  >
                    {asset.video && (pending || variantEntries.length === 0) ? (
                      <span>
                        {
                          { processing: "Converting", failed: "Failed", ready: "Video" }[
                            asset.video.status
                          ]
                        }
                      </span>
                    ) : (
                      <img
                        src={thumbnail}
                        alt={asset.filename}
                        loading="lazy"
                        referrerpolicy="no-referrer"
                      />
                    )}
                  </a>
                  <figcaption>
                    <span translate="no">{asset.filename}</span>
                    <span class="muted">{fileInfo}</span>
                    <span class="muted">
                      <RelativeTime iso={asset.createdAt} />
                    </span>
                  </figcaption>
                  <AdminDialog id={dialogId} title={asset.filename} wide open={Boolean(rejected)}>
                    {asset.video ? (
                      <VideoPreview
                        url={asset.url}
                        poster={preview === asset.url ? undefined : preview}
                        label={asset.filename}
                        video={asset.video}
                      />
                    ) : (
                      <img
                        class="preview-image"
                        src={preview}
                        alt={asset.filename}
                        loading="lazy"
                        referrerpolicy="no-referrer"
                      />
                    )}
                    {asset.video?.status === "failed" && (
                      <RetryConversion
                        site={site}
                        id={asset.id}
                        attempt={asset.video.attempt}
                        page={paging.page}
                        csrfToken={csrfToken}
                      />
                    )}
                    <p class="muted">
                      {fileInfo}
                      {asset.width !== null && asset.height !== null
                        ? ` · ${asset.width}×${asset.height}`
                        : ""}
                      {" · "}
                      <RelativeTime iso={asset.createdAt} />
                    </p>
                    {variantEntries.length > 0 && (
                      <p class="muted" translate="no">
                        {asset.video ? "Poster" : "WebP"}:{" "}
                        {variantEntries.map((entry, idx) => (
                          <span key={entry.tier}>
                            {idx > 0 ? " · " : ""}
                            <a href={entry.url} rel="noopener noreferrer">
                              {entry.tier}w ({entry.width}×{entry.height})
                            </a>
                          </span>
                        ))}
                      </p>
                    )}
                    {cameraSummary && <p class="muted">{cameraSummary}</p>}
                    {captureSummary && <p class="muted">{captureSummary}</p>}
                    {asset.location && (
                      <p class="muted">
                        {[asset.location.city, asset.location.region, asset.location.country]
                          .filter(Boolean)
                          .join(", ")}
                        {" · "}
                        <a href="https://www.openstreetmap.org/copyright" rel="noreferrer">
                          {asset.location.attribution}
                        </a>
                      </p>
                    )}
                    <MediaRightsSection
                      asset={asset}
                      action={`${basePath}${asset.id}/rights/`}
                      siteId={site.id}
                      csrfToken={csrfToken}
                      page={paging.page}
                      form={rejected}
                    />
                    <div class="actions">
                      {!pending && (
                        <a
                          class="btn btn-secondary"
                          href={asset.video ? asset.url : preview}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {asset.video ? "Open video" : "Open image"}
                        </a>
                      )}
                      {asset.video?.status !== "processing" && (
                        <a class="btn btn-quiet-danger" href={`${basePath}${asset.id}/delete/`}>
                          {asset.video ? "Delete video" : "Delete image"}
                        </a>
                      )}
                      <DialogClose id={dialogId} label="Close" />
                    </div>
                  </AdminDialog>
                </figure>
              );
            })}
          </div>
        )}
        {paging.total > 0 && <Pager paging={paging} basePath={basePath} noun="files" />}
      </section>
    </PageShell>
  );
}

export function renderAdminMediaPage(props: AdminMediaPageProps): string {
  return renderDocument(<AdminMediaPage {...props} />);
}

/** Props for the page that confirms deleting one Media Asset. */
export interface AdminMediaDeletePageProps {
  site: SiteRecord;
  asset: { id: string; filename: string; isVideo: boolean; previewUrl: string | null };
  usage: MediaUsage;
  /** The Media page to return to. */
  listHref: string;
  csrfToken: string;
  showSettings?: boolean;
}

function AffectedPosts({
  site,
  heading,
  posts,
}: {
  site: SiteRecord;
  heading: string;
  posts: readonly PostRecord[];
}) {
  if (posts.length === 0) return null;
  return (
    <div class="stack-sm">
      <p>{heading}</p>
      <ul>
        {posts.map((post) => (
          <li key={post.id}>
            <a href={postDetailPath(site.slug, post)}>{postHeading(post)}</a>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Shows what deleting a Media Asset would change, or why it can't be deleted yet. */
export function AdminMediaDeletePage({
  site,
  asset,
  usage,
  listHref,
  csrfToken,
  showSettings = false,
}: AdminMediaDeletePageProps) {
  const noun = asset.isVideo ? "video" : "image";
  const mediaPath = siteViewerPath(site.slug, "media");
  const blocked = usage.inText.length > 0;
  return (
    <PageShell
      title={`Delete ${asset.filename} — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <SiteViewerHeader
        site={site}
        active="media"
        heading={`Delete ${asset.filename}`}
        parentHref={listHref}
      />
      <section class="panel" aria-labelledby="media-delete-heading">
        <div class="panel-header">
          <h2 id="media-delete-heading">
            {blocked ? `This ${noun} is still in use` : `Delete this ${noun}?`}
          </h2>
        </div>
        <div class="panel-body stack-sm">
          {asset.previewUrl && (
            <img
              class="preview-image"
              src={asset.previewUrl}
              alt={asset.filename}
              referrerpolicy="no-referrer"
            />
          )}
          {blocked ? (
            <AffectedPosts
              site={site}
              heading={`Remove the ${noun} from the text of these posts first, then delete it:`}
              posts={usage.inText}
            />
          ) : (
            <>
              <p>
                This erases every size and your private original. It can't be undone. Browsers and
                CDNs may keep a cached copy of the {noun} for a while.
              </p>
              <AffectedPosts
                site={site}
                heading="These published posts have nothing else to show, so they become drafts:"
                posts={usage.drafted}
              />
              <AffectedPosts
                site={site}
                heading={`The ${noun} is also removed from these posts:`}
                posts={usage.unlinked}
              />
              <AffectedPosts
                site={site}
                heading={`These deleted posts also use the ${noun}. It will be missing if you restore them:`}
                posts={usage.deleted}
              />
            </>
          )}
          <div class="actions">
            <a class="btn btn-secondary" href={listHref}>
              {blocked ? "Back to Media" : "Cancel"}
            </a>
            {!blocked && (
              <form method="post" action={`${mediaPath}${asset.id}/delete/`}>
                <input type="hidden" name="csrf_token" value={csrfToken} />
                <input type="hidden" name="site_id" value={site.id} />
                <button type="submit" class="btn btn-danger">
                  Delete {noun}
                </button>
              </form>
            )}
          </div>
        </div>
      </section>
    </PageShell>
  );
}

export function renderAdminMediaDeletePage(props: AdminMediaDeletePageProps): string {
  return renderDocument(<AdminMediaDeletePage {...props} />);
}
