import { TOKEN_SCOPE_VALUES, type AccessTokenRecord } from "../auth/token-repo";
import type { SiteRecord } from "../sites/site-repo";
import {
  ConfirmDialog,
  ConfirmTriggerButton,
  CopyButton,
  PageShell,
  ScopeCheckboxes,
  StatusBanner,
  renderDocument,
} from "./components";
import type { NoticeBanner } from "./notices";

/** Filter modes for `/admin/tokens`. */
export type TokenStatusFilter = "all" | "active" | "revoked";

/** Submitted site form values preserved across validation re-renders. */
export interface SiteFormValues {
  name: string;
  siteUrl: string;
  mediaBaseUrl: string;
  deployWebhookUrl: string;
  isDefault?: boolean;
}

/** Submitted token mint form values preserved across validation re-renders. */
export interface MintTokenFormValues {
  name: string;
  scopes: string[];
  siteId: string;
}

/** Props for `/admin` overview page. */
export interface AdminOverviewPageProps {
  username: string;
  serverBaseUrl: string;
  sites: readonly SiteRecord[];
  tokens: readonly AccessTokenRecord[];
  csrfToken: string;
  notice?: NoticeBanner | null;
}

/** `/admin` overview dashboard showing summary counts, copyable endpoints, and discovery HTML tags. */
export function AdminOverviewPage({
  username,
  serverBaseUrl,
  sites,
  tokens,
  csrfToken,
  notice,
}: AdminOverviewPageProps) {
  const defaultSite = sites.find((s) => s.isDefault) ?? null;
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const revokedCount = tokens.length - activeTokens.length;
  const micropubUrl = `${serverBaseUrl}/micropub`;
  const indieAuthUrl = `${serverBaseUrl}/.well-known/oauth-authorization-server`;
  const discoveryTags = [
    `<link rel="micropub" href="${micropubUrl}" />`,
    `<link rel="indieauth-metadata" href="${indieAuthUrl}" />`,
  ].join("\n");

  return (
    <PageShell
      title="Admin — Micropub CMS"
      showNav
      activeNav="overview"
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
              Add Site
            </a>
            <a href="/admin/tokens#mint-token" class="btn btn-primary">
              Mint Access Token
            </a>
          </div>
        </div>
      </div>

      <section class="stats-grid" aria-label="Instance summary">
        <div class="stat-card">
          <span class="stat-label">Configured Sites</span>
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
          <div>
            <a href="/admin/sites" class="btn btn-sm btn-secondary">
              Manage Sites
            </a>
          </div>
        </div>

        <div class="stat-card">
          <span class="stat-label">Active Access Tokens</span>
          <span class="stat-value">{activeTokens.length}</span>
          <div class="stat-meta">
            {revokedCount > 0 ? (
              <span>{revokedCount} revoked token(s) in audit history.</span>
            ) : (
              <span>Issue scoped Bearer tokens for Micropub clients or static builds.</span>
            )}
          </div>
          <div>
            <a href="/admin/tokens" class="btn btn-sm btn-secondary">
              Manage Access Tokens
            </a>
          </div>
        </div>
      </section>

      <section class="panel" aria-labelledby="connection-details-heading">
        <div class="panel-header">
          <h2 id="connection-details-heading">IndieWeb Connection Details</h2>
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

        <div class="code-block-row">
          <div class="page-header-row">
            <span class="muted">
              Paste into your static site <code>&lt;head&gt;</code> for IndieAuth &amp; Micropub
              discovery:
            </span>
            <CopyButton targetId="overview-discovery-tags" label="Copy Tags" />
          </div>
          <pre id="overview-discovery-tags" translate="no">
            {discoveryTags}
          </pre>
        </div>
      </section>

      <section class="panel" aria-labelledby="session-security-heading">
        <div class="panel-header">
          <h2 id="session-security-heading">Session Security</h2>
        </div>
        <div class="panel-body">
          <div class="page-header-row">
            <p class="subtitle">
              Revoke all active browser admin sessions across every device (access tokens remain
              active).
            </p>
            <form method="post" action="/admin/logout-all">
              <input type="hidden" name="csrf_token" value={csrfToken} />
              <button type="submit" class="btn btn-secondary">
                Sign Out All Sessions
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
}: AdminSitesPageProps) {
  return (
    <PageShell
      title="Sites — Micropub CMS"
      showNav
      activeNav="sites"
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <h1>Sites</h1>
        <p class="subtitle">
          Configure publishing targets for Micropub posts, optional R2 media domains, and deploy
          hooks.
        </p>
      </div>

      <section class="panel" aria-labelledby="configured-sites-heading">
        <div class="panel-header">
          <h2 id="configured-sites-heading">Configured Sites ({sites.length})</h2>
        </div>

        {sites.length === 0 ? (
          <div class="panel-body">
            <p class="muted">No sites configured yet. Add your first site below.</p>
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
                      siteUrl: site.siteUrl,
                      mediaBaseUrl: site.mediaBaseUrl ?? "",
                      deployWebhookUrl: site.deployWebhookUrl ?? "",
                    };

              return (
                <article key={site.id} class="site-item">
                  <div class="site-item-header">
                    <div class="site-item-main">
                      <div class="site-title-row">
                        <h3>{site.name}</h3>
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
                        {site.deployWebhookUrl && <span class="tag">Deploy Hook Configured</span>}
                      </div>
                    </div>

                    <div class="actions">
                      <a class="btn btn-sm btn-secondary" href={`/admin/sites/${site.id}/posts`}>
                        Posts
                      </a>
                      <a class="btn btn-sm btn-secondary" href={`/admin/sites/${site.id}/media`}>
                        Media
                      </a>
                      {!site.isDefault && (
                        <form method="post" action={`/admin/sites/${site.id}/default`}>
                          <input type="hidden" name="csrf_token" value={csrfToken} />
                          <button type="submit" class="btn btn-sm btn-secondary">
                            Set as Default
                          </button>
                        </form>
                      )}
                      <ConfirmTriggerButton
                        dialogId={`delete-site-${site.id}`}
                        label="Delete Site"
                        className="danger"
                      />
                    </div>
                  </div>

                  <details class="edit-drawer" open={isEditingThis}>
                    <summary>Edit Site</summary>
                    <div class="stack-sm">
                      {isEditingThis && editError && (
                        <StatusBanner notice={{ tone: "error", text: editError }} />
                      )}
                      <form
                        method="post"
                        action={`/admin/sites/${site.id}`}
                        data-warn-unsaved="true"
                        class="stack-sm"
                      >
                        <input type="hidden" name="csrf_token" value={csrfToken} />
                        <div class="form-grid">
                          <div class="field">
                            <label htmlFor={`site-name-${site.id}`}>Name</label>
                            <input
                              id={`site-name-${site.id}`}
                              type="text"
                              name="name"
                              value={formVals.name}
                              required
                            />
                          </div>
                          <div class="field">
                            <label htmlFor={`site-url-${site.id}`}>Site URL</label>
                            <input
                              id={`site-url-${site.id}`}
                              type="url"
                              inputmode="url"
                              spellcheck={false}
                              autocomplete="off"
                              name="site_url"
                              placeholder="https://example.com…"
                              value={formVals.siteUrl}
                              required
                            />
                          </div>
                          <div class="field">
                            <label htmlFor={`site-media-${site.id}`}>
                              Media Base URL (optional)
                            </label>
                            <input
                              id={`site-media-${site.id}`}
                              type="url"
                              inputmode="url"
                              spellcheck={false}
                              autocomplete="off"
                              name="media_base_url"
                              placeholder="https://media.example.com…"
                              value={formVals.mediaBaseUrl}
                            />
                          </div>
                          <div class="field">
                            <label htmlFor={`site-hook-${site.id}`}>
                              Deploy Hook URL (optional)
                            </label>
                            <input
                              id={`site-hook-${site.id}`}
                              type="url"
                              inputmode="url"
                              spellcheck={false}
                              autocomplete="off"
                              name="deploy_webhook_url"
                              placeholder="https://api.cloudflare.com/…"
                              value={formVals.deployWebhookUrl}
                            />
                          </div>
                        </div>
                        <div class="actions">
                          <button type="submit" class="btn btn-primary">
                            Save Changes
                          </button>
                        </div>
                      </form>
                    </div>
                  </details>

                  <ConfirmDialog
                    id={`delete-site-${site.id}`}
                    titleId={`delete-site-title-${site.id}`}
                    title={`Delete ${site.name}?`}
                    description={`This permanently deletes ${site.name} (${site.siteUrl}) and all posts belonging to it, and revokes any access tokens pinned exclusively to this site.`}
                    action={`/admin/sites/${site.id}/delete`}
                    csrfToken={csrfToken}
                    confirmLabel="Delete Site"
                  />
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section id="add-site" class="panel" aria-labelledby="add-site-heading">
        <div class="panel-header">
          <h2 id="add-site-heading">Add Site</h2>
        </div>
        <div class="panel-body">
          <details class="edit-drawer" open={sites.length === 0 || Boolean(createError)}>
            <summary>Configure a New Site</summary>
            <div class="stack-sm">
              {createError && <StatusBanner notice={{ tone: "error", text: createError }} />}
              <form method="post" action="/admin/sites" class="stack-sm">
                <input type="hidden" name="csrf_token" value={csrfToken} />
                <div class="form-grid">
                  <div class="field">
                    <label htmlFor="new-site-name">Name</label>
                    <input
                      id="new-site-name"
                      type="text"
                      name="name"
                      placeholder="Personal Site…"
                      value={createValues?.name ?? ""}
                      required
                    />
                  </div>
                  <div class="field">
                    <label htmlFor="new-site-url">Site URL</label>
                    <input
                      id="new-site-url"
                      type="url"
                      inputmode="url"
                      spellcheck={false}
                      autocomplete="off"
                      name="site_url"
                      placeholder="https://example.com…"
                      value={createValues?.siteUrl ?? ""}
                      required
                    />
                  </div>
                  <div class="field">
                    <label htmlFor="new-site-media">Media Base URL (optional)</label>
                    <input
                      id="new-site-media"
                      type="url"
                      inputmode="url"
                      spellcheck={false}
                      autocomplete="off"
                      name="media_base_url"
                      placeholder="https://media.example.com…"
                      value={createValues?.mediaBaseUrl ?? ""}
                    />
                  </div>
                  <div class="field">
                    <label htmlFor="new-site-hook">Deploy Hook URL (optional)</label>
                    <input
                      id="new-site-hook"
                      type="url"
                      inputmode="url"
                      spellcheck={false}
                      autocomplete="off"
                      name="deploy_webhook_url"
                      placeholder="https://api.cloudflare.com/…"
                      value={createValues?.deployWebhookUrl ?? ""}
                    />
                  </div>
                </div>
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
                    Create Site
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

/** Props for `/admin/tokens` management page. */
export interface AdminTokensPageProps {
  tokens: readonly AccessTokenRecord[];
  sites: readonly SiteRecord[];
  csrfToken: string;
  statusFilter?: TokenStatusFilter;
  notice?: NoticeBanner | null;
  mintError?: string;
  mintValues?: MintTokenFormValues;
}

function TokenRow({
  token,
  siteNameById,
  csrfToken,
}: {
  token: AccessTokenRecord;
  siteNameById: ReadonlyMap<string, string>;
  csrfToken: string;
}) {
  const siteLabel = token.siteId ? (siteNameById.get(token.siteId) ?? token.siteId) : "All sites";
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
          <div class="token-meta-row">
            <span>
              Site: {siteLabel} · Status:{" "}
              {token.revokedAt ? (
                <>
                  Revoked (
                  <time data-relative="" datetime={token.revokedAt} title={token.revokedAt}>
                    {token.revokedAt}
                  </time>
                  )
                </>
              ) : (
                "Active"
              )}
            </span>
          </div>
          <div class="token-meta-row muted">
            <span>
              Last seen:{" "}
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
          confirmLabel="Revoke Token"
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
        confirmLabel="Delete Token"
      />
    </article>
  );
}

/** `/admin/tokens` management page with scope presets, confirmation dialogs, and status filters. */
export function AdminTokensPage({
  tokens,
  sites,
  csrfToken,
  statusFilter = "all",
  notice,
  mintError,
  mintValues,
}: AdminTokensPageProps) {
  const siteNameById = new Map(sites.map((s) => [s.id, s.name]));
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const revokedTokens = tokens.filter((t) => Boolean(t.revokedAt));
  const selectedScopes = mintValues?.scopes ?? TOKEN_SCOPE_VALUES;

  const showActive = statusFilter === "all" || statusFilter === "active";
  const showRevoked = statusFilter === "all" || statusFilter === "revoked";

  return (
    <PageShell
      title="Access Tokens — Micropub CMS"
      showNav
      activeNav="tokens"
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <div class="page-header-row">
          <div>
            <h1>Access Tokens</h1>
            <p class="subtitle">
              Mint scoped Bearer tokens for Micropub clients and static site consumers, or revoke
              and audit existing tokens.
            </p>
          </div>
          <nav class="filter-bar" aria-label="Token status filter">
            <a
              href="/admin/tokens?status=all"
              class="filter-pill"
              aria-current={statusFilter === "all" ? "true" : undefined}
            >
              All ({tokens.length})
            </a>
            <a
              href="/admin/tokens?status=active"
              class="filter-pill"
              aria-current={statusFilter === "active" ? "true" : undefined}
            >
              Active ({activeTokens.length})
            </a>
            <a
              href="/admin/tokens?status=revoked"
              class="filter-pill"
              aria-current={statusFilter === "revoked" ? "true" : undefined}
            >
              Revoked ({revokedTokens.length})
            </a>
          </nav>
        </div>
      </div>

      <section id="mint-token" class="panel" aria-labelledby="mint-token-heading">
        <div class="panel-header">
          <h2 id="mint-token-heading">Mint Access Token</h2>
        </div>
        <div class="panel-body stack-sm">
          {mintError && <StatusBanner notice={{ tone: "error", text: mintError }} />}
          <form
            id="mint-token-form"
            method="post"
            action="/admin/tokens"
            data-require-scopes="true"
            class="stack-sm"
          >
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <div class="form-grid">
              <div class="field">
                <label htmlFor="token-name">Name</label>
                <input
                  id="token-name"
                  type="text"
                  name="name"
                  autocomplete="off"
                  placeholder="OutPost Mac…"
                  value={mintValues?.name ?? ""}
                  required
                />
              </div>
              <div class="field">
                <label htmlFor="token-site">Pin to Site (optional)</label>
                <select id="token-site" name="site_id">
                  <option value="" selected={!mintValues?.siteId}>
                    All sites (use default / mp-destination)
                  </option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id} selected={mintValues?.siteId === s.id}>
                      {s.name} ({s.siteUrl})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <ScopeCheckboxes
              idPrefix=""
              legend="Scopes"
              name="scopes"
              selectedScopes={selectedScopes}
              showPresets
              errorId="scopes-error"
            />

            <div class="actions">
              <button type="submit" class="btn btn-primary">
                Mint Access Token
              </button>
            </div>
          </form>
        </div>
      </section>

      {showActive && (
        <section class="panel" aria-labelledby="active-tokens-heading">
          <div class="panel-header">
            <h2 id="active-tokens-heading">Active Tokens ({activeTokens.length})</h2>
          </div>
          {activeTokens.length === 0 ? (
            <div class="panel-body">
              <p class="muted">No active access tokens.</p>
            </div>
          ) : (
            <div class="token-list">
              {activeTokens.map((t) => (
                <TokenRow key={t.id} token={t} siteNameById={siteNameById} csrfToken={csrfToken} />
              ))}
            </div>
          )}
        </section>
      )}

      {showRevoked && (revokedTokens.length > 0 || statusFilter === "revoked") && (
        <section class="panel" aria-labelledby="revoked-tokens-heading">
          <div class="panel-header">
            <h2 id="revoked-tokens-heading">Revoked Tokens ({revokedTokens.length})</h2>
          </div>
          {revokedTokens.length === 0 ? (
            <div class="panel-body">
              <p class="muted">No revoked access tokens.</p>
            </div>
          ) : (
            <div class="token-list">
              {revokedTokens.map((t) => (
                <TokenRow key={t.id} token={t} siteNameById={siteNameById} csrfToken={csrfToken} />
              ))}
            </div>
          )}
        </section>
      )}
    </PageShell>
  );
}

/** Renders the `/admin/tokens` HTML document. */
export function renderAdminTokensPage(props: AdminTokensPageProps): string {
  return renderDocument(<AdminTokensPage {...props} />);
}

/** Props for newly minted access token reveal screen (`POST /admin/tokens` 201 HTML). */
export interface MintedTokenPageProps {
  plaintext: string;
  record: AccessTokenRecord;
  siteLabel: string;
  csrfToken: string;
}

/** Displays a newly minted plaintext Bearer token once with summary metadata and copy affordance. */
export function MintedTokenPage({ plaintext, record, siteLabel, csrfToken }: MintedTokenPageProps) {
  return (
    <PageShell
      title="Access Token Minted — Micropub CMS"
      showNav
      activeNav="tokens"
      csrfToken={csrfToken}
    >
      <div class="page-header">
        <h1>Access Token Minted</h1>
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
          <h2 id="minted-token-heading">One-Time Token Secret</h2>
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
          <a href="/admin/tokens" class="btn btn-secondary">
            Back to Access Tokens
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
  requestedScopes: readonly string[];
  sites: readonly SiteRecord[];
  consentCsrfToken: string;
}

/** IndieAuth 1.1 consent screen with editable plain-English scopes and clear primary/secondary action hierarchy. */
export function IndieAuthConsentPage({
  username,
  clientId,
  redirectUri,
  state,
  codeChallenge,
  codeChallengeMethod,
  requestedScopes,
  sites,
  consentCsrfToken,
}: IndieAuthConsentPageProps) {
  let clientHost = clientId;
  try {
    clientHost = new URL(clientId).host;
  } catch {
    // Fallback to raw string if URL host cannot be extracted
  }

  return (
    <PageShell title="Authorize Application — Micropub CMS" showNav layout="centered">
      <section class="panel consent-panel" aria-labelledby="consent-heading">
        <div class="panel-header">
          <h2 id="consent-heading">IndieAuth Consent</h2>
          <span class="tag">Signed in as {username}</span>
        </div>

        <div class="panel-body">
          <div class="auth-copy">
            <h1>Authorize Application</h1>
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

          {sites.length === 0 && (
            <div class="notice notice-info">
              <span>
                You have not configured any Sites yet. <a href="/admin/sites">Configure a site</a>{" "}
                before publishing.
              </span>
            </div>
          )}

          <form
            id="indieauth-consent-form"
            method="post"
            action="/auth"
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

            {sites.length > 0 && (
              <div class="field">
                <label htmlFor="consent-site-id">Pin to Site (optional)</label>
                <select id="consent-site-id" name="site_id">
                  <option value="">Default site (or use mp-destination)</option>
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.siteUrl})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <ScopeCheckboxes
              idPrefix="consent"
              name="scope"
              legend="Permissions Requested"
              selectedScopes={requestedScopes}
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
          <button
            type="submit"
            form="indieauth-consent-form"
            name="decision"
            value="approve"
            class="btn btn-primary"
          >
            Authorize Application
          </button>
        </div>
      </section>
    </PageShell>
  );
}

/** Renders the `/auth` IndieAuth consent HTML document. */
export function renderIndieAuthConsentPage(props: IndieAuthConsentPageProps): string {
  return renderDocument(<IndieAuthConsentPage {...props} />);
}
