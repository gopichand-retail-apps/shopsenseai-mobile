import { readFileSync, statSync } from "node:fs"
import { z } from "zod"
import {
  type StockReadResult,
  stockMaxAge,
  stockSyncReader,
} from "./stock-sync.ts"

const sourceId = z.string().min(1).max(80)
const mapping = z.strictObject({
  businessId: z.uuid(),
  locationId: z.uuid(),
  productId: z.uuid(),
  sku: z.string().regex(/^[A-Z0-9][A-Z0-9._-]{0,31}$/),
  unit: z.string().min(1).max(24),
  sourceLocationId: sourceId,
  sourceSkuId: sourceId,
})
const grant = z.strictObject({
  actorId: z.uuid(),
  businessId: z.uuid(),
  locationId: z.uuid(),
  sourceLocationId: sourceId,
  sessionCookie: z.string().regex(/^[A-Za-z0-9._%+/=:-]{1,512}$/),
})
const fixtureSchema = z.strictObject({
  mappings: z.array(mapping).min(1).max(128),
  grants: z.array(grant).min(1).max(128),
})
const maxBodyBytes = 64 * 1024

async function readInventory(
  url: URL,
  cookie: string,
): Promise<StockReadResult> {
  const response = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json", Cookie: `stocksync.sid=${cookie}` },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(2_000),
  })
  const body = response.body
  if (
    !response.ok ||
    !body ||
    response.headers.get("content-type")?.split(";")[0] !==
      "application/json" ||
    Number(response.headers.get("content-length")) > maxBodyBytes
  ) {
    void body?.cancel().catch(() => undefined)
    return {
      status:
        response.status === 401 || response.status === 403
          ? "denied"
          : "unavailable",
    }
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBodyBytes) return { status: "unavailable" }
      chunks.push(value)
    }
    const json = new TextDecoder("utf-8", { fatal: true }).decode(
      Buffer.concat(chunks, size),
    )
    return { status: "ok", rows: JSON.parse(json) as unknown }
  } finally {
    void reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

// StockSync 1.0.0 uses local browser sessions. Enable the published transport
// only against synthetic loopback data until the producer qualifies workforce access.
export function configuredStockSync(
  profile: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
  now?: () => number,
) {
  const mode = env.SHOPSENSE_STOCKSYNC_MODE ?? "off"
  if (mode === "off") return undefined
  if (mode !== "rehearsal" || profile !== "rehearsal")
    throw new Error("StockSync is enabled only for an isolated rehearsal")

  const origin = new URL(env.SHOPSENSE_STOCKSYNC_ORIGIN ?? "")
  if (
    origin.protocol !== "http:" ||
    origin.hostname !== "127.0.0.1" ||
    !origin.port ||
    origin.origin !== env.SHOPSENSE_STOCKSYNC_ORIGIN
  )
    throw new Error("StockSync rehearsal requires an explicit loopback origin")

  const path = env.SHOPSENSE_STOCKSYNC_FIXTURE_FILE ?? ""
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > maxBodyBytes)
    throw new Error("Invalid StockSync rehearsal configuration")
  const fixture = fixtureSchema.parse(JSON.parse(readFileSync(path, "utf8")))
  return stockSyncReader({
    maxAgeMs: stockMaxAge.parse(Number(env.SHOPSENSE_STOCKSYNC_MAX_AGE_MS)),
    now,
    mapping(scope) {
      const [match, duplicate] = fixture.mappings.filter(
        (row) =>
          row.businessId === scope.businessId &&
          row.locationId === scope.locationId &&
          row.productId === scope.productId,
      )
      return duplicate ? undefined : match
    },
    async readInventory(actorId, map) {
      const [active, duplicate] = fixture.grants.filter(
        (row) =>
          row.actorId === actorId &&
          row.businessId === map.businessId &&
          row.locationId === map.locationId &&
          row.sourceLocationId === map.sourceLocationId,
      )
      if (!active || duplicate) return { status: "denied" }
      const target = new URL("/api/v1/inventory", origin)
      target.searchParams.set("locationId", map.sourceLocationId)
      target.searchParams.set("search", map.sku)
      return readInventory(target, active.sessionCookie)
    },
  })
}
