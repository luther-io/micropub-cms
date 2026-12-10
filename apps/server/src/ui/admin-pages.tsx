import type { AccessTokenRecord } from "../auth/token-repo";
import type { UserWithStats } from "../auth/user-repo";
import type { ReservedHandle } from "../sites/reserved-handle-repo";
import type { SiteRecord } from "../sites/site-repo";
import {
  ConfirmDialog,
  ConfirmTriggerButton,
  CopyButton,
  PageShell,
  AccessPicker,
  READ_ONLY_SCOPES,
  READ_WRITE_SCOPES,
  StatusBanner,
  renderDocument,
} from "./components";
import type { NoticeBanner } from "./notices";
import { SiteViewerHeader, siteViewerPath } from "./viewer-pages";

/** Filter modes for a Site's Tokens page. */
export type TokenStatusFilter = "all" | "active" | "revoked";

/** Submitted site form values preserved across validation re-renders. */
export interface SiteFormValues {
  name: string;
  handle?: string;
  siteUrl: string;
  mediaBaseUrl: string;
  deployWebhookUrl: string;
  isDefault?: boolean;
}

/** Submitted token mint form values preserved across validation re-renders. */
export interface MintTokenFormValues {
  name: string;
  scopes: string[];
}

/** Props for `/admin` overview page. */
export interface AdminOverviewPageProps {
  username: string;
  serverBaseUrl: string;
  sites: readonly SiteRecord[];
  tokens: readonly AccessTokenRecord[];
  csrfToken: string;
  notice?: NoticeBanner | null;
  showSettings?: boolean;
}

