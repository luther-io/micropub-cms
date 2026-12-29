# Micropub CMS

Cloudflare Worker (Hono + `hono/jsx` + D1 + R2 + Images binding).

- Verify with `pnpm check` (`format:check`, `lint`, `typecheck`, `test`, `test:scripts`).
- Keep D1 migrations additive (expand-and-contract) and never hardcode personal domains or log secrets.
- Admin URLs use paths, not query strings: `/posts/drafts/`, `/posts/page/2/`, `/tokens/active/`. Keep notices and return addresses in the cookies in `apps/server/src/auth/browser-state.ts`. This rule covers addresses the browser shows, not API calls or parameters that a standard requires, such as OAuth and Micropub.

## Code reviews

This is a personal CMS. Assume one person edits and publishes at a time. Report only problems introduced by the change that have a realistic trigger and a meaningful consequence.

### Security first

Apply the [security review guidelines](./SECURITY.md). Flag authorization bypasses, cross-Site access, and disclosure of private posts, media, or credentials even if they require deliberate misuse.

Also prioritize lost posts or media, broken publishing or recovery, and migrations that damage existing data.

### Concurrency

Skip races that require simultaneous editors, high traffic, or contrived timing. A single owner can still hit a race with background work. For example, a deployment event can arrive while the owner edits the same post. Report that only if you can show how the existing safeguards fail.

### Feedback

- Skip style, naming, formatting, speculative scaling concerns, and optional refactors. Ask for a test only when it would catch a concrete regression.
- For each finding, point to the changed line, describe the shortest realistic sequence that triggers it, and explain the impact. Suggest the smallest practical fix.
- Group findings with the same cause. If nothing meets this bar, say so and stop.
