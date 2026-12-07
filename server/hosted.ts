import { readFileSync } from "node:fs"
import pg from "pg"
import { issuerUrl } from "../shared/federation.ts"
import { apiOrigin } from "../shared/profiles.mjs"
import { verifyFederation } from "./federated-identity.ts"
import { createHttpApi } from "./http.ts"
import { postgresStore } from "./postgres-catalog.ts"
import { configuredStockSync } from "./stock-sync-config.ts"

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

function start() {
  const profile = required("SHOPSENSE_API_PROFILE")
  if (profile !== "staging" && profile !== "release" && profile !== "rehearsal")
    throw new Error("Select a hosted ShopSense API profile")
  const rehearsal = profile === "rehearsal"
  const readStock = configuredStockSync(profile)
  const issuer = rehearsal
    ? undefined
    : issuerUrl(required("SHOPSENSE_AUTH_ISSUER"))
  if (!rehearsal && !issuer) throw new Error("Invalid workforce issuer")
  const origin = apiOrigin(profile, required("SHOPSENSE_PUBLIC_ORIGIN"))
  if (!origin) throw new Error("Invalid ShopSense public origin")
  const database = new URL(required("SHOPSENSE_DATABASE_URL"))
  if (
    database.protocol !== "postgresql:" ||
    !database.username ||
    !database.password ||
    !database.hostname ||
    database.search ||
    database.hash ||
    database.pathname === "/" ||
    (rehearsal && database.hostname !== "127.0.0.1")
  )
    throw new Error("Invalid ShopSense PostgreSQL connection settings")

  const bind = process.env.SHOPSENSE_API_BIND ?? "127.0.0.1"
  const port = Number(
    process.env.SHOPSENSE_API_PORT ?? (rehearsal ? "58443" : "8443"),
  )
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !["127.0.0.1", "0.0.0.0"].includes(bind) ||
    (rehearsal && bind !== "127.0.0.1")
  )
    throw new Error("Invalid ShopSense bind address or port")

  const caFile = process.env.SHOPSENSE_DATABASE_CA_FILE
  const tls = {
    key: readFileSync(required("SHOPSENSE_TLS_KEY_FILE")),
    cert: readFileSync(required("SHOPSENSE_TLS_CERT_FILE")),
    minVersion: "TLSv1.2" as const,
  }
  const pool = new pg.Pool({
    connectionString: database.href,
    ssl: rehearsal
      ? false
      : {
          rejectUnauthorized: true,
          ...(caFile ? { ca: readFileSync(caFile) } : {}),
        },
    max: 6,
    connectionTimeoutMillis: 3000,
    statement_timeout: 3500,
    lock_timeout: 2400,
    idle_in_transaction_session_timeout: 5000,
  })
  pool.on("error", () =>
    console.error(JSON.stringify({ outcome: "idle_database_error" })),
  )
  const server = createHttpApi(
    postgresStore(pool, {
      verify: issuer ? verifyFederation(issuer) : undefined,
      readStock,
    }),
    undefined,
    {
      authority: new URL(origin).host,
      tls,
    },
  )
  server.once("error", () => {
    console.error(JSON.stringify({ outcome: "listen_failed" }))
    void pool.end()
    process.exitCode = 1
  })
  server.listen(port, bind, () =>
    console.log(JSON.stringify({ outcome: "listening", profile, port })),
  )
  function stop() {
    server.close(() => {
      void pool.end()
    })
  }
  process.once("SIGINT", stop)
  process.once("SIGTERM", stop)
}

try {
  start()
} catch {
  // TLS, driver and filesystem errors can contain credentials or private paths.
  console.error(JSON.stringify({ outcome: "invalid_hosted_configuration" }))
  process.exitCode = 1
}
