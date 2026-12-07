import { randomUUID } from "node:crypto"
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import {
  createServer as createSecureServer,
  type ServerOptions,
} from "node:https"
import type { DatabaseSync } from "node:sqlite"
import { z } from "zod"
import {
  creation,
  productChange,
  searchRequest,
  signIn,
} from "../shared/contracts.ts"
import { detail, mutateCatalog, search } from "./catalog.ts"
import { ApiFailure, CatalogRejection } from "./errors.ts"
import { authenticate, currentIdentity, login, logout } from "./identity.ts"

import type { CatalogStore } from "./store.ts"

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
  store: CatalogStore,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const match = catalogPath.exec(request.url ?? "")
  if (!match?.[1] || !z.uuid().safeParse(match[1]).success)
    throw new ApiFailure(404, "missing")
  const locationId = match[1]
  const auth = request.headers.authorization

  if (request.method === "POST" && match[2] === "search" && !match[3]) {
    const input = await read(request, searchRequest)
    return json(response, 200, await store.search(auth, locationId, input))
  }
  if (request.method === "POST" && match[2] === "products" && !match[3]) {
    const command = await read(request, creation)
    const receipt = await store.mutate(auth, locationId, command)
    return json(response, receipt.replayed ? 200 : 201, receipt.value)
  }
  if (request.method === "PATCH" && match[2] === "products" && match[3]) {
    const command = await read(request, productChange)
    if (match[3] !== command.productId) throw new ApiFailure(400, "invalid")
    return json(
      response,
      200,
      (await store.mutate(auth, locationId, command)).value,
    )
  }
  if (
    request.method === "GET" &&
    match[2] === "products" &&
    match[3] &&
    z.uuid().safeParse(match[3]).success
  ) {
    return json(response, 200, await store.detail(auth, locationId, match[3]))
  }
  throw new ApiFailure(404, "missing")
}

export function createApi(
  db: DatabaseSync,
  limits?: { requests: number; logins: number },
) {
  const scope = (header: string | undefined, locationId: string) => ({
    staffId: authenticate(db, header).staffId,
    locationId,
  })
  return createHttpApi(
    {
      health: () => {
        db.prepare("SELECT 1 FROM locations LIMIT 1").get()
      },
      login: (credentials) => login(db, credentials),
      identity: (header) =>
        currentIdentity(db, authenticate(db, header).staffId),
      logout: (header) => logout(db, authenticate(db, header).tokenHash),
      search: (header, locationId, input) =>
        search(db, scope(header, locationId), input),
      detail: (header, locationId, id) =>
        detail(db, scope(header, locationId), id),
      mutate: (header, locationId, command) =>
        mutateCatalog(db, scope(header, locationId), command),
    },
    limits,
  )
}

export function createHttpApi(
  store: CatalogStore,
  limits = { requests: 240, logins: 20 },
  network?: { authority: string; tls: ServerOptions },
) {
  const admission = limiter(limits.requests)
  const loginAdmission = limiter(limits.logins)
  let active = 0
  const options = {
    requestTimeout: 8_000,
    headersTimeout: 4_000,
    maxHeaderSize: 8_192,
    keepAliveTimeout: 2_000,
    connectionsCheckingInterval: 1_000,
  }
  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const requestId = randomUUID()
    const start = performance.now()
    response.setHeader("X-Request-Id", requestId)
    active += 1
    try {
      const port = request.socket.localPort
      if (
        request.headers.host !== (network?.authority ?? `${host}:${port}`) ||
        request.headers.origin ||
        request.headers["sec-fetch-site"]
      )
        throw new ApiFailure(403, "denied")
      if (request.method === "GET" && request.url === "/health") {
        if (active > 12) throw new ApiFailure(429, "rate")
        await store.health()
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
          await store.login(await read(request, signIn)),
        )
      }
      const auth = request.headers.authorization
      if (route === "GET /v1/me")
        return json(response, 200, await store.identity(auth))
      if (route === "DELETE /v1/sessions/current") {
        await store.logout(auth)
        return json(response, 200, { revoked: true })
      }
      return await catalogRoute(store, request, response)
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
      return json(response, failure.status, {
        requestId,
        code: failure.code,
        ...(failure instanceof CatalogRejection ? { saveRejected: true } : {}),
      })
    } finally {
      active -= 1
      if (network)
        console.log(
          JSON.stringify({
            requestId,
            status:
              response.destroyed && !response.writableEnded
                ? 499
                : response.statusCode,
            durationMs: Math.round(performance.now() - start),
          }),
        )
    }
  }
  return network
    ? createSecureServer({ ...options, ...network.tls }, handle)
    : createServer(options, handle)
}
