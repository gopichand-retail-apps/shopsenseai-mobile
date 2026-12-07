import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { generateKeyPair, SignJWT } from "jose"
import pg from "pg"
import { verifyFederation } from "../server/federated-identity.ts"
import { createHttpApi } from "../server/http.ts"
import { postgresStore } from "../server/postgres-catalog.ts"
import { configuredStockSync } from "../server/stock-sync-config.ts"
import {
  type Creation,
  type ProductChange,
  productChange,
} from "../shared/contracts.ts"
import { availabilityText, currentStock } from "../src/content.ts"
import { catalogClient } from "../src/transport.ts"
import { stewardCredentials } from "./fixtures/legacy-catalog.ts"
import {
  associateCredentials,
  grantRuntime,
  importLegacyCatalog,
} from "./fixtures/postgres-catalog.ts"

async function service(
  pool: pg.Pool,
  options?: Parameters<typeof postgresStore>[1],
) {
  const server = createHttpApi(postgresStore(pool, options))
  const listening = once(server, "listening")
  server.listen(0, "127.0.0.1")
  await listening
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    root,
    client: catalogClient(root, fetch),
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      ),
  }
}

test("V2 source through PostgreSQL HTTP, scoped search and durable command replay", async () => {
  const clusterUrl = new URL(process.env.SHOPSENSE_TEST_CLUSTER_URL ?? "")
  assert.equal(clusterUrl.hostname, "127.0.0.1")
  assert.equal(clusterUrl.pathname, "/postgres")
  const databaseName = `v7_${randomBytes(6).toString("hex")}`
  const dir = mkdtempSync(join(tmpdir(), "shopsense-postgres-"))
  const cluster = new pg.Pool({
    connectionString: clusterUrl.href,
    connectionTimeoutMillis: 3000,
  })
  let admin: pg.Pool | undefined
  let runtime: pg.Pool | undefined
  let federatedRuntime: pg.Pool | undefined
  let api: Awaited<ReturnType<typeof service>> | undefined
  let producer: ReturnType<typeof createServer> | undefined
  try {
    await cluster.query(`CREATE DATABASE ${databaseName}`)
    const dbUrl = new URL(clusterUrl.href)
    dbUrl.pathname = `/${databaseName}`
    admin = new pg.Pool({ connectionString: dbUrl.href })
    const fixture = await importLegacyCatalog(admin, dir)
    const {
      command,
      original,
      locationId,
      archivedId,
      emptyLocation,
      staffId,
    } = fixture
    const password = randomBytes(16).toString("hex")
    await grantRuntime(admin, databaseName, password)
    dbUrl.username = databaseName
    dbUrl.password = password
    runtime = new pg.Pool({ connectionString: dbUrl.href })
    await assert.rejects(
      runtime.query("UPDATE shopsense_catalog.products SET price_minor = 0"),
      { code: "42501" },
    )
    await assert.rejects(
      runtime.query("SELECT result FROM shopsense_catalog.receipts"),
      { code: "42501" },
    )
    await assert.rejects(
      runtime.query("CREATE TABLE shopsense_catalog.forgery (id int)"),
      { code: "42501" },
    )

    api = await service(runtime)
    const before = api.client
    const { token } = await before.login(stewardCredentials)
    const associate = await before.login(associateCredentials)
    assert.equal((await before.me(token)).locations.length, 2)
    const accented = await before.search(locationId, token, {
      kind: "text",
      query: "Café",
    })
    assert.deepEqual(
      await before.search(locationId, token, {
        kind: "text",
        query: "Cafe\u0301",
      }),
      accented,
    )
    assert.deepEqual(
      accented.products.map((p) => [p.sku, p.priceMinor, p.availability]),
      [
        ["CAFE-A", 1299, "unknown"],
        ["CAFE-B", 1599, "unknown"],
      ],
    )
    assert.equal(accented.products[0]?.name, command.item.name)
    assert.deepEqual(
      (
        await before.search(locationId, token, {
          kind: "text",
          query: "Cafe\u0301",
          maxPriceMinor: 1299,
        })
      ).products.map((p) => [p.sku, p.priceMinor]),
      [["CAFE-A", 1299]],
    )
    assert.deepEqual(
      (
        await before.search(locationId, token, {
          kind: "text",
          query: "Café",
          maxPriceMinor: 1298,
        })
      ).products,
      [],
    )
    assert.equal(
      (
        await before.search(locationId, token, {
          kind: "exact",
          query: "cafe-a",
        })
      ).products[0]?.id,
      original.product.id,
    )
    assert.equal(
      (
        await before.search(locationId, token, {
          kind: "exact",
          query: "OLD-FILTERS",
        })
      ).hasActiveProducts,
      true,
    )
    assert.equal(
      (
        await before.search(locationId, token, {
          kind: "exact",
          query: "OLD-FILTERS",
        })
      ).products.length,
      0,
    )
    assert.equal(
      (await before.detail(locationId, archivedId, token)).version,
      2,
    )
    assert.ok((await before.detail(locationId, archivedId, token)).archivedAt)
    assert.equal(
      (await before.search(emptyLocation, token, { kind: "text", query: "" }))
        .hasActiveProducts,
      false,
    )
    await assert.rejects(
      before.search(emptyLocation, associate.token, {
        kind: "text",
        query: "",
      }),
      { code: "denied" },
    )
    assert.deepEqual(await before.create(locationId, token, command), original)
    await assert.rejects(before.create(locationId, associate.token, command), {
      code: "denied",
    })

    const edit: ProductChange = productChange.parse({
      operationId: randomUUID(),
      productId: original.product.id,
      expectedVersion: 1,
      item: { ...command.item, priceMinor: 1399 },
    })
    const started = performance.now()
    const interrupted = catalogClient(api.root, async (url, opts) => {
      const response = await fetch(url, opts)
      assert.equal(response.status, 200)
      await response.text()
      throw new Error("Drop the committed reply before client delivery")
    })
    await assert.rejects(interrupted.change(locationId, token, edit), {
      code: "network",
    })
    await api.close()
    await runtime.end()
    runtime = new pg.Pool({ connectionString: dbUrl.href })
    api = await service(runtime)
    const after = api.client
    const [receipt, duplicate] = await Promise.all([
      after.change(locationId, token, edit),
      after.change(locationId, token, edit),
    ])
    assert.deepEqual(receipt, duplicate)
    assert.equal(receipt.catalogVersion, 5)
    assert.equal(receipt.product.version, 2)
    assert.equal(receipt.product.priceMinor, 1399)
    console.log(
      `Reply loss, service reconnect and two replays: ${Math.round(performance.now() - started)} ms`,
    )

    const stale = { ...edit, operationId: randomUUID() }
    await assert.rejects(after.change(locationId, token, stale), {
      code: "stale",
      rejection: "stale",
    })
    const unrelated: Creation = {
      operationId: randomUUID(),
      item: {
        ...command.item,
        sku: "00042",
        name: "Other Item",
        priceMinor: 50,
      },
    }
    const [first, second] = await Promise.all([
      after.create(locationId, token, unrelated),
      after.create(locationId, token, unrelated),
    ])
    assert.deepEqual(first, second)
    assert.equal(first.catalogVersion, 6)
    await admin.query(
      "DELETE FROM shopsense_catalog.memberships WHERE staff_id = $1 AND location_id = $2",
      [staffId, locationId],
    )
    await assert.rejects(after.change(locationId, token, edit), {
      code: "denied",
    })
    await after.logout(token)
    await assert.rejects(after.me(token), { code: "unauthenticated" })
    const {
      rows: [total],
    } = await admin.query(
      `
      SELECT (SELECT count(*) FROM shopsense_catalog.products)::int AS products,
        (SELECT sum(price_minor) FROM shopsense_catalog.products)::int AS minor,
        (SELECT count(*) FROM shopsense_catalog.receipts)::int AS receipts,
        (SELECT revision::int FROM shopsense_catalog.locations WHERE id = $1) AS revision
    `,
      [locationId],
    )
    assert.deepEqual(total, {
      products: 4,
      minor: 3447,
      receipts: 6,
      revision: 6,
    })

    const issuer = "https://isolated-test.supabase.co/auth/v1"
    const keys = await generateKeyPair("ES256")
    const stewardSubject = randomUUID()
    const associateSubject = randomUUID()
    const now = Math.floor(Date.now() / 1000)
    const signed = (sub: string) =>
      new SignJWT({
        sub,
        iss: issuer,
        aud: "authenticated",
        exp: now + 500,
        iat: now,
        role: "authenticated",
        is_anonymous: false,
        workforce_verified: true,
        email: "legacy-match@example.invalid",
      })
        .setProtectedHeader({ alg: "ES256" })
        .sign(keys.privateKey)
    await admin.query(
      `
      INSERT INTO shopsense_catalog.workforce_identities(issuer, subject, staff_id, workforce_member_id)
      VALUES ($1, $2, $3, 'teamflow-steward'), ($1, $4, $5, 'teamflow-associate')
    `,
      [issuer, stewardSubject, staffId, associateSubject, associate.id],
    )
    const {
      rows: [scope],
    } = await admin.query<{ org_id: string }>(
      "SELECT org_id FROM shopsense_catalog.locations WHERE id = $1",
      [locationId],
    )
    assert.ok(scope)
    await admin.query(
      "INSERT INTO shopsense_catalog.memberships VALUES ($1, $2, $3, 'steward')",
      [scope.org_id, staffId, locationId],
    )
    const runtimeName = `${databaseName}_fed`
    const runtimePassword = randomBytes(16).toString("hex")
    await grantRuntime(admin, runtimeName, runtimePassword, true)
    dbUrl.username = runtimeName
    dbUrl.password = runtimePassword
    federatedRuntime = new pg.Pool({ connectionString: dbUrl.href })
    await assert.rejects(
      federatedRuntime.query(
        "SELECT password_hash FROM shopsense_catalog.staff",
      ),
      { code: "42501" },
    )
    await assert.rejects(
      federatedRuntime.query(
        "SELECT token_hash FROM shopsense_catalog.sessions",
      ),
      { code: "42501" },
    )
    await assert.rejects(
      federatedRuntime.query(
        "UPDATE shopsense_catalog.workforce_identities SET revoked_at = NULL",
      ),
      { code: "42501" },
    )
    const verified = verifyFederation(issuer, async () => keys.publicKey)
    const mapping = {
      businessId: scope.org_id,
      locationId,
      productId: first.product.id,
      sku: "00042",
      unit: "each",
      sourceLocationId: "source-store-a",
      sourceSkuId: "source-00042",
    }
    const revision4 = {
      skuId: mapping.sourceSkuId,
      sku: "00042",
      barcode: "00042",
      name: "Camp Mug",
      category: "Test",
      unit: "each",
      threshold: 2,
      accent: "blue",
      locationId: mapping.sourceLocationId,
      locationCode: "A",
      locationName: "Store A",
      onHand: 7,
      reserved: 2,
      available: 5,
      version: 4,
      updatedAt: "2026-12-04T17:59:00Z",
    }
    const revision5 = {
      ...revision4,
      onHand: 0,
      reserved: 0,
      available: 0,
      version: 5,
      updatedAt: "2026-12-04T18:00:00Z",
    }
    let inventory = [revision4]
    let status = 200
    let delay: { seen: () => void; wait: Promise<void> } | undefined
    const reads: { target?: string; cookie?: string }[] = []
    producer = createServer(async (request, response) => {
      reads.push({ target: request.url, cookie: request.headers.cookie })
      const body = JSON.stringify(inventory)
      if (delay) {
        const pending = delay
        delay = undefined
        pending.seen()
        await pending.wait
      }
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(body)
    })
    producer.listen(0, "127.0.0.1")
    await once(producer, "listening")
    const producerPort = (producer.address() as AddressInfo).port
    const config = join(dir, "stocksync.json")
    writeFileSync(
      config,
      JSON.stringify({
        mappings: [mapping],
        grants: [
          {
            actorId: associate.id,
            businessId: scope.org_id,
            locationId,
            sourceLocationId: mapping.sourceLocationId,
            sessionCookie: "synthetic-associate-cookie",
          },
        ],
      }),
      { mode: 0o600 },
    )
    const stockEnv = {
      SHOPSENSE_STOCKSYNC_MODE: "rehearsal",
      SHOPSENSE_STOCKSYNC_ORIGIN: `http://127.0.0.1:${producerPort}`,
      SHOPSENSE_STOCKSYNC_FIXTURE_FILE: config,
      SHOPSENSE_STOCKSYNC_MAX_AGE_MS: "60000",
    }
    let stockClock = Date.parse("2026-12-04T18:00:00Z")
    assert.equal(configuredStockSync("release", {}), undefined)
    assert.throws(() => configuredStockSync("release", stockEnv))
    const readStock = configuredStockSync(
      "rehearsal",
      stockEnv,
      () => stockClock,
    )
    assert.ok(readStock)
    await api.close()
    api = undefined
    api = await service(federatedRuntime, { verify: verified, readStock })
    const connected = api.client
    await assert.rejects(connected.login(stewardCredentials), {
      code: "denied",
    })
    await assert.rejects(connected.me(await signed(randomUUID())), {
      code: "unauthenticated",
    })
    const stewardToken = await signed(stewardSubject)
    const associateToken = await signed(associateSubject)
    assert.equal((await connected.me(stewardToken)).id, staffId)
    assert.deepEqual(
      await connected.change(locationId, stewardToken, edit),
      receipt,
    )
    assert.equal(
      (await connected.detail(locationId, original.product.id, associateToken))
        .stock,
      undefined,
    )
    const results = await connected.search(locationId, associateToken, {
      kind: "exact",
      query: "00042",
    })
    assert.deepEqual(
      results.products.map(({ sku, id }) => ({ sku, id })),
      [{ sku: "00042", id: first.product.id }],
    )
    assert.equal(results.products[0]?.stock, undefined)
    const open = (token = associateToken) =>
      connected.detail(locationId, first.product.id, token)
    const firstDetail = await open()
    assert.equal(firstDetail.source, "manual")
    assert.deepEqual(firstDetail.stock, {
      source: "stocksync",
      siteId: "source-store-a",
      skuId: "source-00042",
      unit: "each",
      onHand: 7,
      reserved: 2,
      available: 5,
      version: 4,
      observedAt: revision4.updatedAt,
      validUntil: "2026-12-04T18:00:00.000Z",
    })
    assert.deepEqual(reads, [
      {
        target: "/api/v1/inventory?locationId=source-store-a&search=00042",
        cookie: "stocksync.sid=synthetic-associate-cookie",
      },
    ])
    inventory = [{ ...revision4, available: 99 }]
    const invalid = await open()
    assert.equal(invalid.stock, undefined)
    assert.equal(invalid.priceMinor, firstDetail.priceMinor)
    inventory = [revision4]
    stockClock++
    assert.equal((await open()).stock, undefined)
    assert.equal(
      availabilityText(currentStock(firstDetail.stock, stockClock)),
      "Unknown · no stock observation",
    )
    inventory = [revision5]
    const zero = (await open()).stock
    assert.equal(zero?.available, 0)
    assert.equal(zero?.unit, "each")
    assert.equal(zero?.version, 5)
    assert.equal(zero?.observedAt, revision5.updatedAt)
    assert.equal(
      availabilityText(currentStock(zero, stockClock)),
      "0 each available",
    )
    const obsolete = { ...revision4, updatedAt: revision5.updatedAt }
    inventory = [obsolete]
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    delay = { seen: entered.resolve, wait: release.promise }
    const oldRead = open()
    await Promise.race([
      entered.promise,
      oldRead.then(() => assert.fail("Old read did not reach StockSync")),
    ])
    inventory = [revision5]
    try {
      assert.equal((await open()).stock?.available, 0)
    } finally {
      release.resolve()
    }
    assert.equal((await oldRead).stock, undefined)
    inventory = [obsolete]
    assert.equal((await open()).stock, undefined)
    inventory = [revision5]
    status = 403
    assert.equal((await open()).stock, undefined)
    assert.equal((await open(stewardToken)).stock, undefined)
    const beforeDenied = reads.length
    await assert.rejects(
      connected.detail(emptyLocation, first.product.id, associateToken),
      { code: "denied" },
    )
    assert.equal(reads.length, beforeDenied)

    const opened = await connected.detail(
      locationId,
      original.product.id,
      stewardToken,
    )
    const revokedEdit = productChange.parse({
      ...edit,
      operationId: randomUUID(),
      expectedVersion: opened.version,
      item: { ...command.item, priceMinor: 1 },
    })
    await admin.query(
      "DELETE FROM shopsense_catalog.memberships WHERE staff_id = $1 AND location_id = $2",
      [staffId, locationId],
    )
    await assert.rejects(
      connected.change(locationId, stewardToken, revokedEdit),
      { code: "denied" },
    )
    await assert.rejects(connected.change(locationId, stewardToken, edit), {
      code: "denied",
    })
    const independent = await connected.detail(
      locationId,
      original.product.id,
      associateToken,
    )
    assert.equal(independent.priceMinor, opened.priceMinor)
    assert.equal(independent.version, opened.version)
    const {
      rows: [durable],
    } = await admin.query(
      `SELECT (SELECT COUNT(*)::int FROM shopsense_catalog.receipts) AS receipts,
        (SELECT revision::int FROM shopsense_catalog.locations WHERE id = $1) AS revision,
        (SELECT COUNT(*)::int FROM shopsense_catalog.sessions) AS sessions`,
      [locationId],
    )
    assert.deepEqual(durable, { receipts: 6, revision: 6, sessions: 1 })
    status = 200
    const pendingRead = Promise.withResolvers<void>()
    const completeRead = Promise.withResolvers<void>()
    delay = { seen: pendingRead.resolve, wait: completeRead.promise }
    const revoked = open()
    await Promise.race([
      pendingRead.promise,
      revoked.then(() => assert.fail("Revoked read did not reach StockSync")),
    ])
    try {
      await admin.query(
        "UPDATE shopsense_catalog.workforce_identities SET revoked_at = now() WHERE issuer = $1 AND subject = $2",
        [issuer, associateSubject],
      )
    } finally {
      completeRead.resolve()
    }
    await assert.rejects(revoked, { code: "unauthenticated" })
    await assert.rejects(connected.me(associateToken), {
      code: "unauthenticated",
    })

    await api.close()
    api = await service(runtime, { readStock })
    const signedIn = await api.client.login(associateCredentials)
    const pendingSignOut = Promise.withResolvers<void>()
    const finishSignOut = Promise.withResolvers<void>()
    delay = { seen: pendingSignOut.resolve, wait: finishSignOut.promise }
    const detailBeforeSignOut = api.client.detail(
      locationId,
      first.product.id,
      signedIn.token,
    )
    await Promise.race([
      pendingSignOut.promise,
      detailBeforeSignOut.then(() =>
        assert.fail("Sign-out read did not reach StockSync"),
      ),
    ])
    try {
      assert.deepEqual(await api.client.logout(signedIn.token), {
        revoked: true,
      })
    } finally {
      finishSignOut.resolve()
    }
    await assert.rejects(detailBeforeSignOut, { code: "unauthenticated" })
  } finally {
    await api?.close()
    if (producer)
      await new Promise<void>((resolve) => producer?.close(() => resolve()))
    await runtime?.end()
    await federatedRuntime?.end()
    await admin?.end()
    await cluster.query(`DROP DATABASE IF EXISTS ${databaseName}`)
    await cluster.query(`DROP ROLE IF EXISTS ${databaseName}`)
    await cluster.query(`DROP ROLE IF EXISTS ${databaseName}_fed`)
    await cluster.end()
    rmSync(dir, { recursive: true, force: true })
  }
})
