# Changelog

## [0.0.34](https://github.com/luther-io/micropub-cms/compare/v0.0.33...v0.0.34) (2027-01-02)


### Features

* **admin:** connect Ferryman with Dry run on by default ([#278](https://github.com/luther-io/micropub-cms/issues/278)) ([d166d84](https://github.com/luther-io/micropub-cms/commit/d166d84a4fdc46ad841d3af5b986952a164e915e))
* **admin:** show per-network results and retry confirmed failures ([#281](https://github.com/luther-io/micropub-cms/issues/281)) ([b64b8e1](https://github.com/luther-io/micropub-cms/commit/b64b8e128f9199d2a6c3f3f721454b21bfec37fd))
* **admin:** verify the deployed build before signing in ([#271](https://github.com/luther-io/micropub-cms/issues/271)) ([9c24175](https://github.com/luther-io/micropub-cms/commit/9c24175d250a17e215b73b7747e710afc55621c7))
* **api:** expose sharing results and retry confirmed failures ([#282](https://github.com/luther-io/micropub-cms/issues/282)) ([bed75cb](https://github.com/luther-io/micropub-cms/commit/bed75cb9422f1b40c445088fc9a7ebb0397875d0))
* **publication:** verify the website before sending to Ferryman ([#280](https://github.com/luther-io/micropub-cms/issues/280)) ([634e8d5](https://github.com/luther-io/micropub-cms/commit/634e8d5614c419dddc92f6cac9c1841305c63b10))
* **sites:** opt in to Ferryman per Site ([#279](https://github.com/luther-io/micropub-cms/issues/279)) ([9d05d2e](https://github.com/luther-io/micropub-cms/commit/9d05d2e35bcf449a145b48c2a3549c7f69b4fd26))

## [0.0.33](https://github.com/luther-io/micropub-cms/compare/v0.0.32...v0.0.33) (2027-01-01)


### Features

* **admin:** list and revoke individual app connections ([#265](https://github.com/luther-io/micropub-cms/issues/265)) ([03aff3f](https://github.com/luther-io/micropub-cms/commit/03aff3ffaba6115414b1df3318dfc4f7053e4994)), refs [#242](https://github.com/luther-io/micropub-cms/issues/242)
* **admin:** name app connections at approval and rename them later ([#266](https://github.com/luther-io/micropub-cms/issues/266)) ([06fa131](https://github.com/luther-io/micropub-cms/commit/06fa1317c0fd52a81175bc0b591ba62a77f9deb6)), refs [#242](https://github.com/luther-io/micropub-cms/issues/242)


### Bug Fixes

* **auth:** keep app and API tokens working after a Site handle change ([#263](https://github.com/luther-io/micropub-cms/issues/263)) ([3ad4b77](https://github.com/luther-io/micropub-cms/commit/3ad4b7763d24bb3baac1f7ef575a80857cf10f4e)), refs [#244](https://github.com/luther-io/micropub-cms/issues/244)

## [0.0.32](https://github.com/luther-io/micropub-cms/compare/v0.0.31...v0.0.32) (2027-01-01)


### Features

* **auth:** enforce approved Sites for posts and media ([#240](https://github.com/luther-io/micropub-cms/issues/240), [#256](https://github.com/luther-io/micropub-cms/issues/256), [#257](https://github.com/luther-io/micropub-cms/issues/257), [#243](https://github.com/luther-io/micropub-cms/issues/243), [#246](https://github.com/luther-io/micropub-cms/issues/246)) ([e7eb77f](https://github.com/luther-io/micropub-cms/commit/e7eb77f4b5badc2c63af793455f8b56fd4e64dc3))
* **auth:** limit posts and media to the Sites approved at sign-in ([62b9ce7](https://github.com/luther-io/micropub-cms/commit/62b9ce769331bf605adce6d8520ea933b14decc1))
* **auth:** support CMS and Site sign-in with a stable profile ([4058330](https://github.com/luther-io/micropub-cms/commit/40583301cd2f261e34cbb5b7ed0f2c1e060957fc))
* **auth:** support CMS and Site sign-in with a stable profile ([#239](https://github.com/luther-io/micropub-cms/issues/239)) ([accff4b](https://github.com/luther-io/micropub-cms/commit/accff4bd05d051bf314e02f4dbf30cf4f1720dcb))
* **ci:** deploy passing main builds to staging and show the revision in Admin ([#250](https://github.com/luther-io/micropub-cms/issues/250), [#251](https://github.com/luther-io/micropub-cms/issues/251)) ([b164b44](https://github.com/luther-io/micropub-cms/commit/b164b4414009f4cc2680c1916017fc7ac7f1cfdf))


### Bug Fixes

* **auth:** disclose media access and validate draft consent ([#257](https://github.com/luther-io/micropub-cms/issues/257)) ([f0afc0c](https://github.com/luther-io/micropub-cms/commit/f0afc0c6e16061fe44f203191916769403c6030d))

## [0.0.31](https://github.com/luther-io/micropub-cms/compare/v0.0.30...v0.0.31) (2026-12-30)


### Features

* **micropub:** look up titles for bookmarks saved without one ([6b6f35e](https://github.com/luther-io/micropub-cms/commit/6b6f35e163e4e6921a46be8d8ecc4aaa4178cc39))
* **micropub:** look up titles for bookmarks saved without one ([699efdc](https://github.com/luther-io/micropub-cms/commit/699efdcce703258e5b09d37ee749078f82cb59b9))

## [0.0.30](https://github.com/luther-io/micropub-cms/compare/v0.0.29...v0.0.30) (2026-12-30)


### Features

* **micropub:** add public, unlisted and private posts ([06acf92](https://github.com/luther-io/micropub-cms/commit/06acf925f3bef64032f3d561456f3ec0ea84ed2c))
* **micropub:** add public, unlisted and private posts ([849b247](https://github.com/luther-io/micropub-cms/commit/849b247dcc94a8d43de0425bec0ec146afea90f6))

## [0.0.29](https://github.com/luther-io/micropub-cms/compare/v0.0.28...v0.0.29) (2026-12-29)


### Features

* **admin:** use paths instead of query strings in admin URLs ([fe50b30](https://github.com/luther-io/micropub-cms/commit/fe50b30ea8b02ad9e73dbc12e07d984be3c2a206))
* **admin:** use paths instead of query strings in admin URLs ([40b2e94](https://github.com/luther-io/micropub-cms/commit/40b2e944786f665a577d3bb86454d6dcff8df118))

## [0.0.28](https://github.com/luther-io/micropub-cms/compare/v0.0.27...v0.0.28) (2026-12-29)


### Features

* **admin:** delete and restore posts, delete media, and keep published posts complete ([7ff6aea](https://github.com/luther-io/micropub-cms/commit/7ff6aea32f737eae4fa15dc1e44fb25faaa7d67f))
* **admin:** delete and restore posts, delete media, and keep published posts complete ([c24ecce](https://github.com/luther-io/micropub-cms/commit/c24ecce166ff972ba8911fde768a58dea580331d))
* move Bluesky and Threads sharing out of the CMS ([#223](https://github.com/luther-io/micropub-cms/issues/223)) ([c1abb16](https://github.com/luther-io/micropub-cms/commit/c1abb163c5feea26a86f5f6c840f16eaf841a020))

## [0.0.27](https://github.com/luther-io/micropub-cms/compare/v0.0.26...v0.0.27) (2026-12-27)


### Features

* **video:** accept, convert and publish Video posts ([cd9f000](https://github.com/luther-io/micropub-cms/commit/cd9f000af88f3c0367d27ea323e9579f587c271a))
* **video:** accept, convert and publish Video posts ([6e1cd0d](https://github.com/luther-io/micropub-cms/commit/6e1cd0db1da0e9d520f3c25c22b1a222b0e137b5))
* **video:** share videos natively on Threads and Bluesky ([7a229e9](https://github.com/luther-io/micropub-cms/commit/7a229e944f72941e1233b262fdcd1b877dc406bc))
* **video:** share videos natively on Threads and Bluesky ([7838993](https://github.com/luther-io/micropub-cms/commit/7838993f988e0a493f815150d678e1af254e5edd))


### Bug Fixes

* **deps:** update dependency htmlparser2 to v12 ([d0570fd](https://github.com/luther-io/micropub-cms/commit/d0570fdcf97e4e267b562ae86d55e962856df271))
* **deps:** update dependency htmlparser2 to v12 ([42f064d](https://github.com/luther-io/micropub-cms/commit/42f064dcf433461731416d8ba46b3e3734f1bd03))
* **video:** accept only web URLs from embedded video tags ([c9e03c2](https://github.com/luther-io/micropub-cms/commit/c9e03c21a856ee591e3c9b7b30567a285d9f1b32))

## [0.0.26](https://github.com/luther-io/micropub-cms/compare/v0.0.25...v0.0.26) (2026-12-27)


### Features

* **admin:** show backfill progress and add breadcrumbs to Site pages ([5e622f9](https://github.com/luther-io/micropub-cms/commit/5e622f99ed203c97e67d688b96811118aa2fb399))
* **admin:** show backfill progress and add breadcrumbs to Site pages ([2272e04](https://github.com/luther-io/micropub-cms/commit/2272e041168172aeca6d9e8b9e2baa508fddb672))

## [0.0.25](https://github.com/luther-io/micropub-cms/compare/v0.0.24...v0.0.25) (2026-12-26)


### Bug Fixes

* **media:** store the displayed width and height of rotated photos ([22765d5](https://github.com/luther-io/micropub-cms/commit/22765d51a55b6996e4c214beeee0393018df2d03))
* **media:** store the displayed width and height of rotated photos ([fca9c64](https://github.com/luther-io/micropub-cms/commit/fca9c64637418974daca82bf46865b7a91176a4f))

## [0.0.24](https://github.com/luther-io/micropub-cms/compare/v0.0.23...v0.0.24) (2026-12-26)


### Features

* **admin:** edit an image's copyright and license details ([672627a](https://github.com/luther-io/micropub-cms/commit/672627aab0b7ede6d5520ede705a72f9e8e979cf))
* **admin:** edit an image's copyright and license details ([5963c17](https://github.com/luther-io/micropub-cms/commit/5963c1745b5732853d6aba668887a6304464fd83))
* **media:** add a 1200px image size and lower WebP quality to 75 ([51838f7](https://github.com/luther-io/micropub-cms/commit/51838f764223b4fe9ba6e9bd46ef54243a635ae2))
* **media:** add a 1200px image size and lower WebP quality to 75 ([5cd422b](https://github.com/luther-io/micropub-cms/commit/5cd422bb271ebeb2bdb83b6138b28efd9043512e))
* **media:** store and list copyright and license details per image ([8af536f](https://github.com/luther-io/micropub-cms/commit/8af536fb0ef1e0ca56547125bd12444e1b7558a7))
* **media:** store and list copyright and license details per image ([4ac732f](https://github.com/luther-io/micropub-cms/commit/4ac732f6e2b1c1726d1218e50d5ff38897876bca))


### Bug Fixes

* **deps:** update vulnerable domutils and axios ([f8cad74](https://github.com/luther-io/micropub-cms/commit/f8cad74678e2f8a6992db5e6fb5628db83a06103))
* **deps:** update vulnerable domutils and axios ([68272e2](https://github.com/luther-io/micropub-cms/commit/68272e287ca6098baa5608ee910378592bdddfe1))
* **threads:** keep slow publishes and Meta's error intact ([002856b](https://github.com/luther-io/micropub-cms/commit/002856ba90d29ed1753642d05718ce2af432152e))
* **threads:** wait for slow Story publishes and explain their results ([49c456a](https://github.com/luther-io/micropub-cms/commit/49c456accb29c2bfcc39f08dc46e7544449a1e05))
* **threads:** wait for slow Story publishes and explain their results ([8de9bf3](https://github.com/luther-io/micropub-cms/commit/8de9bf337c9928cc1142e4f9bef72a55cbd91225))

## [0.0.23](https://github.com/luther-io/micropub-cms/compare/v0.0.22...v0.0.23) (2026-12-26)


### Features

* **threads:** renew Threads access before it expires ([3319488](https://github.com/luther-io/micropub-cms/commit/3319488306709a58f21dfe00226ab56e6f92d9aa))
* **threads:** renew Threads access before it expires ([85cf59d](https://github.com/luther-io/micropub-cms/commit/85cf59d22130c37429b53b6b013b865d33b28885))


### Bug Fixes

* **deps:** override vulnerable parse5 in Bruno's dependencies ([e751bd3](https://github.com/luther-io/micropub-cms/commit/e751bd355743b14a018f1f040ddd54fa78dbaba5))
* **deps:** override vulnerable parse5 in Bruno's dependencies ([63714d5](https://github.com/luther-io/micropub-cms/commit/63714d5c2806dde8a16f2aa81b259bb0bd9ecc67))
* **threads:** renew access even if delivery cleanup fails ([0cfe239](https://github.com/luther-io/micropub-cms/commit/0cfe23947635b6f3b17050f3fba31919c567b5e0))

## [0.0.22](https://github.com/luther-io/micropub-cms/compare/v0.0.21...v0.0.22) (2026-12-22)


### Features

* **admin:** show the Micropub endpoint in connection details ([3736420](https://github.com/luther-io/micropub-cms/commit/37364201a5a59710c39513076a31c94905067334))


### Bug Fixes

* **threads:** publish multi-photo posts reliably and show why shares fail ([e4abe54](https://github.com/luther-io/micropub-cms/commit/e4abe54b12bbc6ba6c82ad804f92f43a6b4d392e))
* **threads:** wait for photos before creating a carousel and keep error details ([ad32974](https://github.com/luther-io/micropub-cms/commit/ad329746ecaab278c75cfbf57d79d2223f706473))

## [0.0.21](https://github.com/luther-io/micropub-cms/compare/v0.0.20...v0.0.21) (2026-12-15)


### Features

* **media:** add opt-in Maps.co reverse geocoding and photo backfill ([712220b](https://github.com/luther-io/micropub-cms/commit/712220b3ae3a787746ea0d319912ce7553b111f0))
* **media:** reverse geocode new and existing photos with Maps.co per Site ([1e852e2](https://github.com/luther-io/micropub-cms/commit/1e852e2906acad8f13dc4edc028ee1641f325427))


### Bug Fixes

* **media:** coordinate Maps.co lookups and preserve backfill failures on resume ([8b865a7](https://github.com/luther-io/micropub-cms/commit/8b865a79a0b65253433fb7a3aafa1e602f8145df))

## [0.0.20](https://github.com/luther-io/micropub-cms/compare/v0.0.19...v0.0.20) (2026-12-15)


### Features

* **admin:** show the running CMS version and deployment time in the footer ([950d962](https://github.com/luther-io/micropub-cms/commit/950d962dd36c48a845fea734c999bd18fbbc369a))
* **admin:** show the running CMS version and deployment time in the footer ([0ff95ab](https://github.com/luther-io/micropub-cms/commit/0ff95ab75ab33a66e5cb4e00da441a19839e52a0))
* **threads:** let site owners share new photo posts to Instagram Stories ([7212304](https://github.com/luther-io/micropub-cms/commit/7212304d96e29c8962694b1212f6e41e93d714ee))
* **threads:** share new photo posts to Instagram Stories on opt-in ([0d766ee](https://github.com/luther-io/micropub-cms/commit/0d766ee33a8c965b346307dcfbdc5fd188d9af47))


### Bug Fixes

* **admin:** link manual builds to their commit and show the version on consent ([294d672](https://github.com/luther-io/micropub-cms/commit/294d672831b6908083f229fab73f58520f660278))
* **threads:** revoke queued Stories and recover rejected publishes safely ([0fb7e4d](https://github.com/luther-io/micropub-cms/commit/0fb7e4d21e81eb693404435189683bd34b735069))

## [0.0.19](https://github.com/luther-io/micropub-cms/compare/v0.0.18...v0.0.19) (2026-12-15)


### Bug Fixes

* **health:** keep configuration details out of logs and document security review priorities ([756560a](https://github.com/luther-io/micropub-cms/commit/756560a4cd90911a31adc81da95afa82e29084de))
* **health:** keep configuration details out of logs and prioritize security in reviews ([989ae1c](https://github.com/luther-io/micropub-cms/commit/989ae1c7e1712314693b0ec2f89540512a3b48e3))

## [0.0.18](https://github.com/luther-io/micropub-cms/compare/v0.0.17...v0.0.18) (2026-12-15)


### Features

* **posse:** check pending posts after verified Cloudflare deployments ([a946ca3](https://github.com/luther-io/micropub-cms/commit/a946ca3cb5df0ec3aa2b5aaee229e52861d151b9))
* **posse:** verify Workers Builds and Pages deployments before checking permalinks ([6c36ebe](https://github.com/luther-io/micropub-cms/commit/6c36ebe8c845a92b63076074ddc647f218c8ce21))


### Bug Fixes

* **posse:** accept Cloudflare Worker names containing underscores ([e708f82](https://github.com/luther-io/micropub-cms/commit/e708f8232251a0f45eabb442c60f35c48495c439))
* **posse:** process independent build notifications concurrently ([efa0d41](https://github.com/luther-io/micropub-cms/commit/efa0d41cfe14fbac89a7a6463e87455571b49fde))
* **posse:** retry unclaimed Pages events and start permalink probes independently ([d1f7175](https://github.com/luther-io/micropub-cms/commit/d1f7175bec0355686747c32485ea9d8c67be2ec8))

## [0.0.17](https://github.com/luther-io/micropub-cms/compare/v0.0.16...v0.0.17) (2026-12-14)


### Bug Fixes

* **threads:** preserve uncertain writes and handle both CMS media origins ([c9b1857](https://github.com/luther-io/micropub-cms/commit/c9b18575ef6714bd3b635b1872e3d11da034f1ca))
* **threads:** resume containers, recover edited posts and honor Meta publishing limits ([6cb22d2](https://github.com/luther-io/micropub-cms/commit/6cb22d26b9d75464d9a70405440e2691ef5822a1))
* **threads:** resume delivery and send supported photos and text to Meta ([0dcb130](https://github.com/luther-io/micropub-cms/commit/0dcb130b42c2db5b2f0ac45445ea3cb28aeec66b))

## [0.0.16](https://github.com/luther-io/micropub-cms/compare/v0.0.15...v0.0.16) (2026-12-14)


### Features

* **posse:** publish new posts to Threads independently of Bluesky ([101d4b9](https://github.com/luther-io/micropub-cms/commit/101d4b9065f43e80dbfd316f04681a04932c13c7))
* **posse:** publish new posts to Threads independently of Bluesky ([593f563](https://github.com/luther-io/micropub-cms/commit/593f563ed7b2d7a8b42d9dd782de6f9d239ed213))

## [0.0.15](https://github.com/luther-io/micropub-cms/compare/v0.0.14...v0.0.15) (2026-12-14)


### Bug Fixes

* **threads:** pass the short-lived token in the exchange query ([d7cb627](https://github.com/luther-io/micropub-cms/commit/d7cb627aeb63f9897b763bd1cece4b11b5ade71a))
* **threads:** pass the short-lived token in the exchange query ([88faf3e](https://github.com/luther-io/micropub-cms/commit/88faf3e6c9aa3ed6fec9bd108c2271c8c3e9388d))

## [0.0.14](https://github.com/luther-io/micropub-cms/compare/v0.0.13...v0.0.14) (2026-12-14)


### Bug Fixes

* **deps:** update dependency hono to v5 ([e3afa58](https://github.com/luther-io/micropub-cms/commit/e3afa585fd57178f40decac185a6fb8e18d1be1b))
* **threads:** identify failed OAuth steps without exposing credentials ([6647a8c](https://github.com/luther-io/micropub-cms/commit/6647a8c42b4974d805f545b9f57b7a83502f25b1))
* **threads:** identify failed OAuth steps without exposing credentials ([a4eda3d](https://github.com/luther-io/micropub-cms/commit/a4eda3d9615496ccd792d597e3d697712e68c7f2))

## [0.0.13](https://github.com/luther-io/micropub-cms/compare/v0.0.12...v0.0.13) (2026-12-14)


### Features

* **admin:** show syndication status per destination in the posts list ([6551a3f](https://github.com/luther-io/micropub-cms/commit/6551a3f87749cc6b9869a2af1871185cb19fb80e))
* **admin:** show syndication status per destination in the posts list ([0b47bb6](https://github.com/luther-io/micropub-cms/commit/0b47bb65067e553cc18906d0a652bb551512e121))

## [0.0.12](https://github.com/luther-io/micropub-cms/compare/v0.0.11...v0.0.12) (2026-12-14)


### Features

* **posse:** connect and verify a Threads account per site ([1f6cc45](https://github.com/luther-io/micropub-cms/commit/1f6cc45cf8a25909a13e334cc73990e887d68e42))
* **posse:** connect and verify a Threads account per site ([657177d](https://github.com/luther-io/micropub-cms/commit/657177d6fb5da161998f9dadce983b92a672a59a))

## [0.0.11](https://github.com/luther-io/micropub-cms/compare/v0.0.10...v0.0.11) (2026-12-14)


### Bug Fixes

* **posse:** identify HTML permalink checks and report HTTP 403 failures ([561a11e](https://github.com/luther-io/micropub-cms/commit/561a11eb73b95b159ce01ce1ec4fe38759246354))
* **posse:** identify HTML permalink checks and report HTTP 403 failures ([dfe425c](https://github.com/luther-io/micropub-cms/commit/dfe425c32b94cab79529a6b791139749c9da3642))

## [0.0.10](https://github.com/luther-io/micropub-cms/compare/v0.0.9...v0.0.10) (2026-12-14)


### Features

* **posse:** check publication once per post before sharing ([58f8c93](https://github.com/luther-io/micropub-cms/commit/58f8c93c309187fa0b5f8adde0eaa7521b784d23))
* **posse:** dispatch ready posts independently per destination ([9a2e04f](https://github.com/luther-io/micropub-cms/commit/9a2e04fa10ed31266ad545844aa48341c18df6dc))
* **posse:** isolate delivery status and owner retries per destination ([5f712dd](https://github.com/luther-io/micropub-cms/commit/5f712dd17de1807ede577f6745fd42d45aaa56d1))
* **posse:** share new posts on Bluesky once their public links work ([7b70b12](https://github.com/luther-io/micropub-cms/commit/7b70b125381652de0ac0075d3ffbceb0d844fd89))
* **posse:** share one publication wait across destinations and support deployment events ([39be033](https://github.com/luther-io/micropub-cms/commit/39be033c29a095f816e3b41304acb57ecdf4d77b))
* **posse:** syndicate published posts to Bluesky after permalinks go live ([8026483](https://github.com/luther-io/micropub-cms/commit/802648316494c347d5239d806cd7feb4d9eb2dc3))


### Bug Fixes

* **posse:** guard Bluesky writes and recover interrupted deliveries on manual retry ([bacbefa](https://github.com/luther-io/micropub-cms/commit/bacbefad96dff2793bfcf30d9df513a17b5d6056))
* **posse:** preserve article excerpts, validate photo redirects and bound workflow names ([65d3e0b](https://github.com/luther-io/micropub-cms/commit/65d3e0b56cbe50a3bd9d7685e0af3a1140ce12be))
* **posse:** preserve deployment compatibility and improve Bluesky formatting and feedback ([1dd81f8](https://github.com/luther-io/micropub-cms/commit/1dd81f87ece33857bdf9881b476d7e07621d69d7))

## [0.0.9](https://github.com/luther-io/micropub-cms/compare/v0.0.8...v0.0.9) (2026-12-13)


### Bug Fixes

* **deps:** override vulnerable css-what versions ([109327c](https://github.com/luther-io/micropub-cms/commit/109327cdc0c7e04f063a57d230c03bfa0e7e39e3))
* **deps:** override vulnerable css-what versions ([de52408](https://github.com/luther-io/micropub-cms/commit/de52408497b43081ffef0ea8b953abff1e563509))

## [0.0.8](https://github.com/luther-io/micropub-cms/compare/v0.0.7...v0.0.8) (2026-12-11)


### Bug Fixes

* **ci:** align production deploys with the release tag policy ([68e3eb6](https://github.com/luther-io/micropub-cms/commit/68e3eb6fe3341be8503ff5e13a07a7aa31a781c7))
* **ci:** harden production release deployments ([31fd25c](https://github.com/luther-io/micropub-cms/commit/31fd25c65830756b4c6d192868e1d6648c0a072a))

## [0.0.7](https://github.com/luther-io/micropub-cms/compare/v0.0.6...v0.0.7) (2026-12-11)


### Features

* **ui:** share copyable connection details across Sites, editor, Tokens, and token reveal ([bdc69c7](https://github.com/luther-io/micropub-cms/commit/bdc69c7f5f7cab5726bb7467dc544321a1037710))
* **ui:** share copyable connection details across Sites, editor, Tokens, and token reveal ([101a3ae](https://github.com/luther-io/micropub-cms/commit/101a3ae61341ca0180c5977c55262197291cfaf5))


### Bug Fixes

* **ui:** make the Site breadcrumb a plain-text name with a Sites back link ([0f5c895](https://github.com/luther-io/micropub-cms/commit/0f5c895086c0cc829c19a3e1ed9e51d9ff2f8d05)), closes [#101](https://github.com/luther-io/micropub-cms/issues/101)

## [0.0.6](https://github.com/luther-io/micropub-cms/compare/v0.0.5...v0.0.6) (2026-12-10)


### Bug Fixes

* **smoke:** match updated root sign-in guidance copy from [#108](https://github.com/luther-io/micropub-cms/issues/108) ([10570df](https://github.com/luther-io/micropub-cms/commit/10570df5393dff3cb1f8abae4ba1da45fffd8a52))
* **smoke:** match updated root sign-in guidance copy from [#108](https://github.com/luther-io/micropub-cms/issues/108) ([48595fd](https://github.com/luther-io/micropub-cms/commit/48595fd91ea355b962478d29088826d9b3abfd27))

## [0.0.5](https://github.com/luther-io/micropub-cms/compare/v0.0.4...v0.0.5) (2026-12-10)


### Features

* **admin:** make Sites the signed-in landing page ([4503ff6](https://github.com/luther-io/micropub-cms/commit/4503ff66000e5a4e3c5512a7c2b7a390d4b8e31a))
* **admin:** make Sites the signed-in landing page ([cbb63f4](https://github.com/luther-io/micropub-cms/commit/cbb63f49cd352661b7ec34abdff34c20d21e7936))
* **media:** generate WebP Display Variants from private originals, extract EXIF, and add Admin backfill ([435db3b](https://github.com/luther-io/micropub-cms/commit/435db3be9698a42402e7e388d9f37b855b70678f))
* **media:** generate WebP variants from private originals, extract EXIF, and add Admin backfill ([#91](https://github.com/luther-io/micropub-cms/issues/91), [#92](https://github.com/luther-io/micropub-cms/issues/92), [#93](https://github.com/luther-io/micropub-cms/issues/93)) ([590b3ed](https://github.com/luther-io/micropub-cms/commit/590b3edcf0e32c59517d99c95d022b54c7550460))

## [0.0.4](https://github.com/luther-io/micropub-cms/compare/v0.0.3...v0.0.4) (2026-12-10)


### Features

* **server:** copy Site sign-in addresses and check handle availability live ([#66](https://github.com/luther-io/micropub-cms/issues/66)) ([682bf0c](https://github.com/luther-io/micropub-cms/commit/682bf0c2e37a72252ece3c09d9ec8f68baea007b))
* **server:** give each Site a valid, instance-wide unique handle ([#63](https://github.com/luther-io/micropub-cms/issues/63)) ([6741334](https://github.com/luther-io/micropub-cms/commit/674133403d520aadd727a2a21e2385009913fc8e))
* **server:** give each Site a valid, instance-wide unique handle ([#63](https://github.com/luther-io/micropub-cms/issues/63)) ([a3bcd77](https://github.com/luther-io/micropub-cms/commit/a3bcd779d0b536ef33e57f5170d6c4056f7497c3))
* **server:** give the first user the Super Admin role and gate instance Settings ([#62](https://github.com/luther-io/micropub-cms/issues/62)) ([3165d02](https://github.com/luther-io/micropub-cms/commit/3165d021e6a1b6b50bbb44a1a818f12d150129b0))
* **server:** list instance users read-only in Super Admin Settings ([#65](https://github.com/luther-io/micropub-cms/issues/65)) ([0c6bc71](https://github.com/luther-io/micropub-cms/commit/0c6bc7125839d8e777627efc63a6e9382bad060d))
* **server:** make the published site URL optional, defaulting to the sign-in address ([5528d8d](https://github.com/luther-io/micropub-cms/commit/5528d8d25555d60c7cb0666c64f6e32aa463dccf))
* **server:** manage reserved handles in D1 via Super Admin Settings ([#71](https://github.com/luther-io/micropub-cms/issues/71)) ([08bcf39](https://github.com/luther-io/micropub-cms/commit/08bcf390b5a7f6dcbf78ed28d32336f13344b5e9))
* **server:** retire root IndieAuth discovery ([#68](https://github.com/luther-io/micropub-cms/issues/68)) ([a0d4e0b](https://github.com/luther-io/micropub-cms/commit/a0d4e0b6c4538d6821e8a40e35f768064593c5b4))
* **server:** revoke a Site's tokens and codes when its handle is renamed ([#67](https://github.com/luther-io/micropub-cms/issues/67)) ([de8483d](https://github.com/luther-io/micropub-cms/commit/de8483db10e268cf1d2939c2ea96398a239b0582))
* **server:** serve Site admin pages at handle-based URLs ([#69](https://github.com/luther-io/micropub-cms/issues/69)) ([c3a6188](https://github.com/luther-io/micropub-cms/commit/c3a6188c04ad7a38cbf1b3e6ce13f640ced67a1b))
* **server:** ship Site sign-in addresses and handle-based admin ([3074767](https://github.com/luther-io/micropub-cms/commit/3074767534d6a38fa5bb74e782123efe91a33bd6))
* **server:** sign in to each Site at its CMS-hosted sign-in address ([#64](https://github.com/luther-io/micropub-cms/issues/64)) ([408a984](https://github.com/luther-io/micropub-cms/commit/408a9840dceac86ac8fd4902c9ef5489503e292e))


### Bug Fixes

* **admin:** bind token forms to their original Site ([#69](https://github.com/luther-io/micropub-cms/issues/69)) ([d7ced14](https://github.com/luther-io/micropub-cms/commit/d7ced1428e5b8553ac6e47aa7bc144a5ac1ae5df))
* **admin:** enforce handle reservations in D1 and bind reservation forms ([#71](https://github.com/luther-io/micropub-cms/issues/71)) ([bf775c5](https://github.com/luther-io/micropub-cms/commit/bf775c51f30114e3c6b3c964c5a98ff7532eedbd))
* **admin:** keep handle previews and availability current ([#66](https://github.com/luther-io/micropub-cms/issues/66)) ([84fa9ff](https://github.com/luther-io/micropub-cms/commit/84fa9ffe3a4421b2c73aede582238527eccb15b1))
* **admin:** keep user statistics readable on phones ([#65](https://github.com/luther-io/micropub-cms/issues/65)) ([80134bf](https://github.com/luther-io/micropub-cms/commit/80134bf28778b1903a8d123dc961799353adc028))
* **admin:** reject renames from stale Site edit forms ([#67](https://github.com/luther-io/micropub-cms/issues/67)) ([7f14ec8](https://github.com/luther-io/micropub-cms/commit/7f14ec8caf1b830a197328567a71bd6a4cbb80d4))
* **bruno:** follow pagination when checking the second Site draft ([e9d7d29](https://github.com/luther-io/micropub-cms/commit/e9d7d295f29805fe0d8c76b65477c13344b6fa66))
* **bruno:** use Site destinations discovered from token config ([3904021](https://github.com/luther-io/micropub-cms/commit/39040212cee22faa81071c91bd735925df015e30))
* **indieauth:** canonicalize Site profile URLs ([#64](https://github.com/luther-io/micropub-cms/issues/64)) ([c6cd5a0](https://github.com/luther-io/micropub-cms/commit/c6cd5a033035e9705f9bf131613fdbe2e263b378))
* **indieauth:** clarify publishing on Site sign-in pages ([#68](https://github.com/luther-io/micropub-cms/issues/68)) ([3f9c002](https://github.com/luther-io/micropub-cms/commit/3f9c00292104103a17bcc6c0ad564000a527dffb))
* **indieauth:** keep publishing URL credentials off public profiles ([#68](https://github.com/luther-io/micropub-cms/issues/68)) ([a41dc7b](https://github.com/luther-io/micropub-cms/commit/a41dc7bca12f05339536ce6b5747108e2d631b13))
* **server:** bind credentials and Site updates to the current handle revision ([#67](https://github.com/luther-io/micropub-cms/issues/67)) ([1dec380](https://github.com/luther-io/micropub-cms/commit/1dec3807fc4cba28c5650b5e129fe0e4f882a02d))
* **server:** default IndieAuth consent to read-only access ([90fe921](https://github.com/luther-io/micropub-cms/commit/90fe9218ac0d7656e06815469ced21a596df27a6))
* **server:** preserve concurrent Published Site URL edits during renames ([#67](https://github.com/luther-io/micropub-cms/issues/67)) ([ff19c65](https://github.com/luther-io/micropub-cms/commit/ff19c65501ad6cffef7c37ba5922b0e729ea50de))
* **server:** restore a Super Admin after a migration rollout ([#62](https://github.com/luther-io/micropub-cms/issues/62)) ([14a0982](https://github.com/luther-io/micropub-cms/commit/14a0982b3b1634f41b3700d459a226ea92f6c643))
* **server:** update the default published URL on handle rename ([#67](https://github.com/luther-io/micropub-cms/issues/67)) ([7d72ba4](https://github.com/luther-io/micropub-cms/commit/7d72ba43e7ac495ef8c38bed27ec27352956e14e))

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
