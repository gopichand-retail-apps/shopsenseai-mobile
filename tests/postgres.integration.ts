import assert from "node:assert/strict"
import { randomBytes, randomUUID } from "node:crypto"
import { once } from "node:events"
import { mkdtempSync, rmSync } from "node:fs"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import pg from "pg"
import { createHttpApi } from "../server/http.ts"
import { postgresStore } from "../server/postgres-catalog.ts"
import {
  type Creation,
  type ProductChange,
  productChange,
} from "../shared/contracts.ts"
import { catalogClient } from "../src/transport.ts"
import { stewardCredentials } from "./fixtures/legacy-catalog.ts"
import {
  associateCredentials,
  grantRuntime,
  importLegacyCatalog,
} from "./fixtures/postgres-catalog.ts"

async function service(pool: pg.Pool) {
  const server = createHttpApi(postgresStore(pool))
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
  let api: Awaited<ReturnType<typeof service>> | undefined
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
        sku: "OTHER",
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
  } finally {
    await api?.close()
    await runtime?.end()
    await admin?.end()
    await cluster.query(`DROP DATABASE IF EXISTS ${databaseName}`)
    await cluster.query(`DROP ROLE IF EXISTS ${databaseName}`)
    await cluster.end()
    rmSync(dir, { recursive: true, force: true })
  }
})
