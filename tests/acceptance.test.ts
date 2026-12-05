import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import type { Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join, resolve } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { openDatabase } from "../server/database.ts"
import { createApi } from "../server/http.ts"
import { currentIdentity, provision } from "../server/identity.ts"
import {
  apiError,
  created,
  identity,
  loginResponse,
  product,
  searchResponse,
  toMinorUnits,
} from "../shared/contracts.ts"
import { t, validateContent } from "../src/content.ts"
import { pendingCatalog } from "../src/platform/recovery.ts"
import { CatalogError, catalogClient } from "../src/transport.ts"
import { launchApiProcess } from "./process.ts"

const fixtureRoot = resolve(import.meta.dirname, "../.local/tests")
const codes = ["SYN-THERM-01", "SYN-MUG-02"] as const
const credentials = {
  owner: {
    username: "synthetic-steward",
    password: "synthetic-test-only-owner",
  },
  operator: {
    username: "synthetic-associate",
    password: "synthetic-test-only-associate",
  },
}
const item = {
  sku: codes[0],
  name: "Thermal Bottle",
  unit: "each",
  priceMinor: 1299,
  aisle: "A-04",
}
const other = {
  sku: codes[1],
  name: "Camping Mug",
  unit: "each",
  priceMinor: 845,
  aisle: null,
}

async function start(
  path: string,
  limits?: { requests: number; logins: number },
) {
  const db = openDatabase(path)
  const server = createApi(db, limits)
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    db,
    server,
    root,
    close: async () => {
      await close(server)
      db.close()
    },
  }
}

function close(server: Server) {
  return new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  )
}

async function call(
  root: string,
  path: string,
  status: number,
  body?: unknown,
  token?: string,
  method?: string,
) {
  const response = await fetch(root + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(4_000),
  })
  const value: unknown = await response.json()
  assert.equal(response.status, status, JSON.stringify(value))
  assert.equal(response.headers.get("cache-control"), "no-store")
  if (status >= 400) {
    const error = apiError.parse(value)
    assert.equal(error.requestId, response.headers.get("x-request-id"))
  }
  return value
}

async function setup(path: string) {
  const db = openDatabase(path)
  try {
    const first = await provision(
      db,
      { ...credentials.owner, role: "steward" },
      { organization: "Synthetic merchant", location: "North test location" },
    )
    const operator = await provision(
      db,
      { ...credentials.operator, role: "associate" },
      { locationId: first.locationId },
    )
    await assert.rejects(
      provision(
        db,
        { ...credentials.owner, role: "steward" },
        { organization: "Second bootstrap", location: "Refused" },
      ),
      { code: "duplicate" },
    )
    await assert.rejects(
      provision(
        db,
        { ...credentials.operator, role: "associate" },
        { locationId: randomUUID() },
      ),
      { code: "missing" },
    )
    const otherOrg = randomUUID()
    const otherSite = randomUUID()
    db.prepare("INSERT INTO organizations VALUES (?, ?)").run(
      otherOrg,
      "Other synthetic merchant",
    )
    db.prepare("INSERT INTO locations (id, org_id, name) VALUES (?, ?, ?)").run(
      otherSite,
      otherOrg,
      "Other location",
    )
    assert.throws(
      () =>
        db
          .prepare("INSERT INTO memberships VALUES (?, ?, ?, ?)")
          .run(otherOrg, operator.staffId, otherSite, "associate"),
      /FOREIGN KEY/,
    )
    return { site: first.locationId, operator, otherSite }
  } finally {
    db.close()
  }
}

