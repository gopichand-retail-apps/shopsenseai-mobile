import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { exportCatalog, legacyCatalog } from "./fixtures/legacy-catalog.ts"

test("catalog export rebuilds legacy keys without changing spelling, IDs or source", async () => {
  const dir = mkdtempSync(join(tmpdir(), "shopsense-export-"))
  const path = join(dir, "legacy.sqlite")
  try {
    const { command, original } = await legacyCatalog(path)
    const prior = readFileSync(path)
    const sql = exportCatalog(path, join(dir, "private.sql"))
    const hex = /decode\('([a-f0-9]+)'/.exec(sql)?.[1]
    assert.ok(hex)
    const snapshot = JSON.parse(Buffer.from(hex, "hex").toString("utf8"))
    assert.equal(snapshot.products[0].name_search, "café filters")
    assert.equal(snapshot.products[0].name, command.item.name)
    assert.equal(snapshot.products[0].id, original.product.id)
    assert.equal(snapshot.products[0].price_minor, 1299)
    assert.deepEqual(JSON.parse(snapshot.receipts[0].result), original)
    assert.deepEqual(readFileSync(path), prior)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
