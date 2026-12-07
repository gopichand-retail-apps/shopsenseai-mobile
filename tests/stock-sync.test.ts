import assert from "node:assert/strict"
import { test } from "node:test"
import { stockSyncReader } from "../server/stock-sync.ts"
import type { StockObservation } from "../shared/contracts.ts"
import { availabilityText } from "../src/content.ts"

test("scoped StockSync observations preserve zero, units, and freshness", async () => {
  const a = {
    businessId: "business",
    locationId: "A",
    productId: "product",
    sku: "00042",
  }
  const now = Date.parse("2026-12-04T18:00:00Z")
  const version4 = {
    locationId: "store-a",
    skuId: "stock-source-id",
    sku: "00042",
    unit: "each",
    onHand: 7,
    reserved: 2,
    available: 5,
    version: 4,
    updatedAt: "2026-12-04T17:58:00Z",
  }
  const version5 = {
    ...version4,
    onHand: 0,
    reserved: 0,
    available: 0,
    version: 5,
    updatedAt: "2026-12-04T17:59:00Z",
  }
  let result:
    | { status: "ok"; rows: unknown }
    | { status: "denied" | "unavailable" } = {
    status: "ok",
    rows: [version4, { ...version4, locationId: "store-b" }],
  }
  let accepted: StockObservation | undefined
  let calls = 0
  const read = stockSyncReader({
    maxAgeMs: 180_000,
    now: () => now,
    mapping: async (scope) =>
      scope.locationId === "A"
        ? { ...a, sourceLocationId: "store-a", sourceSkuId: "stock-source-id" }
        : undefined,
    readInventory: async () => {
      calls++
      return result
    },
    lastAccepted: async () => accepted,
  })
  assert.equal((await read(a))?.onHand, 7)
  assert.equal((await read(a))?.available, 5)
  result = { status: "ok", rows: [version5] }
  accepted = await read(a)
  assert.equal(accepted?.available, 0)
  assert.equal(accepted?.unit, "each")
  assert.equal(accepted?.observedAt, version5.updatedAt)
  assert.equal(availabilityText(accepted), "0 each available")
  assert.equal(availabilityText(undefined), "Unknown · no stock observation")
  result = { status: "ok", rows: [version4] }
  assert.deepEqual(await read(a), accepted)
  result = { status: "ok", rows: [{ ...version4, version: 6 }] }
  assert.deepEqual(await read(a), accepted)
  accepted = undefined
  for (const rows of [
    [],
    [{ ...version4, updatedAt: "2026-12-04T17:55:00Z" }],
    [version4, version5],
    [{ ...version4, sku: "42" }],
    [{ ...version4, locationId: "store-b" }],
    [{ ...version4, available: -1 }],
  ]) {
    result = { status: "ok", rows }
    assert.equal(await read(a), undefined)
  }
  result = { status: "unavailable" }
  assert.equal(await read(a), undefined)
  result = { status: "denied" }
  assert.equal(await read(a), undefined)
  const before = calls
  assert.equal(await read({ ...a, locationId: "B" }), undefined)
  assert.equal(await read({ ...a, businessId: "other-business" }), undefined)
  assert.equal(calls, before)
})
