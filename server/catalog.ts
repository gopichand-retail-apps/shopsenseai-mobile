import { randomUUID } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import {
  type CatalogCommand,
  type Creation,
  created,
  type ProductChange,
  type SearchInput,
  searchResponse,
} from "../shared/contracts.ts"
import { commandFingerprint, pageSize, project } from "./catalog-contract.ts"
import { transaction } from "./database.ts"
import { ApiFailure, CatalogRejection } from "./errors.ts"
import { authorize } from "./identity.ts"
import { nameSearchV1 } from "./name-search.ts"

type Scope = { staffId: string; locationId: string }

export function search(db: DatabaseSync, scope: Scope, input: SearchInput) {
  return transaction(
    db,
    () => {
      const catalogVersion = authorize(db, scope.staffId, scope.locationId)
      const maxPrice = input.maxPriceMinor ?? 99_999_999
      const rows =
        input.kind === "exact"
          ? db
              .prepare(
                "SELECT *, 'sku' AS match FROM products WHERE location_id = ? AND archived_at IS NULL AND sku = ? AND price_minor <= ?",
              )
              .all(scope.locationId, input.query, maxPrice)
          : db
              .prepare(`
        SELECT *, CASE WHEN ? = '' THEN NULL ELSE 'name' END AS match
        FROM products WHERE location_id = ? AND archived_at IS NULL AND price_minor <= ? AND instr(name_search, ?) > 0
        ORDER BY name_search, sku LIMIT ?
      `)
              .all(
                input.query,
                scope.locationId,
                maxPrice,
                nameSearchV1(input.query),
                pageSize + 1,
              )
      return searchResponse.parse({
        mode: "standard",
        catalogVersion,
        hasActiveProducts:
          rows.length > 0 ||
          db
            .prepare(`
              SELECT 1 FROM products WHERE location_id = ? AND archived_at IS NULL LIMIT 1
            `)
            .get(scope.locationId) !== undefined,
        truncated: rows.length > pageSize,
        products: rows
          .slice(0, pageSize)
          .map((row) => ({ ...project(row), match: row.match })),
      })
    },
    false,
  )
}

export function detail(db: DatabaseSync, scope: Scope, productId: string) {
  return transaction(
    db,
    () => {
      authorize(db, scope.staffId, scope.locationId)
      const row = db
        .prepare("SELECT * FROM products WHERE location_id = ? AND id = ?")
        .get(scope.locationId, productId)
      if (!row) throw new ApiFailure(404, "missing")
      return project(row)
    },
    false,
  )
}

export function mutateCatalog(
  db: DatabaseSync,
  scope: Scope,
  command: CatalogCommand,
) {
  return transaction(db, () => {
    const revision = authorize(db, scope.staffId, scope.locationId, true)
    const key = [scope.locationId, scope.staffId, command.operationId] as const
    const fingerprint = commandFingerprint(command)
    const receipt = db
      .prepare(`
      SELECT fingerprint, result FROM receipts WHERE location_id = ? AND staff_id = ? AND operation_id = ?
    `)
      .get(...key)
    if (receipt) {
      if (receipt.fingerprint !== fingerprint)
        throw new CatalogRejection("changed")
      return {
        value: created.parse(JSON.parse(String(receipt.result))),
        replayed: true,
      }
    }

    const value = created.parse({
      product: project(
        "productId" in command
          ? changeProduct(db, scope, command)
          : insertProduct(db, scope, command),
      ),
      catalogVersion: revision + 1,
    })
    db.prepare("UPDATE locations SET revision = ? WHERE id = ?").run(
      value.catalogVersion,
      scope.locationId,
    )
    db.prepare(
      "INSERT INTO receipts (location_id, staff_id, operation_id, fingerprint, result) VALUES (?, ?, ?, ?, ?)",
    ).run(...key, fingerprint, JSON.stringify(value))
    return { value, replayed: false }
  })
}

function insertProduct(db: DatabaseSync, scope: Scope, { item }: Creation) {
  const { sku, name, unit, priceMinor, aisle } = item
  const row = db
    .prepare(`
    INSERT INTO products (id, location_id, sku, name, name_search, unit, price_minor, aisle, created_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(location_id, sku) DO NOTHING RETURNING *
  `)
    .get(
      randomUUID(),
      scope.locationId,
      sku,
      name,
      nameSearchV1(name),
      unit,
      priceMinor,
      aisle,
      scope.staffId,
      new Date().toISOString(),
    )
  if (!row) throw new CatalogRejection("duplicate")
  return row
}

function changeProduct(db: DatabaseSync, scope: Scope, command: ProductChange) {
  const target = [scope.locationId, command.productId] as const
  const original = db
    .prepare(
      "SELECT sku, version, archived_at FROM products WHERE location_id = ? AND id = ?",
    )
    .get(...target)
  if (!original) throw new CatalogRejection("missing")
  if (
    original.version !== command.expectedVersion ||
    original.archived_at !== null
  )
    throw new CatalogRejection("stale")

  const timestamp = new Date().toISOString()
  if ("archive" in command) {
    const archived = db
      .prepare(`
      UPDATE products SET archived_at = ?, version = version + 1
      WHERE location_id = ? AND id = ? RETURNING *
    `)
      .get(timestamp, ...target)
    if (!archived) throw new ApiFailure(503, "failed")
    return archived
  }

  const { sku, name, unit, priceMinor, aisle } = command.item
  if (
    sku !== original.sku &&
    db
      .prepare("SELECT 1 FROM products WHERE location_id = ? AND sku = ?")
      .get(scope.locationId, sku)
  )
    throw new CatalogRejection("duplicate")
  const row = db
    .prepare(`
    UPDATE products SET sku = ?, name = ?, name_search = ?, unit = ?,
      price_minor = ?, aisle = ?, updated_at = ?, version = version + 1
    WHERE location_id = ? AND id = ? RETURNING *
  `)
    .get(
      sku,
      name,
      nameSearchV1(name),
      unit,
      priceMinor,
      aisle,
      timestamp,
      ...target,
    )
  if (!row) throw new ApiFailure(503, "failed")
  return row
}
