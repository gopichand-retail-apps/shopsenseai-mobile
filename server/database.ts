import { mkdirSync, readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { nameSearchV1 } from "./name-search.ts"

const configuredFile = process.env.SHOPSENSE_SQLITE_FILE
export const localFile = configuredFile
  ? resolve(configuredFile)
  : resolve(import.meta.dirname, "../.local/shopsense-mobile.sqlite")
const migrations = [
  "001-catalog.sql",
  "002-product-versions.sql",
  "003-canonical-name-search.sql",
].map((file) =>
  readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"),
)

export function transaction<T>(
  db: DatabaseSync,
  action: () => T,
  write = true,
): T {
  db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN")
  try {
    const result = action()
    db.exec("COMMIT")
    return result
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

export function openDatabase(path: string) {
  mkdirSync(dirname(path), { recursive: true })
  const db = new DatabaseSync(path, { timeout: 500 })
  try {
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;")
    db.function("catalog_name_search_v1", { deterministic: true }, (name) =>
      nameSearchV1(String(name)),
    )
    transaction(db, () => {
      const version = db.prepare("PRAGMA user_version").get()?.user_version
      if (
        typeof version !== "number" ||
        version < 0 ||
        version > migrations.length
      )
        throw new Error("Unsupported catalog schema")
      for (const [index, migration] of migrations.entries()) {
        if (index >= version)
          db.exec(`${migration}\nPRAGMA user_version=${index + 1};`)
      }
    })
    return db
  } catch (err) {
    db.close()
    throw err
  }
}
