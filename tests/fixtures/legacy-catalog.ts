import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { mutateCatalog } from "../../server/catalog.ts"
import { provision } from "../../server/identity.ts"

export const stewardCredentials = {
  username: "migration-steward",
  password: "synthetic-steward-only",
}

export async function legacyCatalog(path: string) {
  const db = new DatabaseSync(path)
  try {
    for (const file of ["001-catalog.sql", "002-product-versions.sql"]) {
      db.exec(
        readFileSync(
          new URL(`../../migrations/${file}`, import.meta.url),
          "utf8",
        ),
      )
    }
    db.exec("PRAGMA user_version = 2")
    const steward = await provision(
      db,
      { ...stewardCredentials, role: "steward" },
      { organization: "Fixture business", location: "Fixture store" },
    )
    const command = {
      operationId: "8895fc3e-ff96-417b-a9bb-d49e8b244719",
      item: {
        sku: "CAFE-A",
        name: "Cafe\u0301 Filters",
        unit: "each",
        priceMinor: 1299,
        aisle: null,
      },
    }
    const { value: original } = mutateCatalog(db, steward, command)
    db.prepare("UPDATE products SET name_search = ? WHERE id = ?").run(
      command.item.name.toLowerCase(),
      original.product.id,
    )
    return { ...steward, command, original }
  } finally {
    db.close()
  }
}

export function exportCatalog(input: string, output: string) {
  execFileSync(process.execPath, [
    fileURLToPath(
      new URL("../../tools/export-catalog-migration.ts", import.meta.url),
    ),
    input,
    output,
  ])
  return readFileSync(output, "utf8")
}
