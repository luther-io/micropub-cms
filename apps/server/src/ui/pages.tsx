import { raw } from "hono/html";
import {
  BrandIcon,
  ErrorPage,
  GitHubIcon,
  PageShell,
  renderDocument,
  type ErrorPageProps,
  type HeadLink,
} from "./components";
import type { NoticeBanner } from "./notices";

export interface HomePageProps {
  serverBaseUrl: string;
  headLinks: readonly HeadLink[];
}

/** Public landing page advertising Micropub & IndieAuth discovery endpoints. */
export function HomePage({ serverBaseUrl, headLinks }: HomePageProps) {
  const micropubUrl = `${serverBaseUrl}/micropub`;
  const metadataUrl = `${serverBaseUrl}/.well-known/oauth-authorization-server`;

  return (
    <PageShell title="Micropub CMS" showNav={false} layout="centered" headLinks={headLinks}>
      <div class="hero-header">
        <span class="hero-mark">
          <BrandIcon />
        </span>
        <h1>Micropub CMS</h1>
        <p class="muted">
          Self-hosted W3C Micropub and IndieAuth 1.1 server built for OutPost and static site
          generators.
        </p>
      </div>
      <div class="card">
        <h2>Server Endpoints</h2>
        <div class="inset-list">
          <div class="inset-row">
            <span class="inset-label">Micropub Endpoint</span>
            <code translate="no">{micropubUrl}</code>
          </div>
          <div class="inset-row">
            <span class="inset-label">IndieAuth Metadata</span>
            <code translate="no">{metadataUrl}</code>
          </div>
        </div>
        <div class="actions-row">
          <a href="/admin" class="btn btn-primary">
            Open Admin
          </a>
          <a href="/openapi.json" class="btn btn-secondary">
            OpenAPI Spec
          </a>
        </div>
      </div>
    </PageShell>
  );
}

export interface LoginPageProps {
  authorizeHref: string;
  notice?: NoticeBanner | null;
}

/** Passwordless GitHub OAuth sign-in screen for `/admin` and IndieAuth consent flows. */
export function LoginPage({ authorizeHref, notice }: LoginPageProps) {
  return (
    <PageShell title="Sign in — Micropub CMS" showNav={false} layout="centered" notice={notice}>
      <div class="card auth-card">
        <span class="hero-mark">
          <BrandIcon />
        </span>
        <h1>Sign in to Micropub CMS</h1>
        <p class="muted">
          Passwordless sign-in with your allowlisted GitHub account to manage sites, access tokens,
          and app approvals.
        </p>
        <div class="actions-row actions-row-center">
          <a href={authorizeHref} class="btn btn-primary btn-full">
            <GitHubIcon />
            <span>Sign in with GitHub</span>
          </a>
        </div>
      </div>
    </PageShell>
  );
}

/** Render the public landing page to an HTML5 document string. */
export function renderHomePage(props: HomePageProps) {
  return renderDocument(<HomePage {...props} />);
}

/** Render the GitHub sign-in page to an HTML5 document string. */
export function renderLoginPage(props: LoginPageProps) {
  return renderDocument(<LoginPage {...props} />);
}

/** Render a styled error & recovery page to an HTML5 document string. */
export function renderErrorPage(props: ErrorPageProps) {
  return renderDocument(<ErrorPage {...props} />);
}

/** Transitional wrapper rendering legacy HTML fragments inside the wide `PageShell` layout. */
export function renderHtmlPage(title: string, body: string) {
  return renderDocument(
    <PageShell title={title} layout="wide">
      {raw(body)}
    </PageShell>,
  );
}
