import type { AccessTokenRecord } from "../auth/token-repo";
import type { UserWithStats } from "../auth/user-repo";
import type { ReservedHandle } from "../sites/reserved-handle-repo";
import type { SiteRecord } from "../sites/site-repo";
import { threadsRenewalFailing } from "../syndication/threads";
import {
  ConfirmDialog,
  ConfirmTriggerButton,
  ConnectionDetails,
  CopyButton,
  PageShell,
  AccessPicker,
  READ_ONLY_SCOPES,
  AdminDialog,
  DialogClose,
  StatusBanner,
  renderDocument,
} from "./components";
import type { NoticeBanner } from "./notices";
import { SiteViewerHeader, siteViewerPath } from "./viewer-pages";

/** Filter modes for a Site's Tokens page. */
export type TokenStatusFilter = "all" | "active" | "revoked";

/** Submitted site form values preserved across validation re-renders. */
export interface SiteFormValues {
  locationLookup?: boolean;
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

/** Props for `/admin/sites` page. */
export interface AdminSitesPageProps {
  sites: readonly SiteRecord[];
  csrfToken: string;
  notice?: NoticeBanner | null;
  createError?: string;
  createValues?: SiteFormValues;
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
            Short name for this site, used in its IndieAuth endpoint. Lowercase letters, digits, and
            hyphens; 2–40 characters.
            {warnHandleChange &&
              " Changing it changes the IndieAuth endpoint: apps must sign in again and scripts need new tokens."}
          </p>
          {serverBaseUrl && (
            <p class="field-hint">
              IndieAuth endpoint:{" "}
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
          The base URL for new posts. Leave blank to use this site's IndieAuth endpoint on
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

export function AdminSitesPage({
  sites,
  csrfToken,
  notice,
  createError,
  createValues,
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
      <div class="page-header-row">
        <h1>Sites</h1>
        <a class="btn btn-primary" href="#add-site">
          Add site
        </a>
      </div>
      <section class="panel" aria-label="Publishing sites">
        {sites.length === 0 ? (
          <p class="empty-state">No sites yet.</p>
        ) : (
          <ul class="site-list">
            {sites.map((site) => (
              <li key={site.id} class="site-item">
                <div class="site-item-header">
                  <div class="site-item-main">
                    <div class="site-title-row">
                      <h2>{site.name}</h2>
                      {site.isDefault && <span class="tag tag-accent">Default</span>}
                    </div>
                  </div>
                  <nav class="actions" aria-label={`Actions for ${site.name}`}>
                    <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "posts")}>
                      Posts
                    </a>
                    <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "media")}>
                      Media
                    </a>
                    <a class="btn btn-sm btn-secondary" href={siteViewerPath(site.slug, "tokens")}>
                      Tokens
                    </a>
                    <a class="btn btn-sm btn-secondary" href={siteEditPath(site.slug)}>
                      Edit site details
                    </a>
                  </nav>
                </div>
                <ConnectionDetails
                  serverBaseUrl={serverBaseUrl}
                  handle={site.slug}
                  siteUrl={site.siteUrl}
                  idPrefix={`site-${site.id}`}
                  kinds={["signin", "site", "base"]}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <details id="add-site" class="edit-drawer add-site" open={Boolean(createError)}>
        <summary>Add a site</summary>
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
    </PageShell>
  );
}

export function renderAdminSitesPage(props: AdminSitesPageProps): string {
  return renderDocument(<AdminSitesPage {...props} />);
}

export function siteEditPath(handle: string): string {
  return `${siteViewerPath(handle)}edit/`;
}

export interface AdminSiteEditPageProps {
  mapsConfigured: boolean;
  threads?: import("../syndication/threads").ThreadsConnection | null;
  threadsNotice?: string;
  bluesky?: import("../syndication/account").Connection | null;
  syndicationError?: string;
  syndicationNotice?: string;
  site: SiteRecord;
  csrfToken: string;
  serverBaseUrl: string;
  showSettings?: boolean;
  error?: string;
  values?: SiteFormValues;
  conflict?: boolean;
  editRevision?: string;
}

function threadsFailure(notice?: string) {
  if (notice === "failed-stories")
    return "Check Instagram Stories and select Reconnect Threads to grant permission. Then check it again and save.";
  if (notice === "failed-permissions")
    return "Reconnect Threads and allow the CMS to publish posts.";
  if (!notice?.startsWith("failed")) return;
  if (notice === "failed-consent")
    return "Threads did not return authorization. Start a new connection and allow access.";
  if (notice === "failed-conflict")
    return "The saved Threads account changed. Reload before reconnecting.";
  if (notice === "failed-save")
    return "The CMS could not save the Threads connection. Check Worker configuration and database access.";
  const match = /^failed-(code|exchange|profile)(?:-(\d{3})(?:-(\d+)(?:-(\d+))?)?)?$/.exec(notice);
  if (!match) return "Could not verify Threads. Reconnect and authorize the account.";
  const [, stage, status, code, subcode] = match;
  const label =
    stage === "code"
      ? "code exchange"
      : stage === "exchange"
        ? "long-lived token exchange"
        : "profile lookup";
  const meta = code ? `, Meta ${code}${subcode ? `/${subcode}` : ""}` : "";
  const detail = status ? ` (HTTP ${status}${meta})` : "";
  return `Threads ${label} failed${detail}. ${stage === "profile" ? "Check threads_basic access." : "Check the Threads app credentials and start a new connection."}`;
}

export function renderAdminSiteEditPage({
  mapsConfigured,
  threads,
  threadsNotice,
  bluesky,
  syndicationError,
  syndicationNotice,
  site,
  csrfToken,
  serverBaseUrl,
  showSettings,
  error,
  values = {
    name: site.name,
    handle: site.slug,
    siteUrl: site.siteUrl,
    mediaBaseUrl: site.mediaBaseUrl ?? "",
    deployWebhookUrl: site.deployWebhookUrl ?? "",
    isDefault: site.isDefault,
  },
  conflict = false,
  editRevision = String(site.editRevision),
}: AdminSiteEditPageProps): string {
  const sitePath = siteViewerPath(site.slug);
  const threadsError = threadsFailure(threadsNotice);
  const siteFieldId = `site-${site.id}`;
  const deleteDialogId = `delete-site-${site.id}`;
  return renderDocument(
    <PageShell
      title={`Edit site details — ${site.name} — Micropub CMS`}
      showNav
      activeNav="sites"
      showSettings={showSettings}
      csrfToken={csrfToken}
    >
      <div class="page-header">
        <nav class="breadcrumb" aria-label="Breadcrumb">
          <a href="/admin/sites">Sites</a>
        </nav>
        <h1>Edit site details</h1>
        <div class="site-title-row">
          <span class="subtitle">{site.name}</span>
          {site.isDefault && <span class="tag tag-accent">Default</span>}
        </div>
      </div>
      {error && <StatusBanner notice={{ tone: "error", text: error }} />}
      <form
        class="panel"
        method="post"
        action={sitePath}
        data-warn-unsaved={conflict ? undefined : "true"}
        data-handle-form=""
        data-server-base={serverBaseUrl}
        data-exclude={site.id}
      >
        <div class="panel-body stack-sm">
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <input type="hidden" name="site_id" value={site.id} />
          <input type="hidden" name="site_edit_revision" value={editRevision} />
          <SiteFormFields
            idPrefix={siteFieldId}
            values={values}
            serverHost={new URL(serverBaseUrl).host}
            serverBaseUrl={serverBaseUrl}
            includeHandle
            warnHandleChange
          />
          {!site.isDefault && (
            <label class="checkbox-row">
              <input type="checkbox" name="is_default" value="true" checked={values.isDefault} />
              <span>Make default site</span>
            </label>
          )}
          <div>
            <input type="hidden" name="location_lookup_present" value="true" />
            <label class="checkbox-row">
              <input
                type="checkbox"
                name="location_lookup"
                value="true"
                checked={values.locationLookup ?? site.locationLookup}
                disabled={!mapsConfigured && !site.locationLookup}
                aria-describedby="location-help"
              />
              <span>Look up photo locations with Maps.co</span>
            </label>
            <p class="muted" id="location-help">
              {!mapsConfigured && (
                <strong>Lookups paused: the Worker has no Maps.co API key. </strong>
              )}
              Sends GPS coordinates from new uploads to Maps.co to find the city, region and
              country. Turning this off keeps previously saved locations.
            </p>
          </div>
        </div>
        <div class="panel-footer actions">
          <a href="/admin/sites" class="btn btn-secondary">
            Cancel
          </a>
          {conflict ? (
            <a href={siteEditPath(site.slug)} class="btn btn-primary">
              Reload site details
            </a>
          ) : (
            <button type="submit" class="btn btn-primary">
              Save changes
            </button>
          )}
        </div>
      </form>

      <form
        class="panel"
        id="syndication"
        method="post"
        action={`${sitePath}syndication/#syndication`}
      >
        <div class="panel-header">
          <h2>Syndication</h2>
        </div>
        <div class="panel-body stack-sm">
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <input type="hidden" name="site_id" value={site.id} />
          <input type="hidden" name="revision" value={bluesky?.revision ?? 0} />
          <p>Bluesky · {bluesky ? "Connected" : "Not connected"}</p>
          {bluesky && syndicationNotice === "verified" && (
            <StatusBanner
              notice={{ tone: "success", text: `Bluesky verified @${bluesky.handle}.` }}
            />
          )}
          {bluesky && syndicationNotice === "saved" && (
            <StatusBanner notice={{ tone: "success", text: "Syndication settings saved." }} />
          )}
          {!bluesky && (
            <ol>
              <li>
                Open{" "}
                <a
                  href="https://bsky.app/settings/app-passwords"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Bluesky App Passwords
                </a>{" "}
                and create an app password named “Micropub CMS”. Leave direct message access off.
              </li>
              <li>
                Enter your full handle (for example, <code>alex.bsky.social</code>) and paste the
                app password below. Keep your regular Bluesky password private.
              </li>
              <li>
                Check <strong>Share all new posts on Bluesky</strong> and select{" "}
                <strong>Save syndication</strong> to start sharing.
              </li>
            </ol>
          )}
          {syndicationError && <StatusBanner notice={{ tone: "error", text: syndicationError }} />}
          <div class="field">
            <label htmlFor="bluesky-handle">Bluesky handle</label>
            <input
              id="bluesky-handle"
              name="handle"
              required
              value={bluesky?.handle ?? ""}
              autocomplete="off"
            />
          </div>
          <div class="field">
            <label htmlFor="bluesky-password">App password</label>
            <input
              id="bluesky-password"
              type="password"
              name="app_password"
              autocomplete="new-password"
              required={!bluesky}
            />
            {bluesky && <p class="field-hint">Leave blank to keep the saved app password.</p>}
          </div>
          <label class="checkbox-row">
            <input type="checkbox" name="enabled" value="1" checked={Boolean(bluesky?.enabled)} />
            <span>Share all new posts on Bluesky</span>
          </label>
          <p class="field-hint">
            Each new post is shared once its public link works. Check Post Details for the Bluesky
            link or to retry a failed share.
          </p>
        </div>
        <div class="panel-footer actions">
          <button class="btn btn-primary" type="submit">
            Save syndication
          </button>
          {bluesky && (
            <button class="btn btn-secondary" type="submit" name="action" value="verify">
              Verify saved connection
            </button>
          )}
        </div>
      </form>

      {threads !== undefined && (
        <form id="threads" class="panel" method="post" action={`${sitePath}threads/`}>
          <div class="panel-header">
            <h2>Threads</h2>
          </div>
          <div class="panel-body stack-sm">
            <input type="hidden" name="csrf_token" value={csrfToken} />
            <input type="hidden" name="site_id" value={site.id} />
            <input type="hidden" name="revision" value={threads?.revision ?? 0} />
            {threads ? (
              <p>
                @{threads.username} ·{" "}
                {threads.expires_at <= Date.now() ? "Expired" : "Access expires"}{" "}
                {new Date(threads.expires_at).toISOString().slice(0, 10)} UTC
              </p>
            ) : (
              <p>Not connected</p>
            )}
            {threads && threadsRenewalFailing(threads.expires_at) && (
              <StatusBanner
                notice={{
                  tone: "error",
                  text: "Threads access could not be renewed automatically. Select Reconnect Threads to keep sharing.",
                }}
              />
            )}
            {threadsError && (
              <StatusBanner
                notice={{
                  tone: "error",
                  text: threadsError,
                }}
              />
            )}
            {threads && threadsNotice === "verified" && (
              <StatusBanner
                notice={{ tone: "success", text: `Threads verified @${threads.username}.` }}
              />
            )}
            {threads && threadsNotice === "saved" && (
              <StatusBanner
                notice={{
                  tone: "success",
                  text: threads.instagram_stories
                    ? "Threads sharing and Instagram Stories for photos enabled."
                    : `Threads sharing ${threads.enabled ? "enabled" : "disabled"}.`,
                }}
              />
            )}
            {threads && (
              <label class="checkbox-row">
                <input
                  type="checkbox"
                  name="enabled"
                  value="1"
                  checked={Boolean(threads.enabled)}
                />
                <span>Share all new posts on Threads</span>
              </label>
            )}
            <label class="checkbox-row">
              <input
                type="checkbox"
                name="instagram_stories"
                value="1"
                checked={Boolean(threads?.instagram_stories)}
              />
              <span>Also share Photo posts to Instagram Stories</span>
            </label>
            <p class="field-hint">
              Uses the Instagram account linked to Threads. To grant access, check this option
              before connecting or reconnecting. After connecting, select both options and save.
            </p>
            <p class="field-hint">
              {threads
                ? "New posts are shared once their public links work. Check Post Details for results and retries."
                : "Connect through Meta, then enable sharing for this site."}
            </p>
          </div>
          <div class="panel-footer actions">
            {threads && (
              <button class="btn btn-primary" name="action" value="save" type="submit">
                Save Threads settings
              </button>
            )}
            <button
              class={threads ? "btn btn-secondary" : "btn btn-primary"}
              name="action"
              value="connect"
              type="submit"
            >
              {threads ? "Reconnect Threads" : "Connect Threads"}
            </button>
            {threads && (
              <button class="btn btn-secondary" name="action" value="verify" type="submit">
                Verify Threads
              </button>
            )}
          </div>
        </form>
      )}

      <details class="edit-drawer" open>
        <summary>IndieWeb connection details</summary>
        <ConnectionDetails
          serverBaseUrl={serverBaseUrl}
          handle={site.slug}
          siteUrl={site.siteUrl}
          idPrefix={`site-${site.id}`}
          kinds={["signin", "site", "base"]}
        />
      </details>

      <section class="panel" aria-labelledby="site-delete-heading">
        <div class="panel-body page-header-row">
          <div>
            <h2 id="site-delete-heading">Delete site</h2>
            <p class="muted">Permanently delete this site, its posts, and its access tokens.</p>
          </div>
          <ConfirmTriggerButton
            dialogId={deleteDialogId}
            label="Delete site"
            className="btn btn-quiet-danger"
          />
        </div>
      </section>
      <ConfirmDialog
        id={deleteDialogId}
        title={`Delete ${site.name}?`}
        description={`This permanently deletes ${site.name}, its posts, and its access tokens.`}
        action={`${sitePath}delete/`}
        csrfToken={csrfToken}
        hiddenFields={{ site_id: site.id }}
        confirmLabel="Delete site"
      />
    </PageShell>,
  );
}

/** Props for a Site's Tokens page (`/admin/sites/:id/tokens`). */
export interface AdminTokensPageProps {
  site: SiteRecord;
  /** The Site's access tokens only. */
  tokens: readonly AccessTokenRecord[];
  csrfToken: string;
  serverBaseUrl: string;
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
            className="btn btn-sm btn-quiet-danger"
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
  serverBaseUrl,
  statusFilter = "all",
  notice,
  mintError,
  mintValues,
  showSettings = false,
}: AdminTokensPageProps) {
  const tokensPath = siteViewerPath(site.slug, "tokens");
  const activeTokens = tokens.filter((t) => !t.revokedAt);
  const revokedTokens = tokens.filter((t) => Boolean(t.revokedAt));
  const selectedScopes = mintValues?.scopes ?? READ_ONLY_SCOPES;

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
      <SiteViewerHeader site={site} active="tokens" heading="Tokens" />

      <div class="page-header-row token-toolbar">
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
        <ConfirmTriggerButton
          dialogId="mint-token"
          label="New access token"
          className="btn btn-primary"
        />
      </div>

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
      <details class="edit-drawer" open>
        <summary>IndieWeb connection details</summary>
        <ConnectionDetails
          serverBaseUrl={serverBaseUrl}
          handle={site.slug}
          siteUrl={site.siteUrl}
          idPrefix={`site-${site.id}`}
          kinds={["signin", "micropub", "site", "base"]}
        />
      </details>
      <AdminDialog id="mint-token" title="New access token" open={Boolean(mintError)}>
        <div class="stack-sm">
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
            <div>
              <div class="field">
                <label htmlFor="token-name">Name</label>
                <input
                  id="token-name"
                  type="text"
                  name="name"
                  autocomplete="off"
                  autofocus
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
              <DialogClose id="mint-token" />
              <button type="submit" class="btn btn-primary">
                Create token
              </button>
            </div>
          </form>
        </div>
      </AdminDialog>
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
  serverBaseUrl: string;
  /** The Site's published URL; the loader's MPCMS_SITE value. */
  siteUrl: string;
  csrfToken: string;
  showSettings?: boolean;
}

/** Displays a newly minted plaintext Bearer token once with summary metadata and copy affordance. */
export function MintedTokenPage({
  plaintext,
  record,
  siteLabel,
  backHref,
  serverBaseUrl,
  siteUrl,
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

        <div class="code-block-row">
          <h2 id="minted-endpoints-heading">Endpoints for this token</h2>
          <ConnectionDetails
            serverBaseUrl={serverBaseUrl}
            siteUrl={siteUrl}
            idPrefix="minted"
            kinds={["micropub", "media", "site", "base"]}
          />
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
  site: SiteRecord;
  consentCsrfToken: string;
  formAction: string;
}

/** IndieAuth 1.1 consent screen with editable plain-English scopes and clear primary/secondary action hierarchy. */
export function IndieAuthConsentPage({
  username,
  clientId,
  redirectUri,
  state,
  codeChallenge,
  codeChallengeMethod,
  site,
  consentCsrfToken,
  formAction,
}: IndieAuthConsentPageProps) {
  let clientHost = clientId;
  try {
    clientHost = new URL(clientId).host;
  } catch {
    // Fallback to raw string if URL host cannot be extracted
  }

  return (
    <PageShell title={`Authorize ${clientHost} — Micropub CMS`} authenticated layout="centered">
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

          <div class="notice notice-info">
            <span>
              Authorizing access to <strong>{site.name}</strong> only.
            </span>
          </div>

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
          <button
            type="submit"
            form="indieauth-consent-form"
            name="decision"
            value="approve"
            class="btn btn-primary"
          >
            Authorize application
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
          <div class="stack-sm">
            <h2 id="settings-reserved-heading">Reserved handles</h2>
            <p class="muted">
              New and renamed sites cannot use these handles. Existing sites keep working.
            </p>
          </div>
          <ConfirmTriggerButton
            dialogId="reserve-handle"
            label="Reserve handle"
            className="btn btn-primary"
          />
        </div>
        {reservedHandles.length === 0 ? (
          <p class="empty-state">No reserved handles.</p>
        ) : (
          <ul class="token-list">
            {reservedHandles.map(({ handle, revision }) => {
              const renameId = `rename-handle-${handle}`;
              const removeId = `remove-handle-${handle}`;
              return (
                <li key={handle} class="token-item reserved-handle-row">
                  <code translate="no">{handle}</code>
                  <fieldset
                    class="actions reserved-handle-actions"
                    aria-label={`Actions for ${handle}`}
                  >
                    <ConfirmTriggerButton dialogId={renameId} label="Rename" variant="secondary" />
                    <ConfirmTriggerButton
                      dialogId={removeId}
                      label="Remove"
                      className="btn btn-sm btn-quiet-danger"
                    />
                  </fieldset>
                  <AdminDialog id={renameId} title={`Rename reserved handle ${handle}`}>
                    <form
                      method="post"
                      action="/admin/settings/reserved-handles/rename/"
                      class="stack-sm"
                    >
                      <input type="hidden" name="csrf_token" value={csrfToken} />
                      <input type="hidden" name="from" value={handle} />
                      <input type="hidden" name="revision" value={revision} />
                      <div class="field">
                        <label htmlFor={`${renameId}-input`}>Handle</label>
                        <input
                          id={`${renameId}-input`}
                          type="text"
                          name="to"
                          value={handle}
                          spellcheck={false}
                          autocomplete="off"
                          required
                          autofocus
                        />
                      </div>
                      <div class="actions">
                        <DialogClose id={renameId} />
                        <button type="submit" class="btn btn-primary">
                          Save handle
                        </button>
                      </div>
                    </form>
                  </AdminDialog>
                  <ConfirmDialog
                    id={removeId}
                    title={`Remove reservation for ${handle}?`}
                    description="A new or renamed site can claim this handle after you remove the reservation."
                    action="/admin/settings/reserved-handles/delete/"
                    csrfToken={csrfToken}
                    hiddenFields={{ handle, revision }}
                    confirmLabel="Remove reservation"
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <AdminDialog id="reserve-handle" title="Reserve a handle">
        <form method="post" action="/admin/settings/reserved-handles/" class="stack-sm">
          <input type="hidden" name="csrf_token" value={csrfToken} />
          <div class="field">
            <label htmlFor="new-reserved-handle">Handle</label>
            <input
              id="new-reserved-handle"
              type="text"
              name="handle"
              placeholder="new-handle"
              spellcheck={false}
              autocomplete="off"
              required
              autofocus
            />
          </div>
          <div class="actions">
            <DialogClose id="reserve-handle" />
            <button type="submit" class="btn btn-primary">
              Reserve handle
            </button>
          </div>
        </form>
      </AdminDialog>
    </PageShell>
  );
}

/** Renders the `/admin/settings/` HTML document. */
export function renderAdminSettingsPage(props: AdminSettingsPageProps): string {
  return renderDocument(<AdminSettingsPage {...props} />);
}