test("empty catalog, two commits, scoped exact lookup, fresh sessions, and restored backup", async () => {
  mkdirSync(fixtureRoot, { recursive: true })
  const dir = mkdtempSync(join(fixtureRoot, "catalog-"))
  const path = join(dir, "catalog.sqlite")
  let app: Awaited<ReturnType<typeof start>> | undefined
  let second: Awaited<ReturnType<typeof launchApiProcess>> | undefined
  try {
    const { site, operator, otherSite } = await setup(path)
    const base = `/v1/locations/${site}`
    const search = `${base}/search`
    const products = `${base}/products`
    const readAll = { kind: "text", query: "" }
    const cmd = { operationId: randomUUID(), item }
    app = await start(path)
    const root = app.root
    assert.deepEqual(await call(root, "/health", 200), { status: "ready" })
    assert.equal(
      apiError.parse(await call(root, search, 401, readAll)).code,
      "unauthenticated",
    )
    await call(root, "/v1/sessions", 400, { username: "a", password: "short" })
    await call(root, "/v1/sessions", 401, {
      ...credentials.owner,
      username: "missing-steward",
    })
    await call(root, "/v1/sessions", 401, {
      ...credentials.owner,
      password: "wrong-but-long-enough",
    })
    const steward = loginResponse.parse(
      await call(root, "/v1/sessions", 201, credentials.owner),
    )
    const associate = loginResponse.parse(
      await call(root, "/v1/sessions", 201, credentials.operator),
    )
    const token = steward.token
    assert.deepEqual(
      identity.parse(await call(root, "/v1/me", 200, undefined, token))
        .locations,
      [{ id: site, name: "North test location", role: "steward" }],
    )
    assert.deepEqual(
      searchResponse.parse(await call(root, search, 200, readAll, token)),
      {
        mode: "standard",
        catalogVersion: 0,
        hasActiveProducts: false,
        products: [],
        truncated: false,
      },
    )
    assert.equal(
      apiError.parse(await call(root, products, 403, cmd, associate.token))
        .code,
      "denied",
    )
    await call(root, `/v1/locations/${otherSite}/search`, 403, readAll, token)
    await call(root, `/v1/locations/${otherSite}/products`, 403, cmd, token)
    await call(
      root,
      products,
      400,
      { ...cmd, item: { ...item, priceMinor: -1 } },
      token,
    )
    await call(
      root,
      products,
      400,
      { ...cmd, item: { ...item, stock: 44 } },
      token,
    )
    await call(
      root,
      search,
      400,
      { ...readAll, requestedMode: "assisted" },
      token,
    )
    await call(
      root,
      search,
      413,
      { kind: "text", query: "x".repeat(5_000) },
      token,
    )

    const first = created.parse(await call(root, products, 201, cmd, token))
    assert.equal(first.catalogVersion, 1)
    const otherCmd = { operationId: randomUUID(), item: other }
    second = await launchApiProcess(path)
    const duplicateRace = await Promise.all([
      fetch(root + products, post(otherCmd, token)),
      fetch(
        second.root + products,
        post({ ...otherCmd, operationId: randomUUID() }, token),
      ),
    ])
    assert.deepEqual(
      duplicateRace.map((response) => response.status).sort(),
      [201, 409],
    )
    const successful = duplicateRace.find((response) => response.status === 201)
    const secondProduct = created.parse(await successful?.json())
    assert.equal(secondProduct.catalogVersion, 2)
    assert.equal(secondProduct.product.availability, "unknown")
    await second.close()
    second = undefined

    const exact = { kind: "exact", query: codes[0].toLowerCase() }
    const original = searchResponse.parse(
      await call(root, search, 200, exact, associate.token),
    )
    assert.deepEqual(original.products, [{ ...first.product, match: "sku" }])
    assert.equal(original.hasActiveProducts, true)
    assert.deepEqual(
      searchResponse.parse(
        await call(root, search, 200, { ...exact, maxPriceMinor: 1200 }, token),
      ).products,
      [],
    )
    assert.deepEqual(
      searchResponse.parse(
        await call(root, search, 200, { kind: "text", query: "CAMP" }, token),
      ).products,
      [{ ...secondProduct.product, match: "name" }],
    )
    assert.deepEqual(
      searchResponse.parse(
        await call(
          root,
          search,
          200,
          { kind: "text", query: "' OR 1=1 --" },
          token,
        ),
      ).products,
      [],
    )
    await call(
      root,
      `/v1/locations/${otherSite}/products/${first.product.id}`,
      403,
      undefined,
      token,
    )
    await call(root, `${products}/${randomUUID()}`, 404, undefined, token)
    await call(
      root,
      products,
      409,
      { ...cmd, item: { ...item, priceMinor: 1298 } },
      token,
    )
    await call(
      root,
      products,
      409,
      { ...cmd, operationId: randomUUID() },
      token,
    )
    await call(root, `${base}/invalid`, 404, undefined, token)
    await call(root, products, 404, undefined, token, "DELETE")
    const broken = await fetch(root + search, {
      ...post(readAll, token),
      body: "{",
    })
    assert.equal(broken.status, 400)
    assert.equal(apiError.parse(await broken.json()).code, "invalid")
    await call(
      root,
      "/v1/sessions/current",
      200,
      undefined,
      associate.token,
      "DELETE",
    )
    await call(root, search, 401, readAll, associate.token)
    await app.close()
    app = undefined
    second = await launchApiProcess(path)
    const reopened = created.parse(
      await call(second.root, products, 200, cmd, token),
    )
    assert.deepEqual(reopened, first)
    await second.close()
    second = undefined
    app = await start(path)
    assert.deepEqual(
      created.parse(await call(app.root, products, 200, cmd, token)),
      first,
    )

    const next = loginResponse.parse(
      await call(app.root, "/v1/sessions", 201, credentials.operator),
    )
    assert.deepEqual(
      searchResponse.parse(
        await call(app.root, search, 200, exact, next.token),
      ),
      original,
    )
    assert.deepEqual(
      product.parse(
        await call(
          app.root,
          `${products}/${first.product.id}`,
          200,
          undefined,
          next.token,
        ),
      ),
      first.product,
    )
    const total = searchResponse.parse(
      await call(app.root, search, 200, readAll, next.token),
    )
    assert.equal(total.catalogVersion, 2)
    assert.equal(total.products.length, 2)
    assert.deepEqual(
      total.products.map((value) => value.id).sort(),
      [first.product.id, secondProduct.product.id].sort(),
    )

    app.db
      .prepare("DELETE FROM memberships WHERE staff_id = ?")
      .run(operator.staffId)
    await call(app.root, search, 403, exact, next.token)
    app.db
      .prepare("UPDATE staff SET active = 0 WHERE id = ?")
      .run(operator.staffId)
    await call(app.root, "/v1/me", 401, undefined, next.token)
    const reopenedDb = app.db
    assert.throws(() => currentIdentity(reopenedDb, operator.staffId), {
      code: "unauthenticated",
    })
    app.db.prepare("UPDATE sessions SET expires_at = 0").run()
    await call(app.root, search, 401, exact, token)

    const restored = join(dir, "restore.sqlite")
    await backup(app.db, restored)
    await app.close()
    app = await start(restored)
    const verified = loginResponse.parse(
      await call(app.root, "/v1/sessions", 201, credentials.owner),
    )
    assert.deepEqual(
      searchResponse.parse(
        await call(app.root, search, 200, readAll, verified.token),
      ),
      total,
    )
  } finally {
    await second?.close()
    await app?.close()
    rmSync(dir, { recursive: true })
  }
})

