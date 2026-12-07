import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"
import { test } from "node:test"
import { openDatabase, transaction } from "../server/database.ts"
import { createApi } from "../server/http.ts"
import { login, provision } from "../server/identity.ts"
import { nameSearchV1 } from "../server/name-search.ts"
import { searchResponse } from "../shared/contracts.ts"

const scratch = resolve(import.meta.dirname, "../.local/tests")
test("1000-product standard search bounds results and records localhost latency", async (context) => {
  mkdirSync(scratch, { recursive: true })
  const folder = mkdtempSync(join(scratch, "volume-"))
  const db = openDatabase(join(folder, "volume.sqlite"))
  const server = createApi(db)
  try {
    const account = {
      username: "volume-steward",
      password: "synthetic-only-search-volume",
      role: "steward" as const,
    }
    const { staffId, locationId } = await provision(db, account, {
      organization: "Synthetic",
      location: "Volume lab",
    })
    const { token } = await login(db, account)
    const insert = db.prepare(`
      INSERT INTO products (id, location_id, sku, name, name_search, unit, price_minor, aisle, created_by, updated_at)
      VALUES (?, ?, ?, ?, ?, 'each', ?, NULL, ?, ?)
    `)
    const now = new Date().toISOString()
    transaction(db, () => {
      for (let i = 0; i < 1_000; i += 1) {
        const name =
          i % 2 === 0 ? `Caf\u00e9 container ${i}` : `Cafe\u0301 container ${i}`
        insert.run(
          randomUUID(),
          locationId,
          `VOLUME-${i}`,
          name,
          nameSearchV1(name),
          100 + i,
          staffId,
          now,
        )
      }
      db.prepare("UPDATE locations SET revision = 1000 WHERE id = ?").run(
        locationId,
      )
    })
    await new Promise<void>((done, reject) => {
      server.once("error", reject)
      server.listen(0, "127.0.0.1", done)
    })
    const { port } = server.address() as AddressInfo
    const times: number[] = []
    for (let i = 0; i < 60; i += 1) {
      const start = performance.now()
      const response = await fetch(
        `http://127.0.0.1:${port}/v1/locations/${locationId}/search`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            kind: "text",
            query: i % 2 === 0 ? "Caf\u00e9 container" : "Cafe\u0301 container",
            maxPriceMinor: 1000,
          }),
          signal: AbortSignal.timeout(6_000),
        },
      )
      assert.equal(response.status, 200)
      const result = searchResponse.parse(await response.json())
      times.push(performance.now() - start)
      assert.equal(result.products.length, 30)
      assert.equal(result.truncated, true)
      assert.equal(result.hasActiveProducts, true)
      assert.equal(result.catalogVersion, 1000)
      assert.ok(result.products.every((value) => value.priceMinor <= 1000))
    }
    times.sort((a, b) => a - b)
    const quantile = (percentile: number) =>
      times[Math.ceil(times.length * percentile) - 1]?.toFixed(2)
    context.diagnostic(
      `60 localhost HTTP searches over 1,000 products: p50 ${quantile(0.5)} ms, p95 ${quantile(0.95)} ms`,
    )
  } finally {
    if (server.listening)
      await new Promise<void>((done) => server.close(() => done()))
    db.close()
    rmSync(folder, { recursive: true })
  }
})
