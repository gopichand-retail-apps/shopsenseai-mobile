import { z } from "zod"
import { type StockObservation, stockObservation } from "../shared/contracts.ts"

export type StockScope = {
  businessId: string
  locationId: string
  productId: string
  sku: string
}
export type StockReader = (
  scope: StockScope,
) => Promise<StockObservation | undefined>

type Mapping = StockScope & { sourceLocationId: string; sourceSkuId: string }
type ReadResult =
  | { status: "ok"; rows: unknown }
  | { status: "denied" | "unavailable" }

// StockSync's InventoryItem retains its native IDs and three separate quantities.
const inventory = z.array(
  stockObservation
    .omit({
      source: true,
      siteId: true,
      observedAt: true,
    })
    .extend({
      sku: z.string().min(1),
      locationId: z.string().min(1),
      updatedAt: z.iso.datetime({ offset: true }),
    }),
)

export function stockSyncReader(options: {
  mapping(scope: StockScope): Promise<Mapping | undefined>
  readInventory(scope: Mapping): Promise<ReadResult>
  lastAccepted(scope: Mapping): Promise<StockObservation | undefined>
  maxAgeMs: number
  now?: () => number
}): StockReader {
  return async (scope) => {
    try {
      const map = await options.mapping(scope)
      if (
        !map ||
        map.businessId !== scope.businessId ||
        map.locationId !== scope.locationId ||
        map.productId !== scope.productId ||
        map.sku !== scope.sku
      )
        return undefined
      const response = await options.readInventory(map)
      if (response.status !== "ok") return undefined
      const list = inventory.safeParse(response.rows)
      if (!list.success) return undefined
      const rows = list.data.filter(
        (row) =>
          row.locationId === map.sourceLocationId &&
          row.skuId === map.sourceSkuId &&
          row.sku === map.sku,
      )
      const [row, duplicate] = rows
      if (!row || duplicate) return undefined
      const observation = stockObservation.parse({
        ...row,
        source: "stocksync",
        siteId: row.locationId,
        observedAt: row.updatedAt,
      })
      // The projection owner supplies its durable high-water mark.
      const previous = await options.lastAccepted(map)
      if (
        previous &&
        (previous.siteId !== map.sourceLocationId ||
          previous.skuId !== map.sourceSkuId)
      )
        return undefined
      const latest =
        previous &&
        (observation.version <= previous.version ||
          Date.parse(observation.observedAt) < Date.parse(previous.observedAt))
          ? previous
          : observation
      const age = (options.now ?? Date.now)() - Date.parse(latest.observedAt)
      return age >= 0 && age <= options.maxAgeMs ? latest : undefined
    } catch {
      return undefined
    }
  }
}