function post(data: unknown, token: string) {
  return {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(4_000),
  }
}

test("sealed save survives restart and sign-out before delivery and after commit", async () => {
  mkdirSync(fixtureRoot, { recursive: true })
  const dir = mkdtempSync(join(fixtureRoot, "recovery-"))
  const path = join(dir, "catalog.sqlite")
  const { site } = await setup(path)
  const app = await start(path)
  try {
    const secondCredentials = {
      ...credentials.owner,
      username: "second-steward",
    }
    await provision(
      app.db,
      { ...secondCredentials, role: "steward" },
      { locationId: site },
    )
    const normal = catalogClient(app.root, fetch)
    const second = await normal.login(secondCredentials)
    const store = new Map<string, string>()
    const vault = {
      read: async (key: string) => store.get(key) ?? null,
      write: async (key: string, value: string) => {
        store.set(key, value)
      },
      remove: async (key: string) => {
        store.delete(key)
      },
    }
    const namespace = "shopsense.test.development"
    for (const [index, commitBeforeDisconnect] of [false, true].entries()) {
      const actor = await normal.login(credentials.owner)
      const command = {
        operationId: randomUUID(),
        item: index === 0 ? item : other,
      }
      const journal = pendingCatalog(vault, namespace, true)(actor.id, site)
      if (index === 0) {
        store.set(
          `shopsense.local.pending.${actor.id}.${site}`,
          JSON.stringify(command),
        )
        assert.deepEqual(await journal.load(), command)
        assert.equal(
          store.has(`shopsense.local.pending.${actor.id}.${site}`),
          false,
        )
      }
      assert.deepEqual(await journal.reserve(command), command)
      assert.deepEqual(
        await journal.reserve({ ...command, operationId: randomUUID() }),
        command,
      )

      const interrupted = catalogClient(app.root, async (url, init) => {
        if (commitBeforeDisconnect) {
          const response = await fetch(url, init)
          assert.equal(response.status, 201)
          await response.json()
        }
        throw new Error("synthetic connection loss")
      })
      await assert.rejects(interrupted.create(site, actor.token, command), {
        code: "network",
      })
      await normal.logout(actor.token)
      await assert.rejects(normal.me(actor.token), { code: "unauthenticated" })
      const restarted = pendingCatalog(vault, namespace, true)
      assert.equal(await restarted(second.id, site).load(), null)
      assert.equal(await restarted(actor.id, randomUUID()).load(), null)
      assert.equal(
        await pendingCatalog(vault, "other-origin")(actor.id, site).load(),
        null,
      )
      const query = { kind: "exact", query: command.item.sku } as const
      const before = await normal.search(site, second.token, query)
      assert.equal(before.products.length, Number(commitBeforeDisconnect))
      const returning = await normal.login(credentials.owner)
      const recovered = restarted(returning.id, site)
      const pending = await recovered.load()
      assert.deepEqual(pending, command)
      assert.ok(pending && !("productId" in pending))
      const outcome = await normal.create(site, returning.token, pending)
      await recovered.finish(randomUUID())
      assert.deepEqual(await recovered.load(), pending)
      await recovered.finish(pending.operationId)
      assert.equal(await recovered.load(), null)
      const after = await normal.search(site, second.token, query)
      assert.equal(after.catalogVersion, index + 1)
      assert.deepEqual(after.products, [{ ...outcome.product, match: "sku" }])
      if (commitBeforeDisconnect) assert.deepEqual(before, after)
    }
    assert.deepEqual(
      {
        ...app.db
          .prepare(
            "SELECT COUNT(*) AS products, (SELECT COUNT(*) FROM receipts) AS receipts FROM products",
          )
          .get(),
      },
      { products: 2, receipts: 2 },
    )
  } finally {
    await app.close()
    rmSync(dir, { recursive: true })
  }
})

