import { randomUUID } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import {
  type CatalogCommand,
  created,
  type SearchInput,
  saveRejection,
  searchResponse,
} from "../shared/contracts.ts"
import { commandFingerprint, pageSize, project } from "./catalog-contract.ts"
import { ApiFailure, CatalogRejection } from "./errors.ts"
import { nameSearchV1 } from "./name-search.ts"
import {
  inTransaction,
  postgresIdentity,
  sessionStaff,
} from "./postgres-identity.ts"
import { tokenHashFromHeader } from "./session-crypto.ts"
import type { CatalogStore } from "./store.ts"

export function postgresStore(pool: Pool): CatalogStore {
  return {
    ...postgresIdentity(pool),
    async health() {
      await pool.query("SELECT 1 FROM shopsense_catalog.locations LIMIT 1")
    },
    search: (header, location, input) =>
      inTransaction(pool, "read", async (client) =>
        search(
          client,
          location,
          input,
          await revision(client, header, location),
        ),
      ),
    detail: (header, location, id) =>
      inTransaction(pool, "read", async (client) => {
        await revision(client, header, location)
        const {
          rows: [row],
        } = await client.query(
          "SELECT * FROM shopsense_catalog.products WHERE location_id = $1 AND id = $2",
          [location, id],
        )
        if (!row) throw new ApiFailure(404, "missing")
        return project(row)
      }),
    mutate: (header, location, command) =>
      mutate(pool, header, location, command),
  }
}

async function revision(
  client: PoolClient,
  header: string | undefined,
  location: string,
) {
  const staff = await sessionStaff(client, header)
  const {
    rows: [grant],
  } = await client.query<{ revision: string }>(
    `
    SELECT l.revision FROM shopsense_catalog.memberships m JOIN shopsense_catalog.locations l
      ON l.org_id = m.org_id AND l.id = m.location_id
    WHERE m.staff_id = $1 AND m.location_id = $2
  `,
    [staff, location],
  )
  if (!grant) throw new ApiFailure(403, "denied")
  return Number(grant.revision)
}

async function search(
  client: PoolClient,
  location: string,
  input: SearchInput,
  catalogVersion: number,
) {
  const exact = input.kind === "exact"
  const key = exact ? input.query : nameSearchV1(input.query)
  const filter = exact ? "sku = $3" : "strpos(name_search, $3) > 0 OR $3 = ''"
  const active = "location_id = $1 AND archived_at IS NULL"
  const { rows } = await client.query(
    `
    SELECT * FROM shopsense_catalog.products WHERE ${active} AND price_minor <= $2 AND (${filter})
    ORDER BY name_search, sku COLLATE "C" LIMIT $4
  `,
    [location, input.maxPriceMinor ?? 99_999_999, key, pageSize + 1],
  )
  const hasActiveProducts =
    rows.length > 0 ||
    Boolean(
      (
        await client.query(
          `SELECT 1 FROM shopsense_catalog.products WHERE ${active} LIMIT 1`,
          [location],
        )
      ).rowCount,
    )
  const match = exact ? "sku" : key ? "name" : null
  return searchResponse.parse({
    mode: "standard",
    catalogVersion,
    hasActiveProducts,
    products: rows
      .slice(0, pageSize)
      .map((row) => ({ ...project(row), match })),
    truncated: rows.length > pageSize,
  })
}

async function mutate(
  pool: Pool,
  header: string | undefined,
  location: string,
  command: CatalogCommand,
) {
  const tokenHash = tokenHashFromHeader(header)
  const change = "productId" in command ? command : undefined
  const item = "item" in command ? command.item : undefined
  let row: { receipt: unknown; replayed: boolean } | undefined
  try {
    const result = await pool.query<{ receipt: unknown; replayed: boolean }>(
      `
      SELECT * FROM shopsense_catalog.apply_command($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `,
      [
        tokenHash,
        location,
        command.operationId,
        commandFingerprint(command),
        change ? null : randomUUID(),
        change?.productId ?? null,
        change?.expectedVersion ?? null,
        "archive" in command,
        item ? { ...item, nameSearch: nameSearchV1(item.name) } : null,
      ],
    )
    row = result.rows[0]
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "P0001") {
      if (error.message === "unauthenticated")
        throw new ApiFailure(401, "unauthenticated")
      if (error.message === "denied") throw new ApiFailure(403, "denied")
      const rejected = saveRejection.safeParse(error.message)
      if (rejected.success) throw new CatalogRejection(rejected.data)
    }
    throw error
  }
  if (!row) throw new ApiFailure(503, "failed")
  return { value: created.parse(row.receipt), replayed: row.replayed }
}
