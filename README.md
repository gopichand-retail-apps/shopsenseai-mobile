# ShopSense AI Mobile

When a shopper asks what an item costs at this store, open ShopSense, pick your store and look up the exact SKU. The product detail shows the recorded price, currency, source and time so you can tell the shopper where that answer came from. If availability reads **Unknown · no stock observation**, check stock before promising the item. A catalog match alone establishes that the store has a catalog entry.

<img src="docs/evidence/shopsense-shift-product.png" width="440" alt="Android product details for Camp Mug, SKU 00042, at North Test Store. The manual price is USD 12.34 and availability is unknown.">

_An exact SKU lookup at North Test Store shows a manually recorded price and when it was entered. Availability requires a separate stock observation._

## Find an item on shift

1. Sign in and choose an assigned store.
2. Select **Exact SKU**, enter the item code including any leading zeros, then tap **Search catalog**. Use **Product name** if you only know the name. The optional USD price ceiling is inclusive.
3. Open the result. Check the store, price, source and recorded date. If the price filter hides the item, clear the ceiling and search again. When a qualified StockSync observation is available, detail shows the quantity and unit alongside the inventory site, revision and observation time. **0 each available** is a confirmed observation. **Unknown · no stock observation** can mean the feed is off, the observation expired or stock could not be confirmed for this account and store. Reopen detail to check again.
4. A steward can use **Add product** from Search and **Correct product** or **Archive product** from detail. If a save is interrupted, sign in as the same steward, return to the same store and reopen **Add product**. Use **Check and retry save** to reconcile the original entry. A successful save opens product detail.

<img src="docs/evidence/shopsense-shift-search.png" width="440" alt="Android exact SKU search at North Test Store. SKU 00042 and a USD 12.34 ceiling return one Camp Mug result.">

_The exact search preserves the leading zeros and includes the product at the price ceiling._

<img src="docs/evidence/shopsense-pending-save.png" width="440" alt="Android Add product screen with the original synthetic SKU and price, a save outcome warning and the Check and retry save button.">

_The originating steward can check the same sealed save after a connection interruption._

ShopSense owns standard catalog search and manually recorded prices. StockSync owns inventory balances and movements. The optional StockSync reader is available for an isolated synthetic rehearsal. Live StockSync inventory and CommerceHub offers require producer qualification. [StockSync configuration and enablement](docs/03-ARCHITECTURE.md#stocksync-rehearsal)

## Run an isolated preview

The native client uses one ShopSense catalog API. In development, the Node service runs on the workstation at `127.0.0.1:5771` and owns a private SQLite file. Metro serves the development bundle on `127.0.0.1:5772`. The workstation operator starts both. This sequence starts with a fresh synthetic catalog. Use the [Android setup and install commands](docs/07-MOBILE-BUILD-AND-RELEASE.md) for JDK/SDK prerequisites, the assigned emulator and ADB reverse.

From the repository root, check that ports 5771 and 5772 are available and use Node 24.15.0 and npm 11.12.1. Set the same `SHOPSENSE_SQLITE_FILE` for both enrollment and the API.

```powershell
npm.cmd ci
$env:SHOPSENSE_SQLITE_FILE = Join-Path $PWD ".local/shift-preview-$([guid]::NewGuid()).sqlite"
npm.cmd run enroll -- bootstrap preview-steward "Synthetic merchant" "North Store"
npm.cmd run api
```

Enrollment prints a generated password. Keep it private. In another terminal, check `Invoke-RestMethod http://127.0.0.1:5771/health` for `status: ready`. Start Metro with `npm.cmd run start` after following the native build steps. Sign in as `preview-steward`, open **North Store** and add **Camp Mug**, SKU `00042`, price `8.45`, unit **each**. Return to Search and look up `00042`. Detail should show **USD 8.45**, **Manual catalog entry** and **Unknown · no stock observation**.

## HTTPS catalog and staff access

The ShopSense service operator runs `npm.cmd run api:hosted` with a dedicated PostgreSQL database and Node HTTPS listener. Apply the app migrations, grant the matching runtime role, supply `SHOPSENSE_DATABASE_URL`, `SHOPSENSE_API_PROFILE`, `SHOPSENSE_PUBLIC_ORIGIN` and the TLS files, then verify `GET /health` on its configured origin. PostgreSQL stores catalog records, store grants, revisions and command receipts. The local rehearsal uses a disposable local CA; staging and release use separately approved HTTPS origins. A packaged build carries its JavaScript and public configuration. [Service configuration and recovery](docs/INFRASTRUCTURE-AND-COST.md)

Staging and release require a closed workforce issuer, separately configured through `SHOPSENSE_AUTH_ISSUER` on the API and `EXPO_PUBLIC_SHOPSENSE_AUTH_ISSUER`, `EXPO_PUBLIC_SHOPSENSE_AUTH_KEY` and `EXPO_PUBLIC_SHOPSENSE_AUTH_PROVIDERS` in the mobile build. An administrator pre-enrolls staff and grants each site. Only configured sign-in providers appear. Each service checks its own grants. [Workforce setup and producer requirements](docs/03-ARCHITECTURE.md#6-workforce-identity-and-producer-contracts)

If the service cannot be reached, the handset clears live search and detail on the next request and offers retry. Catalog facts require a connection. SecureStore keeps a pending command for recovery by the originating steward at the originating location.

## Platforms and checks

React Native and Expo share the Android and iOS app, version 0.1.0. The [native build guide](docs/07-MOBILE-BUILD-AND-RELEASE.md) covers the Android preview and the separate iOS build requirements. The [release record](docs/RELEASE-EVIDENCE.md) lists verified artifacts and distribution status.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run coverage
npm.cmd run bundle:android
```

[Architecture](docs/03-ARCHITECTURE.md) · [Documentation index](docs/00-START-HERE.md) · [Test and acceptance guide](docs/06-TEST-AND-ACCEPTANCE.md)
