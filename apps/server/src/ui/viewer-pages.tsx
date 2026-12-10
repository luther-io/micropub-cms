import type { PostRecord } from "../posts/types";
import type { SiteRecord } from "../sites/site-repo";
import { PageShell, renderDocument } from "./components";

/** Page position for a read-only viewer list. */
export interface ViewerPaging {
  page: number;
  totalPages: number;
  total: number;
}

/** A Media Asset with its resolved public URL, ready to display. */
export interface MediaAssetView {
  id: string;
  url: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

const POST_TYPE_LABELS: Record<PostRecord["type"], string> = {
  article: "Article",
  note: "Note",
  photo: "Photo",
  bookmark: "Bookmark",
  reply: "Reply",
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
  if (post.status === "draft") return <span class="tag">Draft</span>;
  return <span class="tag tag-success">Published</span>;
}

function RelativeTime({ iso }: { iso: string }) {
  return (
    <time data-relative="" datetime={iso} title={iso}>
      {iso}
    </time>
  );
}

/** Section of a Site's admin sub-pages. */
export type SiteSection = "posts" | "media" | "tokens";

/** Admin path of a Site's sub-page section, keyed by handle with a trailing slash. */
export function siteViewerPath(handle: string, section?: SiteSection): string {
  const base = `/admin/sites/${encodeURIComponent(handle)}/`;
  return section ? `${base}${section}/` : base;
}

const SITE_SECTIONS: ReadonlyArray<{ key: SiteSection; label: string }> = [
  { key: "posts", label: "Posts" },
  { key: "media", label: "Media" },
  { key: "tokens", label: "Tokens" },
];

/** Breadcrumb, heading, and Posts/Media/Tokens tabs shared by a Site's sub-pages. */
export function SiteViewerHeader({
  site,
  active,
  subtitle,
  heading = site.name,
}: {
  site: SiteRecord;
  active?: SiteSection;
  subtitle: string;
  heading?: string;
}) {
  return (
    <div class="page-header">
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a href="/admin/sites">Sites</a>
        <span aria-hidden="true">/</span>
        {active ? <a href={siteViewerPath(site.slug)}>{site.name}</a> : <span>{site.name}</span>}
      </nav>
      <div class="page-header-row">
        <div>
          <h1>{heading}</h1>
          <p class="subtitle">{subtitle}</p>
        </div>
        <nav class="filter-bar" aria-label="Site content">
          {SITE_SECTIONS.map((section) => (
            <a
              key={section.key}
              href={siteViewerPath(site.slug, section.key)}
              class="filter-pill"
              aria-current={active === section.key ? "true" : undefined}
            >
              {section.label}
            </a>
          ))}
        </nav>
      </div>
    </div>
  );
}

export function renderAdminSitePage({
  site,
  csrfToken,
  showSettings,
}: {
  site: SiteRecord;
  csrfToken: string;
  showSettings: boolean;
}): string {
  return renderDocument(
    <PageShell
      title={`${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <SiteViewerHeader site={site} subtitle="Browse this site's content and manage access." />
      <section class="panel" aria-labelledby="site-publishing-heading">
        <div class="panel-header">
          <h2 id="site-publishing-heading">Published site URL</h2>
        </div>
        <div class="panel-body">
          <ExternalLink href={site.siteUrl} />
        </div>
      </section>
    </PageShell>,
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
  const href = (page: number) => `${basePath}?page=${page}`;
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

/** Props for the read-only `/admin/sites/:id/posts` list. */
export interface AdminPostsPageProps {
  site: SiteRecord;
  posts: readonly PostRecord[];
  paging: ViewerPaging;
  csrfToken: string;
  showSettings?: boolean;
}

/** Read-only list of a Site's Posts, newest first, including drafts and deleted Posts. */
export function AdminPostsPage({
  site,
  posts,
  paging,
  csrfToken,
  showSettings = false,
}: AdminPostsPageProps) {
  const basePath = siteViewerPath(site.slug, "posts");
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
        subtitle="Everything stored for this site, newest first. Read-only: create and edit posts in your Micropub client."
      />

      <section class="panel" aria-labelledby="posts-heading">
        <div class="panel-header">
          <h2 id="posts-heading">Posts</h2>
        </div>
        {posts.length === 0 ? (
          <p class="empty-state">No posts on this site yet.</p>
        ) : (
          <div class="token-list">
            {posts.map((post) => (
              <article key={post.id} class="token-item">
                <div class="token-item-main">
                  <div class="token-title-row">
                    <span class="tag tag-accent">{POST_TYPE_LABELS[post.type]}</span>
                    <a
                      class="viewer-title"
                      href={`${basePath}${post.type}/${encodeURIComponent(post.slug)}/`}
                    >
                      {postHeading(post)}
                    </a>
                    <PostStatusTag post={post} />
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
            ))}
          </div>
        )}
        {paging.total > 0 && <Pager paging={paging} basePath={basePath} noun="posts" />}
      </section>
    </PageShell>
  );
}

export function renderAdminPostsPage(props: AdminPostsPageProps): string {
  return renderDocument(<AdminPostsPage {...props} />);
}

/** Props for the read-only `/admin/sites/:id/posts/:postId` detail view. */
export interface AdminPostDetailPageProps {
  site: SiteRecord;
  post: PostRecord;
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

/** Read-only view of one Post: stored properties, photos, and raw source. */
export function AdminPostDetailPage({
  site,
  post,
  csrfToken,
  showSettings = false,
}: AdminPostDetailPageProps) {
  return (
    <PageShell
      title={`${postHeading(post)} — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <div class="page-header">
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="/admin/sites">Sites</a>
          <span aria-hidden="true">/</span>
          <a href={siteViewerPath(site.slug, "posts")}>{site.name}</a>
          <span aria-hidden="true">/</span>
          <span>Post</span>
        </nav>
        <div class="viewer-toolbar">
          <div class="token-title-row">
            <span class="tag tag-accent">{POST_TYPE_LABELS[post.type]}</span>
            <PostStatusTag post={post} />
          </div>
          <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "posts")}>
            Back to posts
          </a>
        </div>
        <h1>{postHeading(post)}</h1>
      </div>

      <section class="panel" aria-labelledby="post-properties-heading">
        <div class="panel-header">
          <h2 id="post-properties-heading">Properties</h2>
        </div>
        <dl class="kv-list">
          <PropertyRow label="Site">{site.name}</PropertyRow>
          <PropertyRow label="Permanent link">
            <ExternalLink href={post.canonicalUrl} />
          </PropertyRow>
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

/** Props for the read-only `/admin/sites/:id/media` library. */
export interface AdminMediaPageProps {
  site: SiteRecord;
  assets: readonly MediaAssetView[];
  paging: ViewerPaging;
  csrfToken: string;
  showSettings?: boolean;
}

/** Read-only thumbnail grid of a Site's Media Assets, newest first. */
export function AdminMediaPage({
  site,
  assets,
  paging,
  csrfToken,
  showSettings = false,
}: AdminMediaPageProps) {
  return (
    <PageShell
      title={`Media — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <SiteViewerHeader
        site={site}
        active="media"
        subtitle="Images uploaded to this site, newest first. Read-only: upload from your Micropub client."
      />

      <section class="panel" aria-labelledby="media-heading">
        <div class="panel-header">
          <h2 id="media-heading">Media</h2>
        </div>
        {assets.length === 0 ? (
          <p class="empty-state">No images on this site yet.</p>
        ) : (
          <div class="media-grid">
            {assets.map((asset) => (
              <figure key={asset.id} class="media-card">
                <a class="media-thumb" href={asset.url} rel="noopener noreferrer">
                  <img
                    src={asset.url}
                    alt={asset.filename}
                    loading="lazy"
                    referrerpolicy="no-referrer"
                  />
                </a>
                <figcaption>
                  <span translate="no">{asset.filename}</span>
                  <span class="muted">
                    {asset.contentType} · {formatBytes(asset.sizeBytes)}
                  </span>
                  <span class="muted">
                    <RelativeTime iso={asset.createdAt} />
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        )}
        {paging.total > 0 && (
          <Pager paging={paging} basePath={siteViewerPath(site.slug, "media")} noun="images" />
        )}
      </section>
    </PageShell>
  );
}

export function renderAdminMediaPage(props: AdminMediaPageProps): string {
  return renderDocument(<AdminMediaPage {...props} />);
}
