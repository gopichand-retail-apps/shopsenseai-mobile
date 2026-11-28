# Decision 0001 · One dedicated local catalog

**Accepted scope:** synthetic P0 under the November 24 V3 approval.

Use Node's embedded SQLite driver and an app-owned file for the loopback service. A transaction covers product, revision and receipt. Tests use different files. This avoids a separate database listener and does not rely on the existing shopper backend's shared runtime identity. Standard search uses bounded SQL queries without hosted search, LLM or embeddings.

The trade-off is a single local service with serialized writes and synchronous SQL calls. If measured contention, a governed remote deployment or platform ownership requires an exit, import and reconcile the source IDs and records through an approved service. Keep one writer during migration. Separate remote identity and spend reviews remain required.
