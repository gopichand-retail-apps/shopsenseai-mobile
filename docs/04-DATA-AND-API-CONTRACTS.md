# Data and API contracts

The runtime contract is `shared/contracts.ts`. The API is bound to `127.0.0.1:5771`, with bearer authentication on all versioned routes except login. Scope is looked up from the active staff record and membership on each catalog operation. JSON request bodies are limited to 4 KiB.

| Method and path                        | Success response                                                    | Scope and errors                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `GET /health`                          | 200 readiness                                                       | Loopback only, no staff or product details                                                                      |
| `POST /v1/sessions`                    | 201 identity, locations and token                                   | Normalized username + password, 400 or 401                                                                      |
| `GET /v1/me`                           | 200 identity and locations                                          | Active session, 401 otherwise                                                                                   |
| `DELETE /v1/sessions/current`          | 200 session revoked                                                 | Active session                                                                                                  |
| `POST /v1/locations/{id}/search`       | 200 mode, scoped revision, active presence, products and truncation | Exact SKU or text with optional maximum price. Max 30 results, sorted by normalized name and SKU. 400, 401, 403 |
| `GET /v1/locations/{id}/products/{id}` | 200 verified product                                                | Current store grant and product under that store. 401, 403, 404                                                 |
| `POST /v1/locations/{id}/products`     | 201 committed product and revision, 200 replay                      | Steward at the location. 409 on duplicate SKU or changed operation payload                                      |

Errors have a code and request ID. Other applicable statuses include 413, 415, 429 and 503. All responses are no-store. Products have a stable manual source ID, integer USD cents, unit, optional aisle, UTC update instant and unknown availability. Empty text lists the first page and exact SKU never falls back. There is no pagination beyond the capped first page in this slice.

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ LOCATIONS : owns
  ORGANIZATIONS ||--o{ STAFF : enrolls
  STAFF ||--o{ MEMBERSHIPS : holds
  LOCATIONS ||--o{ MEMBERSHIPS : grants
  STAFF ||--o{ SESSIONS : establishes
  LOCATIONS ||--o{ PRODUCTS : catalogs
  LOCATIONS ||--o{ RECEIPTS : scopes
  STAFF ||--o{ RECEIPTS : submits
```

Migration `001-catalog.sql` creates the schema once in a write transaction. The migration runner rejects unknown schema versions. Unique scoped SKU and command IDs enforce invariants across connections. Roll forward with a versioned migration and a verified isolated restore. Keep the DB and its journal from the same snapshot. Use the SQLite backup API or stop the app before making a cold copy.

Migration `003-canonical-name-search.sql` refreshes the existing derived name keys and index entries in the upgrade transaction. The normalized name key uses NFC, Unicode lowercase and a final NFC pass for writes and text reads. `hasActiveProducts` is an additive response field based on all active products at the authorized location, independent of query and price. Updated clients accept older responses and can infer active presence from unfiltered browse. Older clients accept the new response fields. Deploy the SQLite service before updated mobile clients so filtered searches and correction-target rejections carry the new signals. Preserve a pre-upgrade SQLite backup. After writes resume, use forward recovery to preserve subsequent commits.

## Catalog changes and recovery

`PATCH /v1/locations/:locationId/products/:productId` takes `operationId`, matching `productId`, `expectedVersion` and either an `item` or `archive: true`. An authorized steward receives the committed product and catalog revision. A stale or archived product returns `409 stale`. An archived product stays available to scoped detail as a historical record, keeps its SKU reserved and is omitted from search. Price retains its last recorded timestamp on archive. Availability remains unknown because this catalog has no stock observation source.

SQLite schema 2 adds product version and archive time and preserves product IDs and existing receipt bytes. One transaction authorizes the current steward, resolves any matching receipt, applies the change, advances the store catalog revision and writes the receipt. A reused operation ID with a different command returns `409 changed`. A scoped mutation rejected for conflict, staleness, duplicate SKU or a missing target also carries `saveRejected: true`. A generic `404 missing` omits this field. The mobile vault keeps one unresolved mutation per API origin, account and store. Sign-out removes the local bearer credential and attempts server revocation. It retains the sealed command for the original steward and retries only upon explicit action. A verified receipt closes the pending command automatically. The steward must acknowledge a definitive rejection on the resolution screen. Transport failures and access denials leave the command pending under its original ID.
