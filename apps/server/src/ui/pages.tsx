import type { Child } from "hono/jsx";
import { raw } from "hono/html";
import { ErrorPage, GitHubIcon, PageShell, renderDocument } from "./components";
import type { AdminNavSection, ErrorPageProps, HeadLink, PageLayout } from "./components";
import type { NoticeBanner } from "./notices";

/** Public root page: how to sign in to a Site. Advertises no IndieAuth endpoints (ADR 0003). */
export function HomePage() {
  return (
    <PageShell title="Micropub CMS" layout="centered">
      <div class="page-header">
        <h1>Micropub CMS</h1>
        <p class="subtitle">
          A headless Micropub server. Each site has its own sign-in address on this CMS.
        </p>
      </div>

      <section class="panel" aria-labelledby="connect-heading">
        <div class="panel-header">
          <h2 id="connect-heading">Connect a Micropub app</h2>
        </div>
        <div class="panel-body stack-sm">
          <ol class="stack-sm">
            <li>Sign in to the CMS.</li>
            <li>
              Open Edit site details for your site and copy its sign-in address under IndieWeb
              connection details.
            </li>
            <li>Enter that address in your app to sign in.</li>
          </ol>
          <div class="actions">
            <a href="/admin" class="btn btn-primary">
              Sign in to the CMS
            </a>
          </div>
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
export function renderHomePage(): string {
  return renderDocument(<HomePage />);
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
  publishedSiteUrl: string | null;
  headLinks: readonly HeadLink[];
}

/** Public, noindex profile page that advertises a Site's IndieAuth and Micropub endpoints. */
export function SiteProfilePage({ siteName, publishedSiteUrl, headLinks }: SiteProfilePageProps) {
  return (
    <PageShell title={`${siteName} — Micropub CMS`} headLinks={headLinks} noindex layout="centered">
      <div class="page-header">
        <h1>{siteName}</h1>
        {publishedSiteUrl === null ? (
          <p class="subtitle">
            Use this address to sign in. Micropub CMS does not display Posts here.
          </p>
        ) : (
          <p class="subtitle">
            Posts from this site publish at{" "}
            <a href={publishedSiteUrl} translate="no">
              {publishedSiteUrl}
            </a>
            .
          </p>
        )}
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
