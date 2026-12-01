import { createHash } from "node:crypto"
import { type CatalogCommand, product } from "../shared/contracts.ts"

export const pageSize = 30

export function commandFingerprint(command: CatalogCommand) {
  return createHash("sha256")
    .update(JSON.stringify("productId" in command ? command : command.item))
    .digest("hex")
}

export function project(row: Record<string, unknown>) {
  return product.parse({
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    aisle: row.aisle,
    priceMinor: row.price_minor,
    updatedAt: timestamp(row.updated_at),
    currency: "USD",
    source: "manual",
    sourceId: row.id,
    availability: "unknown",
    version:
      typeof row.version === "string" ? Number(row.version) : row.version,
    archivedAt: timestamp(row.archived_at),
  })
}

function timestamp(value: unknown) {
  return value instanceof Date ? value.toISOString() : value
}
