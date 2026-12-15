# Security review guidelines

Review the paths the change affects, including failures, redirects and retries. A personal CMS may have one editor, but anyone can call its public endpoints. Follow the input from the caller to the data they can read or the action they can trigger.

## Who can act on which Site?

- **Admin:** Check the session, Site ownership and any required administrator role on the server. Require CSRF protection for state-changing forms. Hiding a control in the UI is insufficient.
- **Micropub and media:** Check token validity, scopes and Site ownership before reading or writing. A token issued for Site A must not gain access to Site B through `mp-destination`, a post URL or a media key. Check reads, lists and recovery actions as well as writes.
- **Sign-in and consent:** Bind OAuth callbacks to the initiating session and intended account or Site. Validate redirect destinations. For IndieAuth, verify that the authorization code is single-use and bound to the client, redirect URI, PKCE challenge and approved Site and scopes.

## What can become public?

- Keep drafts and deleted posts out of public responses, caches and social deliveries. Keep private R2 originals and sensitive EXIF data out of public media routes. Check that upload limits hold even without `Content-Length`.
- Treat post content, filenames, client names and URLs as untrusted when rendering HTML. Check escaping in the actual output context and validate link schemes.
- Check `/health` on success and failure. Responses and logs must omit binding names, configuration values and secrets. Keep credentials, raw provider errors and response bodies out of logs, stored delivery errors and user-facing messages.

## Where do requests and credentials go?

- Validate outbound URLs before fetching and recheck every redirect. Reject unsafe destinations, including loopback and private network addresses. Keep permalink probes anonymous on every hop: never forward Worker environment values, cookies, authorization headers or webhook secrets.
- Send deployment credentials only to the Cloudflare API. Verify that a build notification matches the configured source and active production deployment before releasing a waiting post. A successful preview build is insufficient.
- Before a queued share or retry, check the current post, destination account and consent. A disconnect, account change or opt-out must not let an old job publish to an unintended destination.
- Keep privileged CI jobs from executing PR code or interpolating untrusted PR text into shell commands. Load review instructions from the trusted default branch. Deploy only the verified commit after production approval.

## Reporting findings

Follow the [code review rules](./AGENTS.md#code-reviews). Cite the changed line, the caller's starting permissions, the shortest realistic trigger, the impact and the smallest practical fix. Deliberate misuse counts. Group findings with the same cause.

Use synthetic accounts, posts and secrets in examples and tests. Never paste real credentials or private data into a review, fixture or issue. If a finding would expose a live vulnerability, share the sensitive details privately with the maintainer.
