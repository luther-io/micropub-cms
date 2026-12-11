# Micropub CMS

Cloudflare Worker (Hono + `hono/jsx` + D1 + R2 + Images binding).

- Verify with `pnpm check` (`format:check`, `lint`, `typecheck`, `test`, `test:scripts`).
- Keep D1 migrations additive (expand-and-contract) and never hardcode personal domains or log secrets.
