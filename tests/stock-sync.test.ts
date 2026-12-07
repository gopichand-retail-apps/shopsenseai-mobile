import assert from "node:assert/strict"
import { test } from "node:test"
import {
  type StockReadResult,
  type StockScope,
  stockSyncReader,
} from "../server/stock-sync.ts"
import { stockObservation } from "../shared/contracts.ts"
import { availabilityText, currentStock } from "../src/content.ts"

const scope: StockScope = {
  actorId: "associate",
  businessId: "B",
  locationId: "A",
  productId: "product",
  sku: "00042",
  unit: "each",
}
const clock = Date.parse("2026-12-04T18:00:00Z")
const revision4 = {
  locationId: "store-a",
  skuId: "source-item-42",
  sku: "00042",
  barcode: "00042",
  unit: "each",
  onHand: 7,
  reserved: 2,
  available: 5,
  version: 4,
  updatedAt: "2026-12-04T17:59:00Z",
}
const revision5 = {
  ...revision4,
  onHand: 0,
  reserved: 0,
  available: 0,
  version: 5,
  updatedAt: "2026-12-04T18:00:00Z",
}
const ok = (...rows: unknown[]): StockReadResult => ({ status: "ok", rows })
const granted = async () => true

function reader(
  readInventory: () => Promise<StockReadResult>,
  now = () => clock,
) {
  return stockSyncReader({
    maxAgeMs: 60_000,
    now,
    mapping: () => ({
      ...scope,
      sourceLocationId: "store-a",
      sourceSkuId: "source-item-42",
    }),
    readInventory,
  })
}

test("stock accepts the exact freshness boundary with native IDs and explicit zero", async () => {
  let result = ok(revision4)
  let now = clock
  const read = reader(
    async () => result,
    () => now,
  )
  const first = await read(scope, granted)
  assert.deepEqual(first, {
    source: "stocksync",
    siteId: "store-a",
    skuId: "source-item-42",
    unit: "each",
    onHand: 7,
    reserved: 2,
    available: 5,
    version: 4,
    observedAt: "2026-12-04T17:59:00Z",
    validUntil: "2026-12-04T18:00:00.000Z",
  })
  assert.equal(availabilityText(currentStock(first, now)), "5 each available")
  now++
  assert.equal(await read(scope, granted), undefined)
  assert.equal(
    availabilityText(currentStock(first, now)),
    "Unknown · no stock observation",
  )
  result = ok(revision5)
  const zero = await read(scope, granted)
  assert.equal(availabilityText(currentStock(zero, now)), "0 each available")
  assert.equal(zero?.version, 5)
  assert.equal(zero?.observedAt, revision5.updatedAt)
  for (const obsolete of [
    revision4,
    { ...revision5, version: 6, updatedAt: "2026-12-04T17:59:59.999Z" },
    { ...revision5, onHand: 1, available: 1 },
    { ...revision5, updatedAt: "2026-12-04T18:00:00.001Z" },
  ]) {
    result = ok(obsolete)
    assert.equal(await read(scope, granted), undefined)
  }
  result = ok(revision5)
  assert.deepEqual(await read(scope, granted), zero)
})

test("stock withholds impossible, incomplete, future and disconnected observations", async () => {
  const invalid = { ...revision4, available: 99 }
  assert.equal(
    stockObservation.safeParse({
      ...invalid,
      source: "stocksync",
      siteId: invalid.locationId,
      observedAt: invalid.updatedAt,
    }).success,
    false,
  )
  for (const response of [
    ok(invalid),
    ok({ ...revision4, onHand: -1 }),
    ok({ ...revision4, reserved: 8, available: 0 }),
    ok({ ...revision4, onHand: 2 ** 53, reserved: 0, available: 2 ** 53 }),
    ok({ ...revision4, onHand: 7.5 }),
    ok({ ...revision4, updatedAt: "2026-12-04T17:58:59.999Z" }),
    ok({ ...revision4, updatedAt: "2026-12-03T18:00:00Z" }),
    ok({ ...revision4, updatedAt: "2026-12-04T18:00:00.001Z" }),
    ok({ ...revision4, available: undefined }),
    ok({ ...revision4, unit: "unknown" }),
    ok({ ...revision4, sku: "42" }),
    ok({ ...revision4, locationId: "store-b" }),
    ok({ ...revision4, skuId: "wrong-item" }),
    ok(revision4, revision5),
    ok(),
    { status: "denied" } as const,
    { status: "unavailable" } as const,
  ]) {
    const read = reader(async () => response)
    assert.equal(
      await read(scope, granted),
      undefined,
      JSON.stringify(response),
    )
  }
})

test("newer reads supersede pending stock and authorization is checked again", async () => {
  const delayed = Promise.withResolvers<StockReadResult>()
  let result = delayed.promise
  let calls = 0
  const read = reader(() => {
    calls++
    return result
  })
  const old = read(scope, granted)
  result = Promise.resolve(ok(revision5))
  assert.equal((await read(scope, granted))?.available, 0)
  delayed.resolve(ok(revision4))
  assert.equal(await old, undefined)
  const late = Promise.withResolvers<StockReadResult>()
  result = late.promise
  const challenged = read(scope, granted)
  result = Promise.resolve({ status: "denied" })
  assert.equal(await read(scope, granted), undefined)
  late.resolve(ok(revision5))
  assert.equal(await challenged, undefined)
  result = Promise.resolve(ok(revision4))
  assert.equal(await read(scope, granted), undefined)
  result = Promise.resolve(ok(revision5))
  assert.equal(await read(scope, async () => false), undefined)
  result = Promise.resolve(ok())
  assert.equal(
    await read({ ...scope, actorId: "new-employee" }, granted),
    undefined,
  )
  const before = calls
  for (const wrong of [
    { ...scope, locationId: "site-B" },
    { ...scope, businessId: "other-business" },
    { ...scope, unit: "case" },
  ]) {
    assert.equal(await read(wrong, granted), undefined)
  }
  assert.equal(calls, before)
})
