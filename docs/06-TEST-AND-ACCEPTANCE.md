# P0 test and acceptance

Run `npm.cmd run typecheck`, `npm.cmd run lint` and `npm.cmd run coverage` from the app root with Node 24.15.0. The API suite creates independent SQLite databases under `.local/tests` and starts loopback listeners on OS-assigned ports. The development database is `.local/shopsense-mobile.sqlite`.

The isolated workflow starts with an empty catalog, commits two priced records and reads both from an independent associate session. The exact SKU lookup verifies normalized SKU, record ID, price, source, update time and unknown stock. An independently launched API process reopens the same file. Replaying a command returns the original receipt and preserves revision 2. A consistent SQLite backup restores into a different database file with the same catalog.

Negative checks cover anonymous and cross-business access, associate writes, removed membership, revoked/expired sessions, invalid price and extra fields, duplicate SKU, different command payload under the same operation ID, oversize body, unsupported content type, browser Origin and login limits. Concurrent duplicate HTTP requests through separate API processes and SQLite connections yield one commit and one conflict. The checks include integer price parsing and bundled content validation.

November 27 run passed five tests. Backend and shared-contract coverage was 98.78% lines, 94.37% branches and 100% functions. Identity branch coverage was 97.44%. These metrics exclude native screen coverage. The tool reports no statement metric. Release-dependency audit reported zero known vulnerabilities.

The November 27 Android walkthrough reached the service from the installed development app, entered two products, looked up a SKU, cold-launched the app and signed in as a separate associate. Removing and restoring the emulator's API port mapping exercised the disconnected and retry states. The retry returned the same exact SKU result. [Native product evidence](evidence/shopsense-exact-product.png)

The November 28 [release evidence](RELEASE-EVIDENCE.md) records the follow-up verification of sealed recovery after native process death, account switching and a lost acknowledgement.

See [runtime progress](10-PROGRESS-AND-HANDOFF.md) for the observed Android journey and separate release gates.
