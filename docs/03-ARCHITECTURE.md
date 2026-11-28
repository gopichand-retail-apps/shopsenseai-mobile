# ShopSense AI Mobile architecture

## 1. Product and ownership

V3 design approved November 24, 2026. P0 is a synthetic standalone namespace owned by this app. A separate catalog is necessary because the current shopper API offers product and search operations, but its organization-bound runtime credential provides no verified staff/location grant for mobile. The original server's route table includes `GET /api/v1/catalog`, `POST /api/v1/search` and `POST /api/v1/feedback`. Its `recommendations.mjs` grounds selected candidate IDs and `gemini-provider.mjs` calls REST `generateContent` server-side. This mobile slice makes no AI calls.

| External domain                | Integration decision                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------- |
| Original ShopSense search      | Future read adapter after approved staff identity and contract tests                        |
| CommerceHub offers and catalog | Canonical in connected mode. Require source ID/version mapping and a scoped read projection |
| StockSync availability         | Canonical in connected mode. Require a dated observation to assert stock                    |
| Platform identity              | Require verified issuer and store membership before shared use                              |

## 2. Components and data flow

```mermaid
flowchart LR
  Staff[Associate or steward] --> Native[React Native native stack]
  Native --> Secure[OS keychain or keystore]
  Native -->|Loopback HTTP| API[Node HTTP and Zod]
  API --> Identity[Sessions and store grants]
  API --> Catalog[Catalog queries and writes]
  Identity --> Store[(App-owned SQLite)]
  Catalog --> Store
```

| Module                   | Responsibility                                       | Interface and data                                                                       |
| ------------------------ | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/features/`          | Login, store selection, search/detail and creation   | Typed native navigation and API adapter. Search and product views hold transient results |
| `src/platform/secure.ts` | Protect token and pending submission                 | SecureStore with staff/location keys for pending commands                                |
| `server/http.ts`         | Loopback admission, routing, validation and deadline | Versioned REST and safe error codes                                                      |
| `server/identity.ts`     | Scrypt, session and location authorization           | Staff, membership and token hashes in SQLite                                             |
| `server/catalog.ts`      | Scope, filter, record product and receipt            | Product and catalog revision in the same transaction                                     |
| `shared/contracts.ts`    | Payload validation and integer currency              | Zod schemas consumed by client, service and tests                                        |

Expo 58 uses React Native 0.88 with Hermes. Fabric renders native views and TurboModules access OS-backed APIs over the New Architecture. Metro serves JavaScript to the development build. A packaged production bundle supplies its own JavaScript. Windows uses local Android Gradle builds. iOS uses the same TypeScript entry point and requires Mac/Xcode for native testing. [Expo SDK matrix](https://docs.expo.dev/versions/v58.0.0/) · [React Native New Architecture](https://reactnative.dev/architecture/landing-page)

## 3. Consistency and recovery

```mermaid
sequenceDiagram
  participant A as Steward
  participant U as Mobile
  participant S as API
  participant D as SQLite
  A->>U: Save priced product
  U->>U: Protect pending command
  U->>S: Create with stable operation ID
  S->>D: Check grant and commit product, revision, receipt
  D-->>S: Commit
  S-->>U: Receipt or uncertain network outcome
  U->>S: Retry same command if outcome unknown
  S-->>U: Same committed receipt after reauthorization
```

SQLite is relational, versioned and file-backed. WAL with full synchronization and bounded lock waits works for this single loopback service. A unique store/SKU and immediate write transaction protect simultaneous creates across connections. Reads take a consistent revision and scoped snapshot. A remote or multi-instance deployment needs an approved identity and storage design. [SQLite decision](adr/0001-local-catalog.md) · [Node SQLite](https://nodejs.org/download/release/v24.15.0/docs/api/sqlite.html)

## 4. Cross-cutting decisions

The client fetches on focus and aborts superseded reads. It stores no offline results. Pending creates remain recoverable by their originating staff/location. No queued operation replays automatically. No provider, telemetry, messaging or upstream writes exist in the runtime. Color and density follow V3’s search-first design. See [permissions](05-SECURITY-AND-PERMISSIONS.md), [screen design](SCREEN-DESIGN-SPEC.md), [performance](08-PERFORMANCE-AND-ACCESSIBILITY.md) and [acceptance](06-TEST-AND-ACCEPTANCE.md).

Operational approvals remain for retention, recovery targets, trusted HTTPS, platform identity, signing, distribution and the owner of each upstream source. Before changing any source authority, export the approved snapshot, map IDs, reconcile counts and scope, freeze the old writer, verify the new read models and switch once.
