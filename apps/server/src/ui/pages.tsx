import { raw } from "hono/html";
import {
  ErrorPage,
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
    <PageShell title="Micropub CMS" showNav={false} headLinks={headLinks}>
      <h1>Micropub CMS</h1>
      <p class="muted">
        A lightweight, self-hosted W3C Micropub and IndieAuth 1.1 server running on Cloudflare
        Workers, D1, and R2.
      </p>
      <div class="card">
        <h2>Endpoints</h2>
        <p>
          <strong>Micropub:</strong> <code translate="no">{micropubUrl}</code>
        </p>
        <p>
          <strong>IndieAuth Metadata:</strong> <code translate="no">{metadataUrl}</code>
        </p>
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
    <PageShell title="Sign in — Micropub CMS" showNav={false} notice={notice}>
      <div class="card">
        <h1>Sign in</h1>
        <p class="muted">
          Sign in with your allowlisted GitHub account to manage publishing sites, access tokens,
          and IndieAuth approvals.
        </p>
        <div class="actions-row">
          <a href={authorizeHref} class="btn btn-primary">
            Sign in with GitHub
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

/** Transitional wrapper rendering legacy HTML fragments inside the new `PageShell` tokens. */
export function renderHtmlPage(title: string, body: string) {
  return renderDocument(<PageShell title={title}>{raw(body)}</PageShell>);
}
