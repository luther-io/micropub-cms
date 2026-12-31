import { ErrorPage, GitHubIcon, PageShell, renderDocument } from "./components";
import type { ErrorPageProps, HeadLink } from "./components";
import type { NoticeBanner } from "./notices";

export function HomePage({ headLinks }: { headLinks: readonly HeadLink[] }) {
  return (
    <PageShell title="Micropub CMS" layout="centered" headLinks={headLinks}>
      <div class="page-header">
        <h1>Micropub CMS</h1>
        <p class="subtitle">Publish to your sites from a Micropub app.</p>
      </div>

      <section class="panel" aria-labelledby="connect-heading">
        <div class="panel-header">
          <h2 id="connect-heading">Connect a Micropub app</h2>
        </div>
        <div class="panel-body stack-sm">
          <ol class="stack-sm">
            <li>Enter this CMS address in your app to sign in.</li>
            <li>To start with a specific site, copy its sign-in address from Sites in Admin.</li>
            <li>Review the site and permissions before you authorize the app.</li>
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
export function renderHomePage(headLinks: readonly HeadLink[]): string {
  return renderDocument(<HomePage headLinks={headLinks} />);
}

export function renderUserProfilePage(headLinks: readonly HeadLink[]): string {
  return renderDocument(
    <PageShell
      title="IndieAuth profile — Micropub CMS"
      layout="centered"
      headLinks={headLinks}
      noindex
    >
      <h1>IndieAuth profile</h1>
      <p>Writing apps use this address to verify your sign-in.</p>
    </PageShell>,
  );
}

export function renderSiteChoicePage(
  clientHost: string,
  choices: { name: string; handle: string; href: string }[],
): string {
  return renderDocument(
    <PageShell title="Choose a site — Micropub CMS" layout="centered" authenticated>
      <section class="panel">
        <div class="panel-header">
          <h1>Choose a site</h1>
        </div>
        <div class="panel-body stack-sm">
          <p>Choose one site to review the permissions for {clientHost}.</p>
          {choices.map(({ name, handle, href }) => (
            <a key={handle} class="btn btn-secondary" href={href}>
              {name} ({handle})
            </a>
          ))}
        </div>
      </section>
    </PageShell>,
  );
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
