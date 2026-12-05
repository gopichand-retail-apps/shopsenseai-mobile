import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Pool } from "pg"
import { mutateCatalog } from "../../server/catalog.ts"
import { provision } from "../../server/identity.ts"
import { exportCatalog, legacyCatalog } from "./legacy-catalog.ts"

export const associateCredentials = {
  username: "migration-associate",
  password: "synthetic-associate-only",
}

export async function importLegacyCatalog(pool: Pool, path: string) {
  const input = join(path, "legacy.sqlite")
  const fixture = await legacyCatalog(input)
  const db = new DatabaseSync(input)
  let archivedId: string
  let emptyLocation: string
  try {
    await provision(db, { ...associateCredentials, role: "associate" }, fixture)
    const { value: accented } = mutateCatalog(db, fixture, {
      operationId: randomUUID(),
      item: {
        ...fixture.command.item,
        sku: "CAFE-B",
        name: "Café Filters",
        priceMinor: 1599,
      },
    })
    const withdrawn = mutateCatalog(db, fixture, {
      operationId: randomUUID(),
      item: {
        ...fixture.command.item,
        sku: "OLD-FILTERS",
        name: "Withdrawn Filters",
        priceMinor: 399,
      },
    })
    archivedId = withdrawn.value.product.id
    mutateCatalog(db, fixture, {
      operationId: randomUUID(),
      productId: archivedId,
      expectedVersion: 1,
      archive: true,
    })
    // Confirm the source stores both spellings, while V2 search still misses the decomposed key.
    const matching = db
      .prepare("SELECT id FROM products WHERE name_search = ?")
      .all("café filters")
    if (matching.length !== 1 || matching[0]?.id !== accented.product.id)
      throw new Error("Expected a synthetic V2 search mismatch")
    emptyLocation = randomUUID()
    const org = db
      .prepare("SELECT org_id FROM staff WHERE id = ?")
      .get(fixture.staffId)?.org_id
    if (typeof org !== "string")
      throw new Error("Missing synthetic organization")
    db.prepare("INSERT INTO locations(id, org_id, name) VALUES (?, ?, ?)").run(
      emptyLocation,
      org,
      "Empty store",
    )
    db.prepare("INSERT INTO memberships VALUES (?, ?, ?, 'steward')").run(
      org,
      fixture.staffId,
      emptyLocation,
    )
  } finally {
    db.close()
  }
  const sql = exportCatalog(input, join(path, "private.sql"))
  for (const file of [
    "001-catalog.sql",
    "002-catalog-mutation.sql",
    "003-privileged-command.sql",
    "004-workforce-identity.sql",
  ]) {
    await pool.query(
      readFileSync(
        new URL(`../../migrations/postgres/${file}`, import.meta.url),
        "utf8",
      ),
    )
  }
  await pool.query(sql)
  return { ...fixture, archivedId, emptyLocation }
}

export async function grantRuntime(
  pool: Pool,
  name: string,
  password: string,
  federated = false,
) {
  // Only the test runner generates these unquoted, alphanumeric throwaway values.
  if (!/^v7_[a-f0-9]+(?:_fed)?$/.test(name) || !/^[a-f0-9]+$/.test(password))
    throw new Error("Invalid temporary role settings")
  await pool.query(`CREATE ROLE ${name} LOGIN PASSWORD '${password}'`)
  const grants = readFileSync(
    new URL(
      federated
        ? "../../migrations/postgres/grant-federated-runtime.psql"
        : "../../migrations/postgres/grant-runtime.psql",
      import.meta.url,
    ),
    "utf8",
  )
  await pool.query(
    grants.replace(/^\\set[^\n]*\n/m, "").replaceAll(':"runtime_role"', name),
  )
}
