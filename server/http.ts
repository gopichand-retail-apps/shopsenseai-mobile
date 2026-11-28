import { randomUUID } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  creation,
  productChange,
  searchRequest,
  signIn,
} from "../shared/contracts.ts"
import { detail, mutateCatalog, search } from "./catalog.ts"
import { ApiFailure } from "./errors.ts"
import { authenticate, currentIdentity, login, logout } from "./identity.ts"

const host = "127.0.0.1"
const catalogPath =
  /^\/v1\/locations\/([a-f0-9-]{36})\/(search|products)(?:\/([a-f0-9-]{36}))?$/
const maxBody = 4_096

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  })
  response.end(JSON.stringify(value))
}

async function read<T>(request: IncomingMessage, schema: z.ZodType<T>) {
  if (
    request.headers["content-type"]?.split(";")[0] !== "application/json" ||
    request.headers["content-encoding"]
  )
    throw new ApiFailure(415, "invalid")
  const data: Buffer[] = []
  let length = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length
    if (length > maxBody) throw new ApiFailure(413, "invalid")
    data.push(chunk)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(data, length),
      ),
    )
  } catch {
    throw new ApiFailure(400, "invalid")
  }
  const result = schema.safeParse(parsed)
  if (!result.success) throw new ApiFailure(400, "invalid")
  return result.data
}

function limiter(limit: number) {
  let startedAt = 0
  let count = 0
  return () => {
    const now = Date.now()
    if (now - startedAt >= 60_000) {
      startedAt = now
      count = 0
    }
    if (count >= limit) throw new ApiFailure(429, "rate")
    count += 1
  }
}

async function catalogRoute(
  db: DatabaseSync,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const match = catalogPath.exec(request.url ?? "")
  if (!match?.[1] || !z.uuid().safeParse(match[1]).success)
    throw new ApiFailure(404, "missing")
  const locationId = match[1]
  const scope = () => ({
    staffId: authenticate(db, request.headers.authorization).staffId,
    locationId,
  })

  if (request.method === "POST" && match[2] === "search" && !match[3]) {
    const input = await read(request, searchRequest)
    return json(response, 200, search(db, scope(), input))
  }
  if (request.method === "POST" && match[2] === "products" && !match[3]) {
    const command = await read(request, creation)
    const receipt = mutateCatalog(db, scope(), command)
    return json(response, receipt.replayed ? 200 : 201, receipt.value)
  }
  if (request.method === "PATCH" && match[2] === "products" && match[3]) {
    const command = await read(request, productChange)
    if (match[3] !== command.productId) throw new ApiFailure(400, "invalid")
    return json(response, 200, mutateCatalog(db, scope(), command).value)
  }
  if (
    request.method === "GET" &&
    match[2] === "products" &&
    match[3] &&
    z.uuid().safeParse(match[3]).success
  ) {
    return json(response, 200, detail(db, scope(), match[3]))
  }
  throw new ApiFailure(404, "missing")
}

export function createApi(
  db: DatabaseSync,
  limits = { requests: 240, logins: 20 },
) {
  const admission = limiter(limits.requests)
  const loginAdmission = limiter(limits.logins)
  let active = 0
  return createServer(
    {
      requestTimeout: 8_000,
      headersTimeout: 4_000,
      maxHeaderSize: 8_192,
      keepAliveTimeout: 2_000,
      connectionsCheckingInterval: 1_000,
    },
    async (request, response) => {
      const requestId = randomUUID()
      response.setHeader("X-Request-Id", requestId)
      active += 1
      try {
        const port = request.socket.localPort
        if (
          request.headers.host !== `${host}:${port}` ||
          request.headers.origin ||
          request.headers["sec-fetch-site"]
        )
          throw new ApiFailure(403, "denied")
        if (request.method === "GET" && request.url === "/health") {
          db.prepare("SELECT 1 FROM locations LIMIT 1").get()
          return json(response, 200, { status: "ready" })
        }
        if (active > 12) throw new ApiFailure(429, "rate")
        admission()
        const route = `${request.method} ${request.url}`
        if (route === "POST /v1/sessions") {
          loginAdmission()
          return json(
            response,
            201,
            await login(db, await read(request, signIn)),
          )
        }
        const auth = authenticate(db, request.headers.authorization)
        if (route === "GET /v1/me")
          return json(response, 200, currentIdentity(db, auth.staffId))
        if (route === "DELETE /v1/sessions/current") {
          logout(db, auth.tokenHash)
          return json(response, 200, { revoked: true })
        }
        return await catalogRoute(db, request, response)
      } catch (err) {
        if (response.destroyed) return
        const failure =
          err instanceof ApiFailure ? err : new ApiFailure(503, "failed")
        if (!(err instanceof ApiFailure))
          console.error(
            JSON.stringify({
              requestId,
              outcome: "storage_or_runtime_failure",
            }),
          )
        if (!request.complete) response.setHeader("Connection", "close")
        if (failure.status === 429) response.setHeader("Retry-After", "60")
        return json(response, failure.status, { requestId, code: failure.code })
      } finally {
        active -= 1
      }
    },
  )
}
