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
import type { FederatedActor, VerifyFederation } from "./federated-identity.ts"
import { nameSearchV1 } from "./name-search.ts"
import {
  inTransaction,
  postgresIdentity,
  sessionStaff,
  staffIdentity,
  workforceStaff,
} from "./postgres-identity.ts"
import { tokenHashFromHeader } from "./session-crypto.ts"
import type { StockReader } from "./stock-sync.ts"
import type { CatalogStore } from "./store.ts"

export function postgresStore(
  pool: Pool,
  options: {
    verify?: VerifyFederation
    readStock?: StockReader
  } = {},
): CatalogStore {
  const { verify, readStock } = options
  const legacy = postgresIdentity(pool)
  async function authorized<T>(
    header: string | undefined,
    action: (client: PoolClient, staff: string) => Promise<T>,
  ) {
    const actor = await verify?.(header)
    return inTransaction(pool, "read", async (client) =>
      action(
        client,
        actor
          ? await workforceStaff(client, actor)
          : await sessionStaff(client, header),
      ),
    )
  }
  return {
    login: async (credentials) => {
      if (verify) throw new ApiFailure(403, "denied")
      return legacy.login(credentials)
    },
    identity: (header) => authorized(header, staffIdentity),
    logout: async (header) => {
      if (verify) throw new ApiFailure(403, "denied")
      return legacy.logout(header)
    },
    async health() {
      await pool.query("SELECT 1 FROM shopsense_catalog.locations LIMIT 1")
      if (verify)
        await pool.query(
          "SELECT issuer FROM shopsense_catalog.workforce_identities LIMIT 0",
        )
    },
    search: (header, location, input) =>
      authorized(header, async (client, staff) =>
        search(
          client,
          location,
          input,
          (await locationScope(client, staff, location)).revision,
        ),
      ),
    async detail(header, location, id) {
      const readProduct = async (client: PoolClient, staff: string) => {
        const { businessId } = await locationScope(client, staff, location)
        const {
          rows: [row],
        } = await client.query(
          "SELECT * FROM shopsense_catalog.products WHERE location_id = $1 AND id = $2",
          [location, id],
        )
        if (!row) throw new ApiFailure(404, "missing")
        return { item: project(row), businessId, staff }
      }
      const first = await authorized(header, readProduct)
      const { item, businessId, staff } = first
      if (!readStock || item.archivedAt) return item
      let current = first
      const stock = await readStock(
        {
          actorId: staff,
          businessId,
          locationId: location,
          productId: id,
          sku: item.sku,
          unit: item.unit,
        },
        async () => {
          current = await authorized(header, readProduct)
          return (
            current.staff === staff &&
            current.businessId === businessId &&
            current.item.version === item.version
          )
        },
      )
      return stock ? { ...current.item, stock } : current.item
    },
    mutate: async (header, location, command) =>
      mutate(
        pool,
        (await verify?.(header)) ?? tokenHashFromHeader(header),
        location,
        command,
      ),
  }
}

async function locationScope(
  client: PoolClient,
  staff: string,
  location: string,
) {
  const {
    rows: [grant],
  } = await client.query<{ revision: string; org_id: string }>(
    `
    SELECT l.revision, l.org_id FROM shopsense_catalog.memberships m JOIN shopsense_catalog.locations l
      ON l.org_id = m.org_id AND l.id = m.location_id
    WHERE m.staff_id = $1 AND m.location_id = $2
  `,
    [staff, location],
  )
  if (!grant) throw new ApiFailure(403, "denied")
  return { revision: Number(grant.revision), businessId: grant.org_id }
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
  actor: string | FederatedActor,
  location: string,
  command: CatalogCommand,
) {
  const legacy = typeof actor === "string"
  const change = "productId" in command ? command : undefined
  const item = "item" in command ? command.item : undefined
  let row: { receipt: unknown; replayed: boolean } | undefined
  try {
    const result = await pool.query<{ receipt: unknown; replayed: boolean }>(
      legacy
        ? "SELECT * FROM shopsense_catalog.apply_command($1, $2, $3, $4, $5, $6, $7, $8, $9)"
        : "SELECT * FROM shopsense_catalog.apply_workforce_command($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
      [
        ...(legacy ? [actor] : [actor.issuer, actor.subject, actor.expiresAt]),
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
