import { realpathSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { nameSearchV1 } from "../server/name-search.ts"

// Run against an isolated SQLite backup. The generated SQL contains staff password hashes.
const input = process.argv[2]
const output = process.argv[3]
if (!input || !output)
  throw new Error(
    "Provide an isolated SQLite backup and a new file in protected storage",
  )
const filename = realpathSync(resolve(input))
const db = new DatabaseSync(filename, { readOnly: true })
const tables = [
  "organizations",
  "locations",
  "staff",
  "memberships",
  "products",
  "receipts",
]

try {
  db.exec("BEGIN")
  const version = db.prepare("PRAGMA user_version").get()?.user_version
  if (version !== 2 && version !== 3)
    throw new Error(
      "Open a copy with the current SQLite API to migrate it before export",
    )
  if (
    db.prepare("PRAGMA integrity_check").get()?.integrity_check !== "ok" ||
    db.prepare("PRAGMA foreign_key_check").get()
  )
    throw new Error("Catalog integrity check failed")
  const snapshot = Object.fromEntries(
    tables.map((table) => [
      table,
      db
        .prepare(`SELECT * FROM ${table} ORDER BY 1`)
        .all()
        .map((row) => {
          if (table !== "products") return row
          if (typeof row.name !== "string")
            throw new Error("Invalid product name")
          return { ...row, name_search: nameSearchV1(row.name) }
        }),
    ]),
  )
  db.exec("COMMIT")

  const payload = Buffer.from(JSON.stringify(snapshot), "utf8").toString("hex")
  const load = tables
    .map(
      (table) =>
        `  INSERT INTO ${table}
    SELECT * FROM jsonb_populate_recordset(NULL::${table}, snapshot -> '${table}');`,
    )
    .join("\n")
  const checks = tables
    .map(
      (table) =>
        `  IF (SELECT COUNT(*) FROM ${table}) <> jsonb_array_length(snapshot -> '${table}') THEN
    RAISE EXCEPTION 'Count mismatch for ${table}';
  END IF;`,
    )
    .join("\n")
  writeFileSync(
    output,
    `BEGIN;
SET LOCAL search_path = shopsense_catalog, pg_catalog;
LOCK TABLE organizations, locations, staff, memberships, sessions, products, receipts IN ACCESS EXCLUSIVE MODE;
DO $migration$
DECLARE snapshot jsonb := convert_from(decode('${payload}', 'hex'), 'UTF8')::jsonb;
BEGIN
  IF ${[...tables, "sessions"].map((table) => `EXISTS (SELECT 1 FROM ${table})`).join(" OR\n     ")} THEN
    RAISE EXCEPTION 'The catalog migration requires an empty target';
  END IF;
${load}
${checks}
  IF (SELECT COALESCE(SUM(price_minor), 0) FROM products) <>
     (SELECT COALESCE(SUM((item ->> 'price_minor')::integer), 0) FROM jsonb_array_elements(snapshot -> 'products') AS item) THEN
    RAISE EXCEPTION 'Price totals do not reconcile';
  END IF;
END;
$migration$;
COMMIT;
`,
    { flag: "wx", mode: 0o600 },
  )
} finally {
  db.close()
}
