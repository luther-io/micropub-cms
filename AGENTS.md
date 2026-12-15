# Micropub CMS

Cloudflare Worker (Hono + `hono/jsx` + D1 + R2 + Images binding).

- Verify with `pnpm check` (`format:check`, `lint`, `typecheck`, `test`, `test:scripts`).
- Keep D1 migrations additive (expand-and-contract) and never hardcode personal domains or log secrets.

## Code reviews

This is a personal CMS. Assume one person edits and publishes at a time. Report only problems introduced by the change that have a realistic trigger and a meaningful consequence.

### Security first

One editor does not mean one caller. Treat public requests, redirects, and callbacks as untrusted. Flag authorization bypasses, cross-Site access, and disclosure of private posts, media, or credentials even if they require deliberate misuse.

- Check that `/health` exposes no binding names, configuration values, or secrets in responses or logs, including on failure.
- Keep permalink probes anonymous on every hop. Never forward Worker environment values, cookies, authorization headers, or webhook secrets. Send deployment credentials only to the Cloudflare API. Keep raw provider errors and response bodies out of logs and user-facing errors.
- Use synthetic values to demonstrate a leak. Never paste real secrets into a review, test, or fixture.

Also prioritize lost posts or media, broken publishing or recovery, duplicate or unintended social posts, and migrations that damage existing data.

### Concurrency

Skip races that require simultaneous editors, high traffic, or contrived timing. A single owner can still hit a race with background work. For example, a provider can accept a post, time out before replying, and receive the same post again when the owner clicks **Retry**. Report that only if you can show how the existing safeguards allow a duplicate.

### Feedback

- Skip style, naming, formatting, speculative scaling concerns, and optional refactors. Ask for a test only when it would catch a concrete regression.
- For each finding, point to the changed line, describe the shortest realistic sequence that triggers it, and explain the impact. Suggest the smallest practical fix.
- Group findings with the same cause. If nothing meets this bar, say so and stop.
