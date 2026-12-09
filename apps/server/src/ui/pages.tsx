import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { ErrorPage, GitHubIcon, PageShell, renderDocument } from "./components";
import type { AdminNavSection, ErrorPageProps, HeadLink, PageLayout } from "./components";
import type { NoticeBanner } from "./notices";

/** Props for the `/` service overview page. */
export interface HomePageProps {
  serverBaseUrl: string;
  headLinks: readonly HeadLink[];
}

/** Public root service overview page with discovery metadata panels. */
export function HomePage({ serverBaseUrl, headLinks }: HomePageProps) {
  return (
    <PageShell title="Micropub CMS" headLinks={headLinks} layout="centered">
      <div class="page-header">
        <div class="page-header-row">
          <h1>Micropub CMS</h1>
          <div class="tag-row">
            <span class="tag">
              <span class="tag-dot" aria-hidden="true" />
              <span>W3C Micropub</span>
            </span>
            <span class="tag">IndieAuth 1.1</span>
          </div>
        </div>
        <p class="subtitle">
          Git-backed publishing server for static sites, powered by Micropub endpoints and IndieAuth
          client discovery.
        </p>
      </div>

      <section class="panel" aria-labelledby="service-endpoints-heading">
        <div class="panel-header">
          <h2 id="service-endpoints-heading">Discovery &amp; API Endpoints</h2>
          <span class="muted">Live server routes</span>
        </div>

        <div class="kv-list">
          <div class="kv-row">
            <div class="kv-label">
              <span class="method-badge method-badge-post">POST</span>
              <span>Micropub</span>
            </div>
            <div class="kv-value">
              <code class="code-uri">{`${serverBaseUrl}/micropub`}</code>
            </div>
          </div>

          <div class="kv-row">
            <div class="kv-label">
              <span class="method-badge">GET</span>
              <span>IndieAuth</span>
            </div>
            <div class="kv-value">
              <code class="code-uri">{`${serverBaseUrl}/.well-known/oauth-authorization-server`}</code>
            </div>
          </div>

          <div class="kv-row">
            <div class="kv-label">
              <span class="method-badge">GET</span>
              <span>OpenAPI</span>
            </div>
            <div class="kv-value">
              <code class="code-uri">{`${serverBaseUrl}/openapi.json`}</code>
            </div>
          </div>
        </div>

        <div class="panel-footer">
          <div class="actions">
            <a href="/admin" class="btn btn-primary">
              Open Admin
            </a>
            <a href="/openapi.json" class="btn btn-secondary">
              OpenAPI Spec
            </a>
          </div>
          <span class="muted">Admin access requires GitHub sign-in</span>
        </div>
      </section>
    </PageShell>
  );
}

/** Props for the `/login` GitHub OAuth sign-in page. */
export interface LoginPageProps {
  authorizeHref: string;
  notice?: NoticeBanner | null;
}

/** Focused GitHub OAuth sign-in page rendered in a developer console panel. */
export function LoginPage({ authorizeHref, notice }: LoginPageProps) {
  return (
    <PageShell title="Sign in — Micropub CMS" notice={notice} layout="centered">
      <section class="panel auth-panel">
        <div class="panel-header">
          <h2>Authentication</h2>
          <span class="tag">GitHub OAuth</span>
        </div>
        <div class="panel-body">
          <div class="auth-copy">
            <h1>Sign in</h1>
            <p>
              Authenticate with your GitHub account to manage configured publishing sites,
              repositories, and IndieAuth access tokens.
            </p>
          </div>
          <a href={authorizeHref} class="btn btn-primary btn-full">
            <GitHubIcon />
            <span>Sign in with GitHub</span>
          </a>
        </div>
        <div class="panel-footer">
          <span class="muted">Passwordless GitHub OAuth — no passwords stored.</span>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/` landing HTML document. */
export function renderHomePage(props: HomePageProps): string {
  return renderDocument(<HomePage {...props} />);
}

/** Renders the `/login` HTML document. */
export function renderLoginPage(props: LoginPageProps): string {
  return renderDocument(<LoginPage {...props} />);
}

/** Renders a shared HTML error document. */
export function renderErrorPage(props: ErrorPageProps): string {
  return renderDocument(<ErrorPage {...props} />);
}

/** Props for a Site's public sign-in address page (`/sites/{handle}/`). */
export interface SiteProfilePageProps {
  siteName: string;
  publishedSiteUrl: string;
  headLinks: readonly HeadLink[];
}

/** Public, noindex profile page that advertises a Site's IndieAuth and Micropub endpoints. */
export function SiteProfilePage({ siteName, publishedSiteUrl, headLinks }: SiteProfilePageProps) {
  return (
    <PageShell title={`${siteName} — Micropub CMS`} headLinks={headLinks} noindex layout="centered">
      <div class="page-header">
        <h1>{siteName}</h1>
        <p class="subtitle">
          Posts from this site publish at{" "}
          <a href={publishedSiteUrl} translate="no">
            {publishedSiteUrl}
          </a>
          .
        </p>
      </div>
      <section class="panel" aria-labelledby="site-signin-heading">
        <div class="panel-header">
          <h2 id="site-signin-heading">Sign in to this site</h2>
        </div>
        <div class="panel-body">
          <p>
            Enter this page's address in your Micropub app to sign in and authorize it for this
            site.
          </p>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders a Site's sign-in address HTML document. */
export function renderSiteProfilePage(props: SiteProfilePageProps): string {
  return renderDocument(<SiteProfilePage {...props} />);
}

/**
 * Compatibility helper for legacy routes returning pre-rendered HTML body snippets.
 */
export function renderHtmlPage(
  title: string,
  bodyHtml: string,
  options?: {
    authenticated?: boolean;
    csrfToken?: string;
    activeNav?: AdminNavSection;
    notice?: NoticeBanner;
    headLinks?: readonly HeadLink[];
    layout?: PageLayout;
  },
): string {
  const child: Child = raw(bodyHtml);
  return renderDocument(
    <PageShell
      title={title}
      authenticated={options?.authenticated}
      csrfToken={options?.csrfToken}
      activeNav={options?.activeNav}
      notice={options?.notice}
      headLinks={options?.headLinks}
      layout={options?.layout ?? "wide"}
    >
      {child}
    </PageShell>,
  );
}
