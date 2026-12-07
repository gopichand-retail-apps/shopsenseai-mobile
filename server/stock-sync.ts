import { createHash } from "node:crypto"
import { z } from "zod"
import { type CatalogStock, stockObservation } from "../shared/contracts.ts"

export type StockScope = {
  actorId: string
  businessId: string
  locationId: string
  productId: string
  sku: string
  unit: string
}
export type StockReader = (
  scope: StockScope,
  stillAuthorized: () => Promise<boolean>,
) => Promise<CatalogStock | undefined>

export type StockMapping = Omit<StockScope, "actorId"> & {
  sourceLocationId: string
  sourceSkuId: string
}
export type StockReadResult =
  | { status: "ok"; rows: unknown }
  | { status: "denied" | "unavailable" }

export const maxStockRows = 128
export const stockMaxAge = z.number().int().min(1_000).max(300_000)
const inventory = z
  .array(
    z.looseObject({
      sku: z.string(),
      skuId: z.string(),
      locationId: z.string(),
    }),
  )
  .max(maxStockRows)

export function stockSyncReader(options: {
  mapping(scope: StockScope): StockMapping | undefined
  readInventory(
    actorId: string,
    mapping: StockMapping,
  ): Promise<StockReadResult>
  maxAgeMs: number
  now?: () => number
}): StockReader {
  const maxAgeMs = stockMaxAge.parse(options.maxAgeMs)
  const now = options.now ?? Date.now
  // A watermark only rejects regressions. Values are returned exclusively from
  // this request's authorized producer response, never from the watermark.
  const accepted = new Map<
    string,
    { version: number; timestamp: number; balance: string }
  >()
  const pending = new Map<string, symbol>()
  const maxWatermarks = 4096

  return async (scope, stillAuthorized) => {
    const map = options.mapping(scope)
    if (
      !map ||
      map.businessId !== scope.businessId ||
      map.locationId !== scope.locationId ||
      map.productId !== scope.productId ||
      map.sku !== scope.sku ||
      map.unit !== scope.unit
    )
      return undefined
    const key = JSON.stringify([
      scope.actorId,
      scope.businessId,
      scope.locationId,
      scope.productId,
      map.sourceLocationId,
      map.sourceSkuId,
      map.sku,
      map.unit,
    ])
    const request = Symbol()
    pending.set(key, request)
    try {
      let response: StockReadResult
      try {
        response = await options.readInventory(scope.actorId, map)
      } catch {
        response = { status: "unavailable" }
      }
      // Recheck even on producer failure. A grant can change during the read.
      if (!(await stillAuthorized()) || pending.get(key) !== request)
        return undefined
      if (response.status !== "ok") return undefined
      const list = inventory.safeParse(response.rows)
      if (!list.success) return undefined
      const [row, duplicate] = list.data.filter(
        (row) =>
          row.locationId === map.sourceLocationId &&
          row.skuId === map.sourceSkuId,
      )
      if (!row || duplicate || row.sku !== map.sku || row.unit !== map.unit)
        return undefined
      const result = stockObservation.safeParse({
        ...row,
        source: "stocksync",
        siteId: row.locationId,
        observedAt: row.updatedAt,
      })
      if (!result.success) return undefined
      const observation = result.data
      const timestamp = Date.parse(observation.observedAt)
      const age = now() - timestamp
      if (!Number.isFinite(age) || age < 0 || age > maxAgeMs) return undefined

      const { version, onHand, reserved } = observation
      const balance = createHash("sha256")
        .update(`${onHand}:${reserved}`)
        .digest("hex")
      const previous = accepted.get(key)
      if (previous) {
        if (
          version < previous.version ||
          timestamp < previous.timestamp ||
          (version === previous.version &&
            (timestamp !== previous.timestamp || balance !== previous.balance))
        )
          return undefined
      } else if (accepted.size >= maxWatermarks) {
        // Fail closed instead of evicting an accepted revision.
        return undefined
      }
      accepted.set(key, { version, timestamp, balance })
      return {
        ...observation,
        validUntil: new Date(timestamp + maxAgeMs).toISOString(),
      }
    } finally {
      if (pending.get(key) === request) pending.delete(key)
    }
  }
}
