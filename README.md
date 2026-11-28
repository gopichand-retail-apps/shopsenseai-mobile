# ShopSense AI Mobile

ShopSense AI helps a store associate locate products and verify catalog facts. The first slice runs against an empty, dedicated local catalog. A steward can add priced products and an associate can look them up by exact SKU or name, with an optional price ceiling.

**Status · Synthetic local preview.** Android and iOS share React Native source. See the [release record](docs/RELEASE-EVIDENCE.md) for tested builds and the [acceptance record](docs/06-TEST-AND-ACCEPTANCE.md) for observed behavior.

[Android product detail captured after exact lookup](docs/evidence/shopsense-exact-product.png)

## Run locally

Use Node 24.15.0, npm 11.12.1 and the tooling in the [native build guide](docs/07-MOBILE-BUILD-AND-RELEASE.md). The API binds to `127.0.0.1:5771`. Metro is on `127.0.0.1:5772`. Probe these ports before starting either process.

```powershell
npm.cmd ci
npm.cmd run enroll -- bootstrap preview-steward "Synthetic merchant" "North Store"
npm.cmd run enroll -- add preview-associate '<location UUID>' associate
npm.cmd run api
```

Enrollment generates private passwords. Copy them into local secure storage and use them to sign in. The [onboarding guide](docs/REAL-DATA-ONBOARDING.md) explains the catalog workflow and how to keep each test separate. The Android development app reaches the API through ADB reverse on the named emulator.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run coverage
npm.cmd run bundle:android
npm.cmd run bundle:ios
```

## Repository

- `src/` contains native screens, API and device adapters. `public/shopsense.model.json` contains bundled interface copy.
- `server/`, `shared/` and `migrations/` contain the HTTP service, typed contracts and catalog database schema.
- `tests/` exercises loopback HTTP with separate file-backed SQLite databases.
- `docs/handoff/` preserves the two source inputs byte for byte.

[Documentation index](docs/00-START-HERE.md) · [Architecture](docs/03-ARCHITECTURE.md) · [Progress](docs/10-PROGRESS-AND-HANDOFF.md)

The app labels all searches as standard. Stock is unknown because this slice has no stock observations. Provider assistance, upstream catalog synchronization and operational distribution each have separate gates in the [requirements matrix](docs/REQUIREMENTS-TRACEABILITY.md).
