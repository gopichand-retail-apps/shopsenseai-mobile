# ShopSense AI Mobile architecture

- [Ownership and components](#1-ownership-and-components)
- [Native navigation and use cases](#2-native-navigation-and-use-cases)
- [Scoped discovery](#3-scoped-discovery)
- [Catalog writes and recovery](#4-catalog-writes-and-recovery)
- [Storage and environments](#5-storage-and-environments)
- [Workforce identity and producer contracts](#6-workforce-identity-and-producer-contracts)
- [Walkthrough and extension](#7-walkthrough-and-extension)

## 1. Ownership and components

ShopSense owns its standalone catalog, locally keyed product records, store grants, receipts and discovery results. On connected deployments CommerceHub would own products and offers and StockSync would own each inventory observation. TeamFlow owns the workforce-member reference. The original shopper-facing ShopSense API exposes catalog, search and feedback endpoints and has server-side Gemini ranking. It has a different access contract. This mobile service runs deterministic search without sending queries to a model.

```mermaid
flowchart LR
  Staff[Associate or steward] --> Native[React Native]
  Native --> Secure[SecureStore]
  Native -->|HTTP on development loopback| Local[Local Node API]
  Local --> SQLite[(Private SQLite)]
  Native -->|HTTPS| Hosted[Hosted Node API]
  Native -->|PKCE and refresh| Issuer[Configured workforce issuer]
  Hosted -->|Verify signed identity| Issuer
  Hosted --> PG[(ShopSense PostgreSQL)]
  Hosted -.->|Requires producer grant and mapping| Stock[StockSync]
  Hosted -.->|Requires scoped offer contract| Offers[CommerceHub]
```

| Boundary                 | Source and responsibility                                                                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native shell and screens | [App](../src/App.tsx), [routes](../src/navigation.ts), [access](../src/features/access.tsx), [discovery](../src/features/discovery.tsx) and [catalog editor](../src/features/create.tsx).                                                          |
| Native conditions        | Expo 58, React Native 0.88, Hermes and the New Architecture. React Navigation owns the stack. SecureStore uses Android Keystore or an iOS device-only Keychain entry. Metro is development-only.                                                   |
| HTTP and contracts       | [Routing and admission](../server/http.ts), [mobile transport](../src/transport.ts) and [payload schemas](../shared/contracts.ts). Protected responses use `Cache-Control: no-store`; bounds cover requests, connection concurrency and body size. |
| Storage                  | [SQLite reference](../server/catalog.ts), [PostgreSQL store](../server/postgres-catalog.ts), [database transactions and staff](../server/postgres-identity.ts).                                                                                    |
| Access and recovery      | [Profile](../src/profile.ts), [workforce sign-in](../src/platform/workforce.ts), [secure storage](../src/platform/secure.ts) and [pending journal](../src/platform/recovery.ts).                                                                   |

## 2. Native navigation and use cases

A single native stack opens **SignIn** for signed-out users or **Locations** after session verification. There are no tabs. Locations opens **Search** with a location UUID. Search results open **Product** with a location UUID and product UUID. **Add product** opens **Create**. **Correct product** and **Archive product** open the same route with a product UUID and, for archive, a confirmation mode. Successful save replaces the editor with Product and displays a saved notice. Confirmed rejection opens an inline resolution screen. **Close rejected save** returns to Search. There are no catalog deep links. The development client has a Metro launch link and staged/release sign-in has its own OAuth callback.

| Actor and prerequisite                       | Screen or action                                            | Query, mutation and owner                                                                                              | Result and independent check                                                                                                                                                                                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local enrolled staff                         | SignIn → Locations                                          | `POST /v1/sessions`; local API checks password, stores token hash                                                      | Locations shows only assigned stores. A revoked token fails `/v1/me`. [Acceptance](../tests/acceptance.test.ts)                                                                                                                                                                                                |
| Pre-enrolled workforce staff                 | Configured provider → system browser → callback → Locations | Issuer code and PKCE exchange, then ShopSense `GET /v1/me` reads verified subject binding and grants                   | Cancellation leaves SignIn. An unprovisioned subject with a valid token fails before a ShopSense session is accepted. [OAuth checks](../tests/workforce.test.ts)                                                                                                                                               |
| Associate or steward with a site grant       | Locations → Search → exact SKU, name or maximum price       | `POST /v1/locations/{site}/search`; API and catalog store read a single scope and revision                             | Ranked and bounded result set, empty catalog or filter miss. [Migration and filter checks](../tests/postgres.integration.ts)                                                                                                                                                                                   |
| Same scoped reader                           | Search → Product                                            | `GET /v1/locations/{site}/products/{id}`; API checks current grant and returns product and optional inventory evidence | Shows store, exact price, unit, aisle, source/date and availability. Site denial yields no item. [Stock contract](../tests/stock-sync.test.ts)                                                                                                                                                                 |
| Current steward                              | Search → Add product → Save product                         | `POST /v1/locations/{site}/products`; writes product, location revision and receipt                                    | Opens saved Product; a fresh reader can find the same SKU and price. Concurrent retries share one receipt. [PostgreSQL check](../tests/postgres.integration.ts)                                                                                                                                                |
| Current steward with active item and version | Product → Correct product or Archive product → confirm      | `PATCH /v1/locations/{site}/products/{id}`; apply expected version and record receipt                                  | Search reflects correction or excludes archived item. Scoped detail retains last price and archive time. Back before submission leaves storage intact. [Catalog review](../tests/catalog-review.test.ts)                                                                                                       |
| Originating steward and location             | Reopen editor → Check and retry save                        | Same stored command and same receipt key                                                                               | A lost reply after commit returns the original receipt. A missing or stale target or duplicate SKU opens resolution after a definitive response. A revoked grant hides the draft and leaves the sealed entry available after access is restored. [Receipt and denial checks](../tests/postgres.integration.ts) |
| Signed-in staff                              | Locations → Sign out                                        | Remove local credential and request server-side session or refresh revocation when reachable                           | Unmounts protected stack. A pending command stays in its original authority, profile, staff and location scope. [Recovery checks](../tests/catalog-review.test.ts)                                                                                                                                             |

API method, body and HTTP failures are specified in [Data and API contracts](04-DATA-AND-API-CONTRACTS.md). UI copy is in [the bundled content model](../public/shopsense.model.json). The editor also handles local validation, first invalid field focus, an archive confirmation and a rejected-save close action. A failed close preserves the pending entry. The workspace retries boot or resume if connectivity prevents session verification. If token deletion fails, it presents a sign-out recovery action.

## 3. Scoped discovery

```mermaid
sequenceDiagram
  participant N as Mobile
  participant A as ShopSense API
  participant D as Catalog database
  participant S as StockSync rehearsal
  N->>A: Search with site, query and optional price cap
  A->>D: Check current grant and read one catalog revision
  D-->>A: Active matches in canonical name and SKU order
  A-->>N: Standard results, active presence and truncation
  N->>A: Open product at the same site
  A->>D: Reauthorize and read detail
  D-->>A: Item, price provenance and archive state
  opt Mapped stock in the isolated rehearsal
    A->>S: Read with the mapped actor grant, site and SKU
    S-->>A: Inventory observation or unavailable
    A->>D: Recheck actor, site and product version
  end
  A-->>N: Show price and observed or unknown stock
```

Exact lookup treats SKU as text, preserves leading zeros and applies the existing ASCII uppercase SKU rule. Product-name search applies [`nameSearchV1`](../server/name-search.ts) to the input and indexed name key. NFC makes composed and decomposed accents compare equally. It leaves the original display name untouched and preserves accent distinctions. Results sort by canonical name, then SKU. The price ceiling compares integer cents inclusively. The endpoint returns at most 30 rows plus a truncation flag. Ask the user to refine the query at that boundary. There is no second-page API.

A revision and active-catalog indicator come from the same scope as the results. A zero-match filter and an empty store get separate copy. The client aborts superseded requests on focus or retry and clears old results before displaying a new outcome. A denial purges the site from the current view and rechecks session grants. After a disconnected request, no cached price or stock is presented as current.

Product detail shows the store, the manual source and the price's own update time. A qualified stock observation adds the mapped inventory site, unit, quantity, revision and producer time. ShopSense validates `available = onHand - reserved` with nonnegative safe integers and `reserved ≤ onHand`. The client displays the validated `available` field, including explicit zero. Missing, invalid, old or denied producer data leaves the catalog detail usable with unknown stock. While numeric stock is visible, the client rechecks detail every 15 seconds and clears the observation when its deadline passes. Leaving the view, backgrounding the app or changing sessions aborts the pending read. Returning to detail checks access and freshness again.

## 4. Catalog writes and recovery

```mermaid
sequenceDiagram
  participant N as Steward handset
  participant V as Scoped SecureStore
  participant A as ShopSense API
  participant D as Catalog database
  N->>V: Reserve the command and operation UUID
  N->>A: Send create, correction or archive
  A->>D: Check actor and steward grant, lock scope
  D->>D: Find receipt or commit item, revision and receipt
  D-->>A: Committed result
  alt Receipt delivered
    A-->>N: Validated receipt
    N->>V: Clear that operation
  else Reply lost or application interrupted
    N->>V: Reopen as original steward at original site
    N->>A: Explicit retry with identical command
    A->>D: Reauthorize and check original fingerprint
    D-->>N: Original receipt through the API or a safe denial
  end
```

The receipt identity is `(location UUID, staff UUID, operation UUID)`. The command fingerprint covers the intended change. Reusing a command UUID with different content fails. A legitimate replay returns the original response even after a later product update, provided the current writer still has the grant. A new correction uses the product's current positive integer version. A successful mutation increments the location catalog revision once. Interrupted delivery preserves the sealed draft; rejection is closed only after definitive evidence and explicit acknowledgement.

SQLite runs writes in an immediate transaction, uses WAL and full synchronization, and enforces one SKU per store. PostgreSQL locks the location and rechecks the current staff and steward grant before receipt lookup. Reads use a checked-out connection and repeatable-read transaction. Scoped site, business and actor values are evaluated within that transaction or mutation routine. Neither adapter merges quantities or prices across sites. See the [SQLite ADR](adr/0001-local-catalog.md) and [PostgreSQL command routine](../migrations/postgres/002-catalog-mutation.sql).

## 5. Storage and environments

| Profile             | Service and trust                                                                                                                                                 | Local persistence                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Development         | Workstation Node, SQLite and Metro over loopback. Native development build with ADB reverse on Android.                                                           | Operator-selected `SHOPSENSE_SQLITE_FILE` or default private file; hashed scrypt credentials and sessions.                        |
| Rehearsal           | Bundled local Android profile and certificate-verified Node HTTPS using a disposable CA. PostgreSQL on loopback, dedicated password runtime.                      | App-specific PostgreSQL catalog and isolated SecureStore namespace.                                                               |
| Staging and release | Explicit distinct HTTPS origins and workforce OAuth with only public configuration in the native package. API owns the verified TLS database connection and role. | App-owned PostgreSQL. SecureStore saves the refresh credential, memory holds API access token and neither stores catalog results. |

USD has exponent 2. Wire prices are integer minor units. IDs for the local actor, location, product and command are UUIDs. Native producer identifiers remain in their source namespaces and map explicitly to those UUIDs. Apps never read producer-internal tables. The normal mobile flows use no microphone, model API, analytics or external catalog writes. Node request logs hold a request ID, status and duration. See [security and permissions](05-SECURITY-AND-PERMISSIONS.md), [design and accessibility](08-PERFORMANCE-AND-ACCESSIBILITY.md) and [native build and signing](07-MOBILE-BUILD-AND-RELEASE.md).

The [migration exporter](../tools/export-catalog-migration.ts) recomputes canonical keys from schema-2 or schema-3 SQLite while preserving display names, IDs, access grants, minor units, versions, archive state and receipts. The private import excludes sessions. The destination must be empty and already migrated. Reconcile raw per-site totals, find both NFC and decomposed queries, and resolve sealed commands on their original API before cutover. Preserve standalone records as their own source. Export and rehearse a copy, map only approved external identities, quiesce the old writer and reconcile acknowledged receipts before routing reads. Before new writes, restore the old route if verification fails. After new writes, retain the new receipts and use a forward repair or explicit reconciled replay. [Full migration and restore runbook](INFRASTRUCTURE-AND-COST.md#migration-and-rollout)

## 6. Workforce identity and producer contracts

The mobile client starts a provider flow with a prospective verifier retained only for that attempt and accepts the exact environment callback. The issuer handles its provider credentials. The API uses a configured issuer and its asymmetric public keys, validates issuer, signature, authenticated audience and a maximum 15-minute token lifetime, then resolves `(issuer, subject)` to an active staff UUID. App or provider metadata grants no site or role. The private [workforce migration](../migrations/postgres/004-workforce-identity.sql) preserves grants and legacy actor IDs and uses the existing receipt routine for workforce writes through a transaction-only compatibility session. The [federated runtime grant](../migrations/postgres/grant-federated-runtime.psql) excludes password hashes and legacy session storage. ShopSense account revocation takes effect on the next API request. Sign-out clears the device and requests issuer refresh revocation when online; a previously issued access token expires within the configured short lifetime.

| Owner and current contract                                                                                                                                                                          | Required enablement and observable check                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **CommerceHub**, OpenAPI 1.0.0, `GET /api/v1/products` and `GET /api/v1/products/{slug}`. The synthetic DTO has product UUID, slug, name and `priceMinor`.                                          | Supply an authorized business/site product and effective offer read with stable product/offer IDs, exact SKU/barcode as text, amount, currency, minor exponent, offer revision and timestamp. An associate sees the mapped store A offer for `00042`, a store B denial leaks no product and an expired offer supplies no price.                                                                                                                                                            |
| **StockSync** owns inventory and movements. OpenAPI 1.0.0 exposes `GET /api/v1/inventory?locationId=…&search=…` with `stocksync.sid`. The checked-out API scopes associates to their home location. | The StockSync backend owner needs to qualify a read-only service contract that verifies the delegated workforce actor and current business/site grant. Prove authorized exact item `00042`, denied other site, revocation during an outstanding read, stable native IDs and units, monotonic revisions and observation freshness. [StockSync OpenAPI contract](https://github.com/gopichand-retail-apps/stocksync-backend/blob/b3312d4edb819c597be5a355ac0fc9aaf091e797/docs/openapi.yaml) |
| **Workforce operator and TeamFlow**. TeamFlow owns the immutable workforce member reference and ShopSense owns its grants.                                                                          | Provision the correct staff UUID first and verify control of the identity before binding it to the workforce reference. An unknown identity creates neither an issuer user nor a business grant. Revoking the mapped site blocks the next mutation and replay while a second authorized reader still sees the prior value.                                                                                                                                                                 |

### StockSync rehearsal

The [hosted entry point](../server/hosted.ts) loads the [StockSync configuration](../server/stock-sync-config.ts) only when explicitly enabled under the rehearsal profile. The default is off, and staging and release reject attempts to enable this transport. The PostgreSQL service resolves the actor and the business/store grant before making the request. It rechecks the actor, store and product revision after the producer replies. The outbound request uses the corresponding synthetic StockSync session cookie and mapped location with the SKU as a text filter. The service uses GET, a two-second timeout, a 64 KiB response cap and a 128-row limit. Redirects are rejected. No upstream call runs for catalog search or mutations.

| Server setting                     | Rehearsal value                                                                                                                     |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `SHOPSENSE_STOCKSYNC_MODE`         | `off` by default. `rehearsal` enables the synthetic transport only with `SHOPSENSE_API_PROFILE=rehearsal`.                          |
| `SHOPSENSE_STOCKSYNC_ORIGIN`       | Exact `http://127.0.0.1:<port>` origin for an isolated producer fixture.                                                            |
| `SHOPSENSE_STOCKSYNC_FIXTURE_FILE` | Private server-side JSON with `mappings` and `grants` arrays. Inject only synthetic sessions.                                       |
| `SHOPSENSE_STOCKSYNC_MAX_AGE_MS`   | Integer 1,000–300,000. The common test value is 60,000. Both consumers need the same owner-approved freshness limit before rollout. |

Each mapping names the ShopSense UUIDs `businessId`, `locationId`, `productId` and the exact `sku` and `unit`. `sourceLocationId` and `sourceSkuId` match the producer's native strings `locationId` and `skuId`. Each grant names `actorId`, `businessId`, `locationId`, `sourceLocationId` and the fixture-only `sessionCookie` value. Missing, duplicated or mismatched bindings withhold stock. The mobile client receives the projected `siteId`, `skuId`, unit, three quantities, `version`, `observedAt` from producer `updatedAt`, and the server-computed `validUntil`. The API keeps its existing `availability` field for older clients. Producer credentials and bindings stay server-side.

The [reader](../server/stock-sync.ts) compares the producer timestamp against an injected UTC clock and accepts ages from zero through the configured limit. For each actor and immutable mapping it records the revision, timestamp and balance fingerprint after authorization and validation. A lower revision, earlier timestamp or conflicting same-revision balance is withheld. The latest-started read supersedes an outstanding read for the same scope. Failure, expiry and denial return unknown while preserving the rejection watermark. The process never serves stored quantities. The bounded rehearsal watermark survives requests within a process and resets on restart. It accepts at most 4,096 distinct scopes per process and fails closed for new scopes beyond that limit. A durable or producer-guaranteed monotonic observation contract across restarts and replicas is part of live qualification.

StockSync v1.0.0 at `b3312d4edb819c597be5a355ac0fc9aaf091e797` exposes a local session cookie and an inventory row update timestamp. Live qualification requires the StockSync backend owner to confirm that its published timestamp represents the authoritative observation time, including when balances stay unchanged. The owner also needs to verify an employee-bound delegated read with business and site isolation and a bounded exact-item response. Confirm these requirements using authorized store A, unauthorized store B, producer-side grant revocation while a read is held, and fresh, expired and regressive observations. Enable a hosted connection only after both consumers pass this check against the same producer contract. Turn stock off to roll back the reader while keeping catalog operation available. The rehearsal uses existing local tooling for $0 and needs no catalog migration. Include the initial read plus at most four refreshes per minute per open stock detail in a future capacity check.

### Workforce enrollment

For live enrollment, use one closed issuer per environment, turn off public sign-up and anonymous use and select only approved providers. In each provider console register the issuer's HTTPS `/auth/v1/callback` and in the issuer allow exactly `shopsense-mobile-staging://auth/callback` or `shopsense-mobile://auth/callback` for the corresponding app. Use `google`, `azure`, `apple` or `facebook` in `EXPO_PUBLIC_SHOPSENSE_AUTH_PROVIDERS`. Microsoft uses Azure Entra and the `email` scope. Provider credentials and admin keys stay in the issuer/operator store. Configure asymmetric signing, a 15-minute-or-shorter JWT lifetime, and use a separate ordinary login for database runtime.

- **Google** uses a web OAuth client with the issuer callback and an approved consent configuration. Restrict test access to enrolled staff. [Google setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- **Microsoft** uses an Entra web app registration with the permitted tenant, callback, client ID and secret. Set the issuer's Azure tenant URL and verify the email scope in the approved tenant. [Microsoft setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure)
- **Apple** uses an eligible existing Sign in with Apple Services ID and the issuer's HTTPS domain and return URL. Keep the Apple signing material with the owner and rotate the browser OAuth secret before its expiry. [Apple setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-apple)
- **Facebook** uses the app ID and secret in the issuer and the exact callback under Facebook Login redirect settings. Verify approved test users and permissions before changing availability. [Facebook setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-facebook)

The operator creates the Auth identity through the admin path with sign-up closed. A staff member proves control of the pre-enrolled account and explicitly links their approved provider in an authenticated operator-supervised session. Verify the issuer reports the expected provider identity and the original Auth user UUID. Record that subject alongside the existing ShopSense staff UUID and TeamFlow member ID using migration-owner privileges, then assign ShopSense site roles separately. Email equality is insufficient proof to approve a binding.

The issuer owner must configure a Custom Access Token Hook that emits the signed boolean `workforce_verified` only for verified enrollments. Store the exact provider and immutable linked identity identifiers in an operator-controlled registry. For OAuth and refresh, compare the issuer's current linked identities against that registry and reject an unexpected identity, including an automatic email-based link. Require verified OAuth provenance on refresh. The hook grants no ShopSense roles. Its configuration belongs to the common issuer. The ShopSense API rejects a missing or false claim even for a valid issuer JWT and an existing staff binding. [Supabase access-token hook](https://supabase.com/docs/guides/auth/auth-hooks/custom-access-token-hook) · [Identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking)

For each provider on an installed staging build verify success, cancellation, an expired credential, an unknown first sign-in with an issuer user count check, and revocation followed by a fresh authorized read. Also try a different provider identity with a matching email and verify that it receives no workforce access. [Closed Auth configuration](https://supabase.com/docs/guides/auth/general-configuration)

## 7. Walkthrough and extension

Trace an interrupted correction from [CatalogForm.submit](../src/features/create.tsx) through the [scoped journal](../src/platform/recovery.ts), the [PATCH client](../src/transport.ts), the [HTTP command](../server/http.ts) and the [receipt lookup](../migrations/postgres/002-catalog-mutation.sql). Run [the PostgreSQL integration test](../tests/postgres.integration.ts). Compare the fresh detail and the receipt, product version and catalog revision after simulated reply loss, restart and replay. Revoke the steward before a second correction and compare price and version from the separately authorized associate.

As an extension exercise, add an explicit zero-price product to a disposable store and filter with a maximum price of `0.00`. Check that the free item is present, a one-cent item is absent and removing the filter restores both in canonical-name and SKU order. Run `node --test tests/catalog-review.test.ts` with the new boundary and compare the same query through the mobile screen.

See the [requirements matrix](REQUIREMENTS-TRACEABILITY.md) for planned use cases and the [release evidence](RELEASE-EVIDENCE.md) for current commands, results, devices and owner-controlled gates.
