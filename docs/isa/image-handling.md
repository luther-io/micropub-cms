# Image Handling — ISA

[Original criteria and earlier verification results](https://github.com/luther-io/micropub-cms/blob/4afaf1264c815aea5cf19684311700b10751a273/docs/isa/image-handling.md)

## Status

### media/ISC-14 — 3/3 yes in production, 2026-12-15

Tested [CMS v0.0.21](https://github.com/luther-io/micropub-cms/commit/efda5e84b1f73c5fc302987d21dede98cbf82beb) and [Astro 44bcb09](https://github.com/luther-io/astro.luther.io/commit/44bcb09c57bada2ae8c8b64a9e1d0826613e2071) on the location-enabled Site in Chromium at 390 × 844 and 1280 × 844.

1. **Place and local time — yes.** [Cole Park](https://luther.io/photos/cole-park-corpus-christi/) displayed “Taken 13 Apr 2023, 18:27 (camera time) in Corpus Christi, Texas, United States”. The photo details omitted coordinates.
2. **Attribution — yes.** All eight Cole Park frames and all four [Red Fort](https://luther.io/photos/red-fort-new-delhi/) frames displayed [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) beside the place.
3. **Missing location — yes.** The [bike ride photo](https://luther.io/photos/details-of-today-s-bike-ride/) omitted both place and credit.

The local end-to-end check used a generated geotagged JPEG, a live Maps.co lookup and `GET /media?q=source` with a read-only token. Switching to an untagged gallery frame hid both place and credit. Switching back restored them.