test("SQLite v1 upgrades in place and corrections and archives preserve versions and receipts", async () => {
  mkdirSync(fixtureRoot, { recursive: true })
  const dir = mkdtempSync(join(fixtureRoot, "upgrade-"))
  const path = join(dir, "catalog.sqlite")
  const v1 = new DatabaseSync(path)
  v1.exec(
    readFileSync(
      new URL("../migrations/001-catalog.sql", import.meta.url),
      "utf8",
    ),
  )
  v1.exec("PRAGMA user_version = 1")
  const { staffId, locationId: site } = await provision(
    v1,
    { ...credentials.owner, role: "steward" },
    { organization: "Synthetic merchant", location: "Store version test" },
  )
  const id = randomUUID()
  const originalOp = randomUUID()
  const oldTimestamp = "2026-11-27T10:00:00.000Z"
  const oldProduct = {
    ...item,
    id,
    source: "manual",
    sourceId: id,
    currency: "USD",
    updatedAt: oldTimestamp,
    availability: "unknown",
  }
  v1.prepare("INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id,
    site,
    item.sku,
    item.name,
    item.name.toLowerCase(),
    item.unit,
    item.priceMinor,
    item.aisle,
    staffId,
    oldTimestamp,
  )
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(item))
    .digest("hex")
  v1.prepare("INSERT INTO receipts VALUES (?, ?, ?, ?, ?)").run(
    site,
    staffId,
    originalOp,
    fingerprint,
    JSON.stringify({ product: oldProduct, catalogVersion: 1 }),
  )
  v1.prepare("UPDATE locations SET revision = 1 WHERE id = ?").run(site)
  v1.close()
  const app = await start(path)
  const otherProcess = await launchApiProcess(path)
  try {
    const api = catalogClient(app.root, fetch)
    const { token } = await api.login(credentials.owner)
    const original = await api.create(site, token, {
      operationId: originalOp,
      item,
    })
    assert.deepEqual(original.product, {
      ...oldProduct,
      version: 1,
      archivedAt: null,
    })
    const correction = {
      operationId: randomUUID(),
      productId: id,
      expectedVersion: 1,
      item: { ...item, priceMinor: 1401 },
    }
    await call(
      app.root,
      `/v1/locations/${site}/products/${randomUUID()}`,
      400,
      correction,
      token,
      "PATCH",
    )
    await assert.rejects(
      api.change(site, token, { ...correction, productId: randomUUID() }),
      { code: "missing" },
    )
    await assert.rejects(
      api.change(site, token, { ...correction, operationId: originalOp }),
      { code: "changed" },
    )
    const peer = catalogClient(otherProcess.root, fetch)
    const competing = {
      ...correction,
      operationId: randomUUID(),
      item: { ...item, priceMinor: 1502 },
    }
    const race = await Promise.allSettled([
      api.change(site, token, correction),
      peer.change(site, token, competing),
    ])
    const failed = race.find((result) => result.status === "rejected")
    assert.ok(failed?.reason instanceof CatalogError)
    assert.equal(failed.reason.code, "stale")
    assert.equal(failed.reason.rejection, "stale")
    const committed = race[0]?.status === "fulfilled" ? correction : competing
    const revised = await api.change(site, token, committed)
    assert.equal(revised.catalogVersion, 2)
    assert.equal(revised.product.version, 2)
    assert.equal(revised.product.id, id)
    assert.equal(revised.product.priceMinor, committed.item.priceMinor)
    assert.equal(revised.product.availability, "unknown")
    const archive = {
      operationId: randomUUID(),
      productId: id,
      expectedVersion: 2,
      archive: true,
    } as const
    const archived = await api.change(site, token, archive)
    assert.ok(archived.product.archivedAt)
    assert.equal(archived.product.updatedAt, revised.product.updatedAt)
    assert.equal(archived.product.version, 3)
    assert.deepEqual(await peer.change(site, token, archive), archived)
    assert.deepEqual(await api.detail(site, id, token), archived.product)
    assert.equal(
      (await api.search(site, token, { kind: "exact", query: item.sku }))
        .products.length,
      0,
    )
    await assert.rejects(
      api.create(site, token, { operationId: randomUUID(), item }),
      { code: "duplicate" },
    )
    assert.equal(archived.catalogVersion, 3)
    await assert.rejects(
      api.change(site, token, {
        ...archive,
        expectedVersion: 3,
        operationId: randomUUID(),
      }),
      { code: "stale" },
    )
    const extra = await api.create(site, token, {
      operationId: randomUUID(),
      item: other,
    })
    await assert.rejects(
      api.change(site, token, {
        ...correction,
        productId: extra.product.id,
        operationId: randomUUID(),
      }),
      { code: "duplicate" },
    )
    const renamed = await api.change(site, token, {
      ...correction,
      productId: extra.product.id,
      operationId: randomUUID(),
      item: { ...other, sku: "SYN-MUG-CORRECTED" },
    })
    assert.equal(renamed.product.sku, "SYN-MUG-CORRECTED")
    assert.equal(renamed.catalogVersion, 5)
  } finally {
    await otherProcess.close()
    await app.close()
    rmSync(dir, { recursive: true })
  }
})