/** `/admin` overview dashboard showing summary counts, copyable endpoints, and discovery HTML tags. */
export function AdminOverviewPage({
  username,
  serverBaseUrl,
  sites,
  tokens,
  csrfToken,
  notice,
  showSettings = false,
}: AdminOverviewPageProps) {
  const defaultSite = sites.find((s) => s.isDefault) ?? null;
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const activeCountBySite = new Map<string, number>();
  for (const t of activeTokens) {
    if (t.siteId) activeCountBySite.set(t.siteId, (activeCountBySite.get(t.siteId) ?? 0) + 1);
  }
  const micropubUrl = `${serverBaseUrl}/micropub`;
  const indieAuthUrl = `${serverBaseUrl}/.well-known/oauth-authorization-server`;
  const discoveryTags = [
    `<link rel="micropub" href="${micropubUrl}" />`,
    `<link rel="indieauth-metadata" href="${indieAuthUrl}" />`,
  ].join("\n");

  return (
    <PageShell
      title="Overview — Micropub CMS"
      showNav
      activeNav="overview"
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <div class="page-header-row">
          <div>
            <h1>Signed in as {username}</h1>
            <p class="subtitle">
              Manage your publishing sites, scoped Micropub access tokens, and IndieWeb discovery
              endpoints.
            </p>
          </div>
          <div class="actions">
            <a href="/admin/sites#add-site" class="btn btn-secondary">
              Add site
            </a>
            <a href="/admin/sites" class="btn btn-primary">
              Manage sites
            </a>
          </div>
        </div>
      </div>

      <section class="stats-grid" aria-label="Instance summary">
        <div class="stat-card">
          <span class="stat-label">Configured sites</span>
          <span class="stat-value">{sites.length}</span>
          <div class="stat-meta">
            {defaultSite ? (
              <span>
                Default: <strong>{defaultSite.name}</strong> (
                <code translate="no">{defaultSite.siteUrl}</code>)
              </span>
            ) : (
              <span>
                No sites yet. <a href="/admin/sites#add-site">Add your first site</a>.
              </span>
            )}
          </div>
        </div>

        <div class="stat-card">
          <span class="stat-label">Active access tokens</span>
          <span class="stat-value">{activeTokens.length}</span>
          <div class="stat-meta">
            {sites.length === 0 ? (
              <span>Add a site to issue access tokens for it.</span>
            ) : (
              <ul class="stat-list">
                {sites.map((site) => (
                  <li key={site.id}>
                    <span>
                      <a href={siteViewerPath(site.slug, "tokens")}>{site.name}</a>:{" "}
                      {activeCountBySite.get(site.id) ?? 0} active
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section class="panel" aria-labelledby="connection-details-heading">
        <div class="panel-header">
          <h2 id="connection-details-heading">IndieWeb connection details</h2>
          <span class="muted">For Micropub clients &amp; site consumers</span>
        </div>

        <div class="kv-list">
          <div class="kv-row">
            <div class="kv-label">
              <span class="method-badge method-badge-post">POST</span>
              <span>Micropub</span>
            </div>
            <div class="kv-value">
              <code id="overview-micropub-url" class="code-uri" translate="no">
                {micropubUrl}
              </code>
              <CopyButton targetId="overview-micropub-url" label="Copy" />
            </div>
          </div>

          <div class="kv-row">
            <div class="kv-label">
              <span class="method-badge">GET</span>
              <span>IndieAuth</span>
            </div>
            <div class="kv-value">
              <code id="overview-indieauth-url" class="code-uri" translate="no">
                {indieAuthUrl}
              </code>
              <CopyButton targetId="overview-indieauth-url" label="Copy" />
            </div>
          </div>
        </div>

        {sites.length > 0 && (
          <div class="kv-list kv-list-bordered">
            {sites.map((site) => (
              <div class="kv-row" key={site.id}>
                <div class="kv-label">{site.name} sign-in</div>
                <div class="kv-value">
                  <code id={`overview-signin-${site.id}`} class="code-uri" translate="no">
                    {`${serverBaseUrl}/sites/${site.slug}/`}
                  </code>
                  <CopyButton targetId={`overview-signin-${site.id}`} label="Copy" />
                </div>
              </div>
            ))}
          </div>
        )}

        <div class="code-block-row">
          <div class="page-header-row">
            <span class="muted">
              Paste into your static site <code>&lt;head&gt;</code> for IndieAuth &amp; Micropub
              discovery:
            </span>
            <CopyButton targetId="overview-discovery-tags" label="Copy tags" />
          </div>
          <pre id="overview-discovery-tags" translate="no">
            {discoveryTags}
          </pre>
        </div>
      </section>

      <section class="panel" aria-labelledby="session-security-heading">
        <div class="panel-header">
          <h2 id="session-security-heading">Session security</h2>
        </div>
        <div class="panel-body">
          <div class="page-header-row">
            <p class="subtitle">
              Sign out of the admin on every device. Access tokens keep working.
            </p>
            <form method="post" action="/admin/logout-all">
              <input type="hidden" name="csrf_token" value={csrfToken} />
              <button type="submit" class="btn btn-secondary">
                Sign out everywhere
              </button>
            </form>
          </div>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/admin` overview HTML document. */
export function renderAdminOverviewPage(props: AdminOverviewPageProps): string {
  return renderDocument(<AdminOverviewPage {...props} />);
}

/** Props for `/admin/sites` page. */
export interface AdminSitesPageProps {
  sites: readonly SiteRecord[];
  csrfToken: string;
  notice?: NoticeBanner | null;
  createError?: string;
  createValues?: SiteFormValues;
  editingSiteId?: string;
  editError?: string;
  editValues?: SiteFormValues;
  /** CMS host shown in the Site URL hint so it isn't mistaken for the public site. */
  serverHost?: string;
  serverBaseUrl?: string;
  showSettings?: boolean;
}

/** Name, Site URL, media and deploy hook inputs shared by the add and edit Site forms. */
function SiteFormFields({
  idPrefix,
  values,
  serverHost,
  serverBaseUrl = "",
  includeHandle = false,
  warnHandleChange = false,
}: {
  idPrefix: string;
  values: SiteFormValues;
  serverHost?: string;
  serverBaseUrl?: string;
  includeHandle?: boolean;
  warnHandleChange?: boolean;
}) {
  const urlInputProps = {
    type: "url",
    inputmode: "url",
    spellcheck: false,
    autocomplete: "off",
  } as const;
  return (
    <div class="form-grid">
      <div class="field">
        <label htmlFor={`${idPrefix}-name`}>Name</label>
        <input
          id={`${idPrefix}-name`}
          type="text"
          name="name"
          placeholder="Personal site"
          value={values.name}
          data-name-input=""
          required
        />
      </div>
      {includeHandle && (
        <div class="field">
          <label htmlFor={`${idPrefix}-handle`}>Handle</label>
          <input
            id={`${idPrefix}-handle`}
            type="text"
            name="handle"
            placeholder="my-site"
            spellcheck={false}
            autocomplete="off"
            aria-describedby={`${idPrefix}-handle-hint`}
            value={values.handle ?? ""}
            data-handle-input=""
            required
          />
          <p id={`${idPrefix}-handle-hint`} class="field-hint">
            Short name for this site, used in its sign-in address. Lowercase letters, digits, and
            hyphens; 2–40 characters.
            {warnHandleChange &&
              " Changing it changes the sign-in address: apps must sign in again and scripts need new tokens."}
          </p>
          {serverBaseUrl && (
            <p class="field-hint">
              Sign-in address:{" "}
              <span data-signin-preview="" translate="no">
                {`${serverBaseUrl}/sites/${values.handle ?? ""}/`}
              </span>
            </p>
          )}
          <output class="field-hint" data-handle-status="" aria-live="polite"></output>
        </div>
      )}
      <div class="field">
        <label htmlFor={`${idPrefix}-url`}>Published site URL (optional)</label>
        <input
          id={`${idPrefix}-url`}
          {...urlInputProps}
          name="site_url"
          placeholder="https://example.com"
          aria-describedby={`${idPrefix}-url-hint`}
          value={values.siteUrl}
        />
        <p id={`${idPrefix}-url-hint`} class="field-hint">
          Your public website, where posts appear. Leave blank to use this site's sign-in address on
          {serverHost ? <span translate="no"> {serverHost}</span> : " this CMS"}.
        </p>
      </div>
      <div class="field">
        <label htmlFor={`${idPrefix}-media`}>Media base URL (optional)</label>
        <input
          id={`${idPrefix}-media`}
          {...urlInputProps}
          name="media_base_url"
          placeholder="https://media.example.com"
          aria-describedby={`${idPrefix}-media-hint`}
          value={values.mediaBaseUrl}
        />
        <p id={`${idPrefix}-media-hint`} class="field-hint">
          Custom domain for uploaded images. Leave blank to serve them from this CMS.
        </p>
      </div>
      <div class="field">
        <label htmlFor={`${idPrefix}-hook`}>Deploy hook URL (optional)</label>
        <input
          id={`${idPrefix}-hook`}
          {...urlInputProps}
          name="deploy_webhook_url"
          placeholder="https://api.cloudflare.com/…"
          aria-describedby={`${idPrefix}-hook-hint`}
          value={values.deployWebhookUrl}
        />
        <p id={`${idPrefix}-hook-hint`} class="field-hint">
          We send a POST here when published posts change, so your site rebuilds.
        </p>
      </div>
    </div>
  );
}

/** `/admin/sites` management page with scannable Site rows and `<details>` edit drawers. */
export function AdminSitesPage({
  sites,
  csrfToken,
  notice,
  createError,
  createValues,
  editingSiteId,
  editError,
  editValues,
  serverHost,
  serverBaseUrl = "",
  showSettings = false,
}: AdminSitesPageProps) {
  return (
    <PageShell
      title="Sites — Micropub CMS"
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <h1>Sites</h1>
        <p class="subtitle">
          The websites your posts publish to, with optional media domains and deploy hooks.
        </p>
      </div>

      <section class="panel" aria-labelledby="configured-sites-heading">
        <div class="panel-header">
          <h2 id="configured-sites-heading">Configured sites ({sites.length})</h2>
        </div>

        {sites.length === 0 ? (
          <div class="panel-body">
            <p class="muted">No sites yet. Add your first site below.</p>
          </div>
        ) : (
          <div class="site-list">
            {sites.map((site) => {
              const isEditingThis = editingSiteId === site.id;
              const formVals: SiteFormValues =
                isEditingThis && editValues
                  ? editValues
                  : {
                      name: site.name,
                      handle: site.slug,
                      siteUrl: site.siteUrl,
                      mediaBaseUrl: site.mediaBaseUrl ?? "",
                      deployWebhookUrl: site.deployWebhookUrl ?? "",
                    };

              return (
                <article key={site.id} class="site-item">
                  <div class="site-item-header">
                    <div class="site-item-main">
                      <div class="site-title-row">
                        <h3>
                          <a href={siteViewerPath(site.slug)}>{site.name}</a>
                        </h3>
                        {site.isDefault && <span class="tag tag-accent">Default</span>}
                      </div>
                      <div class="site-meta-row">
                        <a href={site.siteUrl} translate="no">
                          {site.siteUrl}
                        </a>
                        {site.mediaBaseUrl && (
                          <span class="tag" translate="no">
                            Media: {site.mediaBaseUrl}
                          </span>
                        )}
                        {site.deployWebhookUrl && <span class="tag">Deploy hook on</span>}
                      </div>
                      {serverBaseUrl && (
                        <div class="site-meta-row">
                          <span class="muted">Sign-in address</span>
                          <code id={`site-signin-${site.id}`} class="code-uri" translate="no">
                            {`${serverBaseUrl}/sites/${site.slug}/`}
                          </code>
                          <CopyButton targetId={`site-signin-${site.id}`} label="Copy" />
                        </div>
                      )}
                    </div>

                    <div class="actions">
                      <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "posts")}>
                        Posts
                      </a>
                      <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "media")}>
                        Media
                      </a>
                      <a
                        class="btn btn-sm btn-secondary"
                        href={siteViewerPath(site.slug, "tokens")}
                      >
                        Tokens
                      </a>
                      {!site.isDefault && (
                        <form method="post" action={`/admin/sites/${site.slug}/default/`}>
                          <input type="hidden" name="csrf_token" value={csrfToken} />
                          <input type="hidden" name="site_id" value={site.id} />
                          <button type="submit" class="btn btn-sm btn-secondary">
                            Set as default
                          </button>
                        </form>
                      )}
                      <ConfirmTriggerButton
                        dialogId={`delete-site-${site.id}`}
                        label="Delete site"
                        className="danger"
                      />
                    </div>
                  </div>

                  <details class="edit-drawer" open={isEditingThis}>
                    <summary>Edit site</summary>
                    <div class="stack-sm">
                      {isEditingThis && editError && (
                        <StatusBanner notice={{ tone: "error", text: editError }} />
                      )}
                      <form
                        method="post"
                        action={`/admin/sites/${site.slug}/`}
                        data-warn-unsaved="true"
                        class="stack-sm"
                        data-handle-form=""
                        data-server-base={serverBaseUrl}
                        data-exclude={site.id}
                      >
                        <input type="hidden" name="csrf_token" value={csrfToken} />
                        <input type="hidden" name="site_id" value={site.id} />
                        <SiteFormFields
                          idPrefix={`site-${site.id}`}
                          values={formVals}
                          serverHost={serverHost}
                          serverBaseUrl={serverBaseUrl}
                          includeHandle
                          warnHandleChange
                        />
                        <div class="actions">
                          <button type="submit" class="btn btn-primary">
                            Save changes
                          </button>
                        </div>
                      </form>
                    </div>
                  </details>

                  <ConfirmDialog
                    id={`delete-site-${site.id}`}
                    titleId={`delete-site-title-${site.id}`}
                    title={`Delete ${site.name}?`}
                    description={`This permanently deletes ${site.name} (${site.siteUrl}) and all posts belonging to it, and deletes its access tokens.`}
                    action={`/admin/sites/${site.slug}/delete/`}
                    csrfToken={csrfToken}
                    hiddenFields={{ site_id: site.id }}
                    confirmLabel="Delete site"
                  />
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section id="add-site" class="panel" aria-labelledby="add-site-heading">
        <div class="panel-header">
          <h2 id="add-site-heading">Add a site</h2>
        </div>
        <div class="panel-body">
          <details class="edit-drawer" open={sites.length === 0 || Boolean(createError)}>
            <summary>Site details</summary>
            <div class="stack-sm">
              {createError && <StatusBanner notice={{ tone: "error", text: createError }} />}
              <form
                method="post"
                action="/admin/sites"
                class="stack-sm"
                data-handle-form=""
                data-server-base={serverBaseUrl}
              >
                <input type="hidden" name="csrf_token" value={csrfToken} />
                <SiteFormFields
                  idPrefix="new-site"
                  values={{
                    name: createValues?.name ?? "",
                    handle: createValues?.handle ?? "",
                    siteUrl: createValues?.siteUrl ?? "",
                    mediaBaseUrl: createValues?.mediaBaseUrl ?? "",
                    deployWebhookUrl: createValues?.deployWebhookUrl ?? "",
                  }}
                  serverHost={serverHost}
                  serverBaseUrl={serverBaseUrl}
                  includeHandle
                />
                <label class="checkbox-row" for="new-site-default">
                  <input
                    id="new-site-default"
                    type="checkbox"
                    name="is_default"
                    value="true"
                    checked={Boolean(createValues?.isDefault)}
                  />
                  <span>Make default site</span>
                </label>
                <div class="actions">
                  <button type="submit" class="btn btn-primary">
                    Add site
                  </button>
                </div>
              </form>
            </div>
          </details>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/admin/sites` HTML document. */
export function renderAdminSitesPage(props: AdminSitesPageProps): string {
  return renderDocument(<AdminSitesPage {...props} />);
}

/** Props for a Site's Tokens page (`/admin/sites/:id/tokens`). */
export interface AdminTokensPageProps {
  site: SiteRecord;
  /** The Site's access tokens only. */
  tokens: readonly AccessTokenRecord[];
  csrfToken: string;
  statusFilter?: TokenStatusFilter;
  notice?: NoticeBanner | null;
  mintError?: string;
  mintValues?: MintTokenFormValues;
  showSettings?: boolean;
}

function TokenRow({ token, csrfToken }: { token: AccessTokenRecord; csrfToken: string }) {
  const isRevoked = Boolean(token.revokedAt);

  return (
    <article class={isRevoked ? "token-item token-item-revoked" : "token-item"}>
      <div class="token-item-header">
        <div class="token-item-main">
          <div class="token-title-row">
            <h3>{token.name}</h3>
            {isRevoked ? (
              <span class="tag">Revoked</span>
            ) : (
              <span class="tag tag-success">Active</span>
            )}
            <code translate="no">{token.scopes.join(" ")}</code>
          </div>
          <div class="token-meta-row muted">
            <span>
              {token.revokedAt && (
                <>
                  Revoked{" "}
                  <time data-relative="" datetime={token.revokedAt} title={token.revokedAt}>
                    {token.revokedAt}
                  </time>
                  {" · "}
                </>
              )}
              Last used:{" "}
              {token.lastUsedAt ? (
                <time data-relative="" datetime={token.lastUsedAt} title={token.lastUsedAt}>
                  {token.lastUsedAt}
                </time>
              ) : (
                "Never"
              )}{" "}
              · Created:{" "}
              <time data-relative="" datetime={token.createdAt} title={token.createdAt}>
                {token.createdAt}
              </time>
            </span>
          </div>
        </div>

        <div class="actions">
          {!isRevoked && (
            <ConfirmTriggerButton
              dialogId={`revoke-token-${token.id}`}
              label="Revoke"
              variant="secondary"
            />
          )}
          <ConfirmTriggerButton
            dialogId={`delete-token-${token.id}`}
            label="Delete"
            className="danger"
          />
        </div>
      </div>

      {!isRevoked && (
        <ConfirmDialog
          id={`revoke-token-${token.id}`}
          titleId={`revoke-token-title-${token.id}`}
          title={`Revoke ${token.name}?`}
          description={`Revoking "${token.name}" immediately stops any client or build consumer using it, while preserving its audit history.`}
          action={`/admin/tokens/${token.id}/revoke`}
          csrfToken={csrfToken}
          confirmLabel="Revoke token"
        />
      )}

      <ConfirmDialog
        id={`delete-token-${token.id}`}
        titleId={`delete-token-title-${token.id}`}
        title={`Delete ${token.name}?`}
        description={
          isRevoked
            ? `Permanently remove revoked token "${token.name}" and erase its audit record.`
            : `Deleting active token "${token.name}" immediately disconnects any client using it and permanently erases its audit history.`
        }
        action={`/admin/tokens/${token.id}/delete`}
        csrfToken={csrfToken}
        confirmLabel="Delete token"
      />
    </article>
  );
}

/** A Site's Tokens page with the create form, confirmation dialogs, and status filters. */
export function AdminTokensPage({
  site,
  tokens,
  csrfToken,
  statusFilter = "all",
  notice,
  mintError,
  mintValues,
  showSettings = false,
}: AdminTokensPageProps) {
  const tokensPath = siteViewerPath(site.slug, "tokens");
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const revokedTokens = tokens.filter((t) => Boolean(t.revokedAt));
  const selectedScopes = mintValues?.scopes ?? READ_WRITE_SCOPES;

  const showActive = statusFilter === "all" || statusFilter === "active";
  const showRevoked = statusFilter === "all" || statusFilter === "revoked";

  return (
    <PageShell
      title={`Access tokens — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <SiteViewerHeader
        site={site}
        active="tokens"
        heading={`Access tokens for ${site.name}`}
        subtitle="Create scoped tokens for Micropub clients and site builds, and revoke ones you no longer use."
      />

      <section id="mint-token" class="panel" aria-labelledby="mint-token-heading">
        <div class="panel-header">
          <h2 id="mint-token-heading">New access token</h2>
        </div>
        <div class="panel-body stack-sm">
          {mintError && <StatusBanner notice={{ tone: "error", text: mintError }} />}
          <form
            id="mint-token-form"
            method="post"
            action={tokensPath}
            data-require-scopes="true"
            class="stack-sm"
          >
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <input type="hidden" name="site_id" value={site.id} />
            <div class="form-grid">
              <div class="field">
                <label htmlFor="token-name">Name</label>
                <input
                  id="token-name"
                  type="text"
                  name="name"
                  autocomplete="off"
                  placeholder="OutPost on Mac"
                  value={mintValues?.name ?? ""}
                  required
                />
              </div>
            </div>

            <AccessPicker
              idPrefix="token"
              name="scopes"
              selectedScopes={selectedScopes}
              errorId="scopes-error"
            />

            <div class="actions">
              <button type="submit" class="btn btn-primary">
                Create token
              </button>
            </div>
          </form>
        </div>
      </section>

      <nav class="filter-bar" aria-label="Token status filter">
        <a
          href={`${tokensPath}?status=all`}
          class="filter-pill"
          aria-current={statusFilter === "all" ? "true" : undefined}
        >
          All ({tokens.length})
        </a>
        <a
          href={`${tokensPath}?status=active`}
          class="filter-pill"
          aria-current={statusFilter === "active" ? "true" : undefined}
        >
          Active ({activeTokens.length})
        </a>
        <a
          href={`${tokensPath}?status=revoked`}
          class="filter-pill"
          aria-current={statusFilter === "revoked" ? "true" : undefined}
        >
          Revoked ({revokedTokens.length})
        </a>
      </nav>

      {showActive && (
        <section class="panel" aria-labelledby="active-tokens-heading">
          <div class="panel-header">
            <h2 id="active-tokens-heading">Active tokens ({activeTokens.length})</h2>
          </div>
          {activeTokens.length === 0 ? (
            <div class="panel-body">
              <p class="muted">No active access tokens.</p>
            </div>
          ) : (
            <div class="token-list">
              {activeTokens.map((t) => (
                <TokenRow key={t.id} token={t} csrfToken={csrfToken} />
              ))}
            </div>
          )}
        </section>
      )}

      {showRevoked && (revokedTokens.length > 0 || statusFilter === "revoked") && (
        <section class="panel" aria-labelledby="revoked-tokens-heading">
          <div class="panel-header">
            <h2 id="revoked-tokens-heading">Revoked tokens ({revokedTokens.length})</h2>
          </div>
          {revokedTokens.length === 0 ? (
            <div class="panel-body">
              <p class="muted">No revoked access tokens.</p>
            </div>
          ) : (
            <div class="token-list">
              {revokedTokens.map((t) => (
                <TokenRow key={t.id} token={t} csrfToken={csrfToken} />
              ))}
            </div>
          )}
        </section>
      )}
    </PageShell>
  );
}

/** Renders a Site's Tokens page HTML document. */
export function renderAdminTokensPage(props: AdminTokensPageProps): string {
  return renderDocument(<AdminTokensPage {...props} />);
}

/** Props for newly minted access token reveal screen (`POST /admin/sites/:id/tokens` 201 HTML). */
export interface MintedTokenPageProps {
  plaintext: string;
  record: AccessTokenRecord;
  siteLabel: string;
  /** The token's Site Tokens page. */
  backHref: string;
  csrfToken: string;
  showSettings?: boolean;
}

/** Displays a newly minted plaintext Bearer token once with summary metadata and copy affordance. */
export function MintedTokenPage({
  plaintext,
  record,
  siteLabel,
  backHref,
  csrfToken,
  showSettings = false,
}: MintedTokenPageProps) {
  return (
    <PageShell
      title={`Access token created: ${record.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <div class="page-header">
        <h1>Access token created</h1>
        <p class="subtitle">Store this Bearer token securely in your client or CI environment.</p>
      </div>

      <div class="notice notice-warning" role="alert">
        <span>
          Copy this token now — it will not be shown again. Refreshing and resubmitting this page
          creates another token; this one stays active.
        </span>
      </div>

      <section class="panel" aria-labelledby="minted-token-heading">
        <div class="panel-header">
          <h2 id="minted-token-heading">Your new token</h2>
          <span class="tag tag-success">Active</span>
        </div>

        <div class="panel-body stack-sm">
          <div class="token-row">
            <span translate="no">
              <code id="minted-token">{plaintext}</code>
            </span>
            <CopyButton targetId="minted-token" label="Copy token" />
          </div>
        </div>

        <div class="kv-list">
          <div class="kv-row">
            <div class="kv-label">Name</div>
            <div class="kv-value">{record.name}</div>
          </div>
          <div class="kv-row">
            <div class="kv-label">Scopes</div>
            <div class="kv-value">
              <code translate="no">{record.scopes.join(" ")}</code>
            </div>
          </div>
          <div class="kv-row">
            <div class="kv-label">Site</div>
            <div class="kv-value">{siteLabel}</div>
          </div>
        </div>

        <div class="panel-footer">
          <a href={backHref} class="btn btn-secondary">
            Back to access tokens
          </a>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the minted access token reveal HTML document. */
export function renderMintedTokenPage(props: MintedTokenPageProps): string {
  return renderDocument(<MintedTokenPage {...props} />);
}

/** Props for `/auth` IndieAuth consent screen. */
export interface IndieAuthConsentPageProps {
  username: string;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  sites: readonly SiteRecord[];
  defaultSiteId: string | null;
  consentCsrfToken: string;
  /** When set, consent is locked to this Site: no picker, and the form posts to formAction. */
  lockedSite?: SiteRecord | null;
  formAction?: string;
}

/** IndieAuth 1.1 consent screen with editable plain-English scopes and clear primary/secondary action hierarchy. */
export function IndieAuthConsentPage({
  username,
  clientId,
  redirectUri,
  state,
  codeChallenge,
  codeChallengeMethod,
  sites,
  defaultSiteId,
  consentCsrfToken,
  lockedSite = null,
  formAction = "/auth",
}: IndieAuthConsentPageProps) {
  let clientHost = clientId;
  try {
    clientHost = new URL(clientId).host;
  } catch {
    // Fallback to raw string if URL host cannot be extracted
  }

  return (
    <PageShell title={`Authorize ${clientHost} — Micropub CMS`} showNav layout="centered">
      <section class="panel consent-panel" aria-labelledby="consent-heading">
        <div class="panel-header">
          <h2 id="consent-heading">IndieAuth consent</h2>
          <span class="tag">Signed in as {username}</span>
        </div>

        <div class="panel-body">
          <div class="auth-copy">
            <h1>Authorize application</h1>
            <p>
              <strong class="consent-host" translate="no">
                {clientHost}
              </strong>{" "}
              is requesting access to your Micropub server.
            </p>
          </div>

          <div class="kv-list kv-list-bordered">
            <div class="kv-row">
              <div class="kv-label">Client ID</div>
              <div class="kv-value">
                <code class="code-uri-wrap" translate="no">
                  {clientId}
                </code>
              </div>
            </div>
            <div class="kv-row">
              <div class="kv-label">Redirect URI</div>
              <div class="kv-value">
                <code class="code-uri-wrap" translate="no">
                  {redirectUri}
                </code>
              </div>
            </div>
          </div>

          {!lockedSite && sites.length === 0 && (
            <div class="notice notice-info">
              <span>
                <a href="/admin/sites">Add a site before authorizing apps.</a>
              </span>
            </div>
          )}

          {lockedSite && (
            <div class="notice notice-info">
              <span>
                Authorizing access to <strong>{lockedSite.name}</strong> only.
              </span>
            </div>
          )}

          <form
            id="indieauth-consent-form"
            method="post"
            action={formAction}
            data-require-scopes="true"
            class="stack-sm"
          >
            <input type="hidden" name="csrf_token" value={consentCsrfToken} />
            <input type="hidden" name="scope_submitted" value="1" />
            <input type="hidden" name="client_id" value={clientId} />
            <input type="hidden" name="redirect_uri" value={redirectUri} />
            <input type="hidden" name="state" value={state} />
            <input type="hidden" name="code_challenge" value={codeChallenge} />
            <input type="hidden" name="code_challenge_method" value={codeChallengeMethod} />

            {lockedSite && <input type="hidden" name="site_id" value={lockedSite.id} />}

            {!lockedSite && sites.length > 0 && (
              <div class="field">
                <label htmlFor="consent-site-id">Site</label>
                <select id="consent-site-id" name="site_id" required>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id} selected={s.id === defaultSiteId}>
                      {s.name} ({s.siteUrl})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <AccessPicker
              idPrefix="consent"
              name="scope"
              selectedScopes={READ_ONLY_SCOPES}
              errorId="consent-scopes-error"
            />
          </form>
        </div>

        <div class="panel-footer">
          <button
            type="submit"
            form="indieauth-consent-form"
            name="decision"
            value="deny"
            formnovalidate
            class="btn btn-secondary"
          >
            Deny
          </button>
          {(lockedSite || sites.length > 0) && (
            <button
              type="submit"
              form="indieauth-consent-form"
              name="decision"
              value="approve"
              class="btn btn-primary"
            >
              Authorize application
            </button>
          )}
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/auth` IndieAuth consent HTML document. */
export function renderIndieAuthConsentPage(props: IndieAuthConsentPageProps): string {
  return renderDocument(<IndieAuthConsentPage {...props} />);
}

/** Props for the Super Admin instance Settings page (`/admin/settings/`). */
export interface AdminSettingsPageProps {
  username: string;
  csrfToken: string;
  notice?: NoticeBanner | null;
  users: readonly UserWithStats[];
  reservedHandles: readonly ReservedHandle[];
}

function formatJoined(iso: string): string {
  return iso.slice(0, 10);
}

/** Instance Settings, visible only to the Super Admin. */
export function AdminSettingsPage({
  username,
  csrfToken,
  notice,
  users,
  reservedHandles,
}: AdminSettingsPageProps) {
  return (
    <PageShell
      title="Settings — Micropub CMS"
      showNav
      activeNav="settings"
      showSettings
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <h1>Settings</h1>
        <p class="subtitle">
          Instance-wide settings for this CMS, signed in as {username}. Only the Super Admin can
          manage them.
        </p>
      </div>

      <section class="panel" aria-labelledby="settings-users-heading">
        <div class="panel-header">
          <h2 id="settings-users-heading">Users ({users.length})</h2>
          <span class="muted">Read-only</span>
        </div>
        <div class="panel-body" id="settings-users-table">
          <table class="data-table">
            <thead>
              <tr>
                <th scope="col">GitHub username</th>
                <th scope="col">Role</th>
                <th scope="col">Sites</th>
                <th scope="col">Joined</th>
                <th scope="col">Last sign-in</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td translate="no">{u.username}</td>
                  <td>{u.role === "super_admin" ? "Super Admin" : "User"}</td>
                  <td>{u.siteCount}</td>
                  <td>{formatJoined(u.createdAt)}</td>
                  <td>{u.lastSignInAt ? formatJoined(u.lastSignInAt) : "Not recorded"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section class="panel" aria-labelledby="settings-reserved-heading">
        <div class="panel-header">
          <h2 id="settings-reserved-heading">Reserved handles ({reservedHandles.length})</h2>
        </div>
        <div class="panel-body stack-sm">
          <p class="subtitle">
            No new or renamed site may use these handles. Existing sites keep working.
          </p>
          <ul class="token-list">
            {reservedHandles.map(({ handle, revision }) => (
              <li key={handle} class="token-item">
                <div class="token-item-main">
                  <code translate="no">{handle}</code>
                </div>
                <div class="actions">
                  <form
                    method="post"
                    action="/admin/settings/reserved-handles/rename/"
                    class="inline-form"
                  >
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <input type="hidden" name="from" value={handle} />
                    <input type="hidden" name="revision" value={revision} />
                    <input
                      type="text"
                      name="to"
                      value={handle}
                      aria-label={`Rename reserved handle ${handle}`}
                      spellcheck={false}
                      autocomplete="off"
                    />
                    <button type="submit" class="btn btn-sm btn-secondary">
                      Rename
                    </button>
                  </form>
                  <form method="post" action="/admin/settings/reserved-handles/delete/">
                    <input type="hidden" name="csrf_token" value={csrfToken} />
                    <input type="hidden" name="handle" value={handle} />
                    <input type="hidden" name="revision" value={revision} />
                    <button type="submit" class="btn btn-sm danger">
                      Remove
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
          <form method="post" action="/admin/settings/reserved-handles/" class="inline-form">
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <input
              type="text"
              name="handle"
              placeholder="new-handle"
              aria-label="New reserved handle"
              spellcheck={false}
              autocomplete="off"
            />
            <button type="submit" class="btn btn-primary">
              Reserve handle
            </button>
          </form>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/admin/settings/` HTML document. */
export function renderAdminSettingsPage(props: AdminSettingsPageProps): string {
  return renderDocument(<AdminSettingsPage {...props} />);
}
