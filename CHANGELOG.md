# Changelog

## [0.0.3](https://github.com/luther-io/micropub-cms/compare/v0.0.2...v0.0.3) (2026-12-09)


### Features

* **admin:** add favicon and unique page titles ([7af19de](https://github.com/luther-io/micropub-cms/commit/7af19de05369c26de0ba7c4b1980ea23db3e794e))
* **admin:** add favicon and unique page titles ([da2a38b](https://github.com/luther-io/micropub-cms/commit/da2a38baa0863921ad690ba3a4b1cb3873749295))
* **admin:** manage access tokens per site ([123dc2e](https://github.com/luther-io/micropub-cms/commit/123dc2e556570b6a14b480901f31c8601b147369))
* **admin:** read-only / read-write access picker ([2b70617](https://github.com/luther-io/micropub-cms/commit/2b70617a16a7aa4042f759a4720d88e4e2077dd6))
* **indieauth:** require a site on consent ([f133558](https://github.com/luther-io/micropub-cms/commit/f13355897d62a2a582bb9d4110b748f8e9e7ad2c))
* **tokens:** manage access tokens per site ([3751f10](https://github.com/luther-io/micropub-cms/commit/3751f10cd26fe635f0a1275a23c7144bb9c882dd))
* **tokens:** reject and delete access tokens without a site ([33cd25b](https://github.com/luther-io/micropub-cms/commit/33cd25bd649164d0b7c397cbbd157d25417115cf))
* **tokens:** require a site when minting access tokens ([db4c32b](https://github.com/luther-io/micropub-cms/commit/db4c32b72cf4aeed6fabb2fd86bdfc8495e9084e))


### Bug Fixes

* **admin:** access picker no-JS fallback and touch target ([1572ba8](https://github.com/luther-io/micropub-cms/commit/1572ba85ae5c0f55859f0c075865b3692160b91e))
* **admin:** replace overview mint button with manage sites and simplify token copy ([aef2c44](https://github.com/luther-io/micropub-cms/commit/aef2c44911f643a5becd7be85d219122653e8e63))
* **admin:** show scopes disclosure marker and cover token page edges ([4f75b76](https://github.com/luther-io/micropub-cms/commit/4f75b76672a71082e72e97031fe8285f2b323e5d))
* **admin:** tidy per-site token leftovers ([b587301](https://github.com/luther-io/micropub-cms/commit/b587301ae6c9715568bd4a67af8fb897dcbc2986))

## [0.0.2](https://github.com/luther-io/micropub-cms/compare/v0.0.1...v0.0.2) (2026-12-08)


### Features

* **#12:** Trigger per-site deploy webhook when published content changes ([a02248f](https://github.com/luther-io/micropub-cms/commit/a02248fc66dfd5ec4627fdd064baa51de03ff25a))
* **#12:** trigger per-site deploy webhooks on published post mutations ([0da3c65](https://github.com/luther-io/micropub-cms/commit/0da3c65be837d7c74e90dfc279a4f7b1cbac401e))
* **#15–#21:** deduplicate server helpers and ship Liquid Glass hono/jsx admin UI ([99d4e52](https://github.com/luther-io/micropub-cms/commit/99d4e527de866e9b729193a8e0ed760b78033993))
* **#15, #16:** deduplicate core helpers/adapters and add hono/jsx UI shell ([2ff3036](https://github.com/luther-io/micropub-cms/commit/2ff3036bf37a3553dc0de22507dc3d18f8df7a6a))
* **#16, #17, #18, #19, #20:** add Liquid Glass styling and migrate admin & consent pages to hono/jsx ([18c7f44](https://github.com/luther-io/micropub-cms/commit/18c7f4490666aec7c17778a2bdfdbdb728f366a0))
* **#16:** redesign UI shell with native Mac/iOS light aesthetic and theme toggle ([b88940e](https://github.com/luther-io/micropub-cms/commit/b88940e8f72ea4a366301904be7458dc32f91dca))
* **#16:** switch UI shell to modern developer console aesthetic ([44a6990](https://github.com/luther-io/micropub-cms/commit/44a6990110ff699428e9c3fa511f3faa2760e5dd))
* **#1:** set up local Cloudflare Worker workspace and config ([5e70682](https://github.com/luther-io/micropub-cms/commit/5e70682b0f42d01ba4342474a5873f658bc66b11))
* **#2:** add passwordless GitHub OAuth sign-in and user accounts ([92f2ba5](https://github.com/luther-io/micropub-cms/commit/92f2ba53e37120f30bbc8ad23e7e7b14be0fa4da))
* **#3, #4:** improve /admin site deletion and token management UX ([1f282ef](https://github.com/luther-io/micropub-cms/commit/1f282ef7f1b2829970f0dd93134240d680066bb2))
* **#37:** add read-only per-site /admin Posts and Media Asset viewer ([6594135](https://github.com/luther-io/micropub-cms/commit/6594135a7b2a56826f1e226f8bbefc9572253f67))
* **#37:** Add read-only Posts and Media Asset viewer in /admin ([4cd9e38](https://github.com/luther-io/micropub-cms/commit/4cd9e38e573067d886a0b831cb251978e2f02a87))
* **#3:** add multi-site management in /admin ([31b848a](https://github.com/luther-io/micropub-cms/commit/31b848a968a1dde971e4d6f41201a9c51e2a4738))
* **#45, #46, #47:** automated Staging/Production CI/CD, Bruno smoke checks, and bootstrap skill ([92f539a](https://github.com/luther-io/micropub-cms/commit/92f539a77d5acd0f62a9ae868a82f1bb5f9d5122))
* **#45:** tag Bruno smoke checks and add pnpm smoke:check ([a05551a](https://github.com/luther-io/micropub-cms/commit/a05551a1cab53f3f199d76103fb3d4c6d86adb67))
* **#46:** add release-please, Wrangler config renderer, and deploy workflow ([73462e4](https://github.com/luther-io/micropub-cms/commit/73462e4ca519d9c71f1b721a4a8b96e0e643345f))
* **#4:** add scoped access token management and Bearer auth protection ([54b850b](https://github.com/luther-io/micropub-cms/commit/54b850b43470bd9c3aa94ec6bf4c6b60823fc94e))
* **#5:** add built-in IndieAuth sign-in for Micropub clients ([41b542a](https://github.com/luther-io/micropub-cms/commit/41b542af241670358211dbe8c63afdaf2d3a0e44))
* **#6, #7, #8:** expose /openapi.json and add executable Bruno and Postman collections ([d3a0e36](https://github.com/luther-io/micropub-cms/commit/d3a0e36b07de88b173b8b3d91ff64ad19c1cf02d))
* **#6:** support Micropub post creation, capability queries, and multi-site routing ([2135e2a](https://github.com/luther-io/micropub-cms/commit/2135e2a1d9aa3ba63fc445390080a58c543763b7))
* **#7:** support listing and fetching posts via Micropub q=source ([db1af51](https://github.com/luther-io/micropub-cms/commit/db1af51dc03d656481b9bce9cb719c90faf3bf7e))
* **#8:** support editing, soft-deleting, and restoring posts ([c307a28](https://github.com/luther-io/micropub-cms/commit/c307a282e0cc51a943e551dc436c6b370734379d))
* **#9:** Add per-site R2 media uploads and media library listing ([f0a40a0](https://github.com/luther-io/micropub-cms/commit/f0a40a0a2327b57285b7c0b59342255b21072c87))
* **#9:** add per-site R2 media uploads, multipart photo support, and UI/media hardening ([ef2aaf7](https://github.com/luther-io/micropub-cms/commit/ef2aaf79fd154aab978012c486134018fb2335dc))
* **admin:** explain Site URL and reject the CMS's own address ([d734ebb](https://github.com/luther-io/micropub-cms/commit/d734ebb25f58d50ca8671c09dc7be3f66d077135))
* core Micropub & IndieAuth server, OpenAPI/collections, CI, and tooling ([7c75a4c](https://github.com/luther-io/micropub-cms/commit/7c75a4c9d9b8fe26ffce6d07c7e94673c122638a))


### Bug Fixes

* **#12:** skip no-op deploy hooks, log notifier rejections, and keep legacy webhook URLs editable ([96614aa](https://github.com/luther-io/micropub-cms/commit/96614aa9c440d87a1452c1cb8608450e25a6fdc3))
* **#2, #3, #4:** add signed per-user CSRF protection across all /admin forms and mutations ([e7d5510](https://github.com/luther-io/micropub-cms/commit/e7d5510118fabcbff753a866de31c9f1f12646d1))
* **#2, #3, #5:** harden auth redirects, IndieAuth me/origin checks, site deletion, and first-user bootstrap ([ea2e50e](https://github.com/luther-io/micropub-cms/commit/ea2e50e919128c59b0aec6e80f1fe2181ff48876))
* **#21:** move theme toggle to footer away from Sign Out ([0ad1908](https://github.com/luther-io/micropub-cms/commit/0ad19089d239f2cb517f0fc0a515017a2db9a64e))
* **#24:** upgrade zod to v4 to resolve GHSA-mrhx-c7xc-m3w5 ([9e4e1e8](https://github.com/luther-io/micropub-cms/commit/9e4e1e8a56d3a058b7d9b1c9d11fae007fbdbd9f))
* **#26, #27, #28, #29, #30, #31, #32, #33:** resolve PR [#25](https://github.com/luther-io/micropub-cms/issues/25) security and bug follow-ups ([321f71d](https://github.com/luther-io/micropub-cms/commit/321f71d88452d06c74584de2cffa72b282fcefed))
* **#2:** require ALLOWED_GITHUB_USERS and batch initial user creation atomically ([0807a25](https://github.com/luther-io/micropub-cms/commit/0807a255519940d41556258273975802a60798b2))
* **#37:** redirect out-of-range Media pages, fix source block lint, and record per-site viewer URLs ([6f7ddd4](https://github.com/luther-io/micropub-cms/commit/6f7ddd4c22ec74b5f9f6fe6f0d0d170e1c516354))
* **#45, #46:** reject overflowing smoke options and rebase --out paths logically ([05467a9](https://github.com/luther-io/micropub-cms/commit/05467a9634bf851cd43272d77974af83e6654149))
* **#45:** bound smoke check attempts, validate numeric options, and normalize issuer ([cd6d5b1](https://github.com/luther-io/micropub-cms/commit/cd6d5b1ca9a6ae003140d9a2dd7806668a3032a0))
* **#46:** harden deploy workflow ref validation, OAUTH_CLIENT_ID, and job guards ([a1d9b8e](https://github.com/luther-io/micropub-cms/commit/a1d9b8e4f4c85564e3d7af7e81652a41d6241a5b))
* **#46:** unskip manual deploys, add job timeouts, and skip stale staging runs ([85d622b](https://github.com/luther-io/micropub-cms/commit/85d622b8d01c2e102507e3011f245fe6f81e7447))
* **#46:** validate routes, rebase --out paths, add release-please token, and refuse pre-automation refs ([6c8b5ec](https://github.com/luther-io/micropub-cms/commit/6c8b5ec261566b9c060f31144d23fb52906c93fb))
* **#6, #7, #8:** enforce Micropub draft scope and add concurrency retries ([4622c4d](https://github.com/luther-io/micropub-cms/commit/4622c4d6e954d24050246478ade5257945cc7c29))
* **#9:** enforce streamed upload limits, keep photo order, and harden media validation ([77fde75](https://github.com/luther-io/micropub-cms/commit/77fde75183ab66c07209557b1ee39d8949c45efb))
* **#9:** stream multipart bodies without extra copies, cap them at 20 MB, and serve only media keys ([064523a](https://github.com/luther-io/micropub-cms/commit/064523a54546de4049292a178d2cf1c48b528ae4))
* **admin:** explain Site URL and make admin pages usable on phones ([e76b0b4](https://github.com/luther-io/micropub-cms/commit/e76b0b4129cb7cc1eb2b185235fe1a1a10c5b1c1))
* **admin:** make admin pages usable on phones ([ca189b9](https://github.com/luther-io/micropub-cms/commit/ca189b91029d3403669b91c2c3681980da3768f6))
* **ci:** keep generated changelog formatting from blocking releases ([1cbe97c](https://github.com/luther-io/micropub-cms/commit/1cbe97c129e3ed75eda05cca0f73a61138152070))
* **ci:** run release please as the release GitHub App ([17ea97f](https://github.com/luther-io/micropub-cms/commit/17ea97f03948e00f4a8245ceb9771fbbb654f824))
* **ci:** run Release Please as the release GitHub App ([f607928](https://github.com/luther-io/micropub-cms/commit/f6079285c733298ca94100cab529f3f155fdaa5a))
* **ci:** skip formatting the generated changelog ([d5477ad](https://github.com/luther-io/micropub-cms/commit/d5477ad196ef1801cd1b91cec47aab70ec6e547d))
* **deps:** override vulnerable transitive deps of @usebruno/cli ([d3f3e54](https://github.com/luther-io/micropub-cms/commit/d3f3e546d981a8d79736ba19e3445b35f3f5f1dc))
* resolve PR [#25](https://github.com/luther-io/micropub-cms/issues/25) security and bug follow-ups ([#26](https://github.com/luther-io/micropub-cms/issues/26)–[#33](https://github.com/luther-io/micropub-cms/issues/33)) and update docs ([fd573a7](https://github.com/luther-io/micropub-cms/commit/fd573a71c58323357ce794e37f4c49fa8d1ab275))
