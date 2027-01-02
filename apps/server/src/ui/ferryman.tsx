import type { FerrymanSettings } from "../ferryman/account";
import { PageShell, renderDocument } from "./components";
import type { NoticeBanner } from "./notices";

export function renderFerrymanPage(props: {
  account: FerrymanSettings | null;
  csrfToken: string;
  showSettings: boolean;
  notice: NoticeBanner | null;
}) {
  const { account, csrfToken, showSettings, notice } = props;
  const csrf = <input type="hidden" name="csrf_token" value={csrfToken} />;
  const revision = <input type="hidden" name="revision" value={account?.revision} />;
  return renderDocument(
    <PageShell
      title="Ferryman — Micropub CMS"
      showNav
      showSettings={showSettings}
      csrfToken={csrfToken}
      notice={notice}
    >
      <div class="page-header">
        <h1>Ferryman</h1>
        <p class="subtitle">Connect your social networks in Ferryman, then verify your key here.</p>
      </div>
      <section class="panel">
        <div class="panel-header">
          <h2>Connected networks</h2>
        </div>
        <div class="panel-body stack">
          {account && (
            <form method="post" action="/admin/ferryman/refresh/" class="stack-sm">
              {csrf}
              {revision}
              <p>
                Key saved.{" "}
                {account.networks.length
                  ? account.networks.map((n) => (n === "TWITTER" ? "X" : n)).join(", ")
                  : "No publishing networks connected."}
              </p>
              <div>
                <button class="btn btn-secondary" type="submit">
                  Refresh networks
                </button>
              </div>
            </form>
          )}
          <form method="post" action="/admin/ferryman/connect/" class="stack-sm">
            {csrf}
            <div class="field">
              <label for="ferryman-key">{account ? "Replace API key" : "API key"}</label>
              <input
                id="ferryman-key"
                name="key"
                type="password"
                required
                maxlength={512}
                autocomplete="new-password"
              />
              <p class="field-hint">
                Saving a verified key turns on Dry run. The key won't be shown again.
              </p>
            </div>
            <div>
              <button class="btn btn-primary" type="submit">
                Verify and save
              </button>
            </div>
          </form>
        </div>
      </section>
      <section class="panel">
        <div class="panel-header">
          <h2>Dry run: {account?.dryRun === false ? "Off" : "On"}</h2>
        </div>
        <div class="panel-body stack-sm">
          <p>
            {account?.dryRun === false
              ? "New posts on Sites with crossposting enabled can go to your social accounts."
              : "Ferryman will preview posts without publishing them to your social accounts."}
          </p>
          {account && (
            <form method="post" action="/admin/ferryman/dry-run/" class="stack-sm">
              {csrf}
              {revision}
              {account.dryRun && (
                <label class="checkbox-row">
                  <input type="checkbox" name="confirm" value="publish" required />
                  I want to allow live posting for Sites with crossposting enabled.
                </label>
              )}
              <div>
                <button
                  type="submit"
                  class="btn btn-secondary"
                  name="mode"
                  value={account.dryRun ? "live" : "preview"}
                >
                  {account.dryRun ? "Turn off Dry run" : "Turn on Dry run"}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </PageShell>,
  );
}
