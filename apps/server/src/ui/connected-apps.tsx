import type { AccessTokenRecord } from "../auth/token-repo";
import { ConfirmDialog, ConfirmTriggerButton, PageShell, renderDocument } from "./components";
import type { NoticeBanner } from "./notices";

type Connection = Pick<
  AccessTokenRecord,
  "id" | "scopes" | "approvedAt" | "createdAt" | "lastUsedAt"
> & {
  clientId: string;
  allSites: boolean;
  sites: { name: string; handle: string }[];
};

function ConnectionRow({ app, csrfToken }: { app: Connection; csrfToken: string }) {
  const dialogId = `revoke-connection-${app.id}`;
  const date = app.approvedAt ?? app.createdAt;
  const timestamp = new Date(date).toUTCString();
  const access = app.allSites
    ? "All current and future Sites"
    : app.sites.map(({ name, handle }) => `${name} (${handle})`).join(", ") || "No remaining Sites";
  return (
    <li class="token-item">
      <div class="token-item-header">
        <div class="token-item-main">
          <h2 translate="no">{app.clientId}</h2>
          <div class="token-meta-row">
            <span>Access: {access}</span>
            <span>
              Permissions: <code translate="no">{app.scopes.join(" ")}</code>
            </span>
          </div>
          <div class="token-meta-row muted">
            <span>
              {app.approvedAt ? "Approved" : "Connected"}:{" "}
              <time datetime={date} title={date}>
                {timestamp}
              </time>
            </span>
            <span>
              Last used:{" "}
              {app.lastUsedAt ? (
                <time datetime={app.lastUsedAt} title={app.lastUsedAt}>
                  {new Date(app.lastUsedAt).toUTCString()}
                </time>
              ) : (
                "Never"
              )}
            </span>
          </div>
        </div>
        <div class="actions">
          <ConfirmTriggerButton dialogId={dialogId} label="Revoke" variant="secondary" />
        </div>
      </div>
      <ConfirmDialog
        id={dialogId}
        title="Revoke this connection?"
        description={`Disconnect ${app.clientId} (${timestamp}) now? Access: ${access}. Other sign-ins and Site tokens will keep working.`}
        action={`/admin/connected-apps/${app.id}/revoke/`}
        csrfToken={csrfToken}
        confirmLabel="Revoke connection"
      />
    </li>
  );
}

export function renderConnectedAppsPage({
  connections,
  ...page
}: {
  connections: Connection[];
  csrfToken: string;
  showSettings: boolean;
  notice: NoticeBanner | null;
}) {
  return renderDocument(
    <PageShell title="Connected Apps — Micropub CMS" showNav activeNav="connected-apps" {...page}>
      <div>
        <h1>Connected Apps</h1>
        <p class="muted">
          Each sign-in has its own connection. Manage manual API tokens under{" "}
          <a href="/admin/sites">Sites</a> → Tokens.
        </p>
      </div>
      <section class="panel" aria-label="Active connections">
        {connections.length === 0 ? (
          <p class="empty-state">No apps connected.</p>
        ) : (
          <ul class="token-list">
            {connections.map((app) => (
              <ConnectionRow key={app.id} app={app} csrfToken={page.csrfToken} />
            ))}
          </ul>
        )}
      </section>
    </PageShell>,
  );
}