test("loopback HTTP refuses browser origins, limits login attempts and rejects invalid body encodings", async () => {
  mkdirSync(fixtureRoot, { recursive: true })
  const dir = mkdtempSync(join(fixtureRoot, "http-"))
  const app = await start(join(dir, "http.sqlite"), { requests: 4, logins: 1 })
  try {
    const crossOrigin = await fetch(`${app.root}/health`, {
      headers: { Origin: "https://invalid.test" },
    })
    assert.equal(crossOrigin.status, 403)
    const invalid = await fetch(`${app.root}/v1/sessions`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "invalid",
    })
    assert.equal(invalid.status, 415)
    const limited = await fetch(
      `${app.root}/v1/sessions`,
      post(credentials.owner, ""),
    )
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get("retry-after"), "60")
    await call(app.root, "/health", 200)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true })
  }
})

test("money conversion is exact and rejects unrepresentable inputs", () => {
  assert.equal(toMinorUnits(" 23.1 "), 2310)
  assert.equal(toMinorUnits("0.00"), 0)
  assert.equal(toMinorUnits("999999.99"), 99_999_999)
  for (const invalid of ["", "0.999", "1234567", "-1", "3,40", "1e4"])
    assert.equal(toMinorUnits(invalid), undefined)
})

test("bundled copy has unique keys and consistent interpolation", () => {
  const source = readFileSync(
    new URL("../public/shopsense.model.json", import.meta.url),
    "utf8",
  )
  const keys = [...source.matchAll(/("(?:\\.|[^"\\])*")\s*:/g)].map(
    (match) => match[1],
  )
  assert.equal(keys.length, new Set(keys).size)
  const content = validateContent(JSON.parse(source))
  assert.throws(() => validateContent({ ...content, defaultLocale: "missing" }))
  assert.throws(() =>
    validateContent({ ...content, locales: { ...content.locales, zero: {} } }),
  )
  assert.equal(
    t("search.catalogRevision", { revision: 2 }),
    "Catalog revision 2",
  )
})
