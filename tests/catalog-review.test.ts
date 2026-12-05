import assert from "node:assert/strict"
import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { test } from "node:test"
import { openDatabase } from "../server/database.ts"
import { provision } from "../server/identity.ts"
import { type CatalogCommand, searchRequest } from "../shared/contracts.ts"
import { pendingCatalog } from "../src/platform/recovery.ts"
import { catalogClient } from "../src/transport.ts"
import { launchApiProcess } from "./process.ts"

const credentials = {
  username: "review-steward",
  password: "synthetic-review-steward",
}
const peerCredentials = {
  username: "review-peer",
  password: "synthetic-review-peer",
}
const associateCredentials = {
  username: "review-associate",
  password: "synthetic-review-associate",
}
const item = {
  sku: "CAFE-01",
  name: "Cafe\u0301 Filters",
  unit: "each",
  priceMinor: 1299,
  aisle: null,
}
const browse = { kind: "text", query: "" } as const

async function fixture(t: import("node:test").TestContext) {
  const root = resolve(import.meta.dirname, "../.local/tests")
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, "catalog-review-"))
  const path = join(dir, "catalog.sqlite")
  const db = openDatabase(path)
  const { locationId: site, staffId } = await provision(
    db,
    { ...credentials, role: "steward" },
    { organization: "Synthetic review", location: "First test site" },
  )
  const { staffId: associateId } = await provision(
    db,
    { ...associateCredentials, role: "associate" },
    { locationId: site },
  )
  await provision(
    db,
    { ...peerCredentials, role: "steward" },
    { locationId: site },
  )
  const org = String(db.prepare("SELECT id FROM organizations").get()?.id)
  const otherSite = randomUUID()
  db.prepare("INSERT INTO locations (id, org_id, name) VALUES (?, ?, ?)").run(
    otherSite,
    org,
    "Second test site",
  )
  const grant = (id: string, siteId: string, role: "steward" | "associate") =>
    db
      .prepare("INSERT INTO memberships VALUES (?, ?, ?, ?)")
      .run(org, id, siteId, role)
  grant(staffId, otherSite, "steward")
  grant(associateId, otherSite, "associate")

  let service: Awaited<ReturnType<typeof launchApiProcess>> | undefined
  t.after(async () => {
    await service?.close()
    db.close()
    rmSync(dir, { recursive: true })
  })
  const restart = async () => {
    await service?.close()
    service = await launchApiProcess(path)
    return catalogClient(service.root, fetch)
  }
  return { db, site, staffId, otherSite, restart, grant }
}

function journalFixture() {
  const bytes = new Map<string, string>()
  return () =>
    pendingCatalog(
      {
        read: async (key) => bytes.get(key) ?? null,
        write: async (key, value) => {
          bytes.set(key, value)
        },
        remove: async (key) => {
          bytes.delete(key)
        },
      },
      "shopsense.review",
    )
}

test("confirmed save rejections close only the acknowledged scoped command", async (t) => {
  const { db, site, staffId, otherSite, restart, grant } = await fixture(t)
  let api = await restart()
  const { token } = await api.login(credentials)
  const peer = await api.login(peerCredentials)
  const original = { operationId: randomUUID(), item }
  const { product } = await api.create(site, token, original)
  for (const query of ["Caf\u00e9 Filters", item.name]) {
    const result = await api.search(site, token, { kind: "text", query })
    assert.deepEqual(result.products, [{ ...product, match: "name" }])
  }
  const openVault = journalFixture()
  const before = db
    .prepare("SELECT * FROM receipts WHERE operation_id = ?")
    .get(original.operationId)
  const originalRow = db
    .prepare("SELECT * FROM products WHERE id = ?")
    .get(product.id)
  const cases = [
    {
      command: { ...original, item: { ...item, priceMinor: 1400 } },
      reason: "changed",
    },
    {
      command: {
        operationId: randomUUID(),
        productId: randomUUID(),
        expectedVersion: 1,
        item,
      },
      reason: "missing",
    },
  ] as const satisfies ReadonlyArray<{
    command: CatalogCommand
    reason: string
  }>

  for (const [index, { command, reason }] of cases.entries()) {
    const journal = openVault()(staffId, site)
    await journal.reserve(command)
    const send = () =>
      "productId" in command
        ? api.change(site, token, command)
        : api.create(site, token, command)
    db.prepare(
      "DELETE FROM memberships WHERE staff_id = ? AND location_id = ?",
    ).run(staffId, site)
    await assert.rejects(send, { code: "denied", rejection: undefined })
    assert.deepEqual(await journal.load(), command)
    assert.equal(await openVault()(peer.id, site).load(), null)
    assert.equal(await openVault()(staffId, otherSite).load(), null)
    await assert.rejects(api.search(otherSite, peer.token, browse), {
      code: "denied",
    })
    grant(staffId, site, "steward")

    await assert.rejects(send, { code: reason, rejection: reason })
    await assert.rejects(api.detail(site, randomUUID(), token), {
      code: "missing",
      rejection: undefined,
    })
    const receiptCount = db
      .prepare("SELECT COUNT(*) AS n FROM receipts")
      .get()?.n
    const next = {
      operationId: randomUUID(),
      item: { ...item, sku: `NEW-${index}` },
    }
    assert.deepEqual(await openVault()(staffId, site).reserve(next), command)
    await journal.finish(next.operationId)
    assert.deepEqual(await journal.load(), command)
    await journal.finish(command.operationId)

    api = await restart()
    assert.equal(await openVault()(staffId, site).load(), null)
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM receipts").get()?.n,
      receiptCount,
    )
    assert.deepEqual(
      db
        .prepare("SELECT * FROM receipts WHERE operation_id = ?")
        .get(original.operationId),
      before,
    )
    assert.deepEqual(
      db.prepare("SELECT * FROM products WHERE id = ?").get(product.id),
      originalRow,
    )
    const nextJournal = openVault()(staffId, site)
    assert.deepEqual(await nextJournal.reserve(next), next)
    const receipt = await api.create(site, token, next)
    assert.equal(receipt.product.version, 1)
    assert.equal(receipt.catalogVersion, index + 2)
    await nextJournal.finish(next.operationId)
    assert.deepEqual(await api.create(site, token, next), receipt)
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM receipts").get()?.n, 3)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM products").get()?.n, 3)
})

test("schema 3 reindexes old names and discovery reports scoped active presence", async (t) => {
  const { db, site, staffId, otherSite, restart } = await fixture(t)
  // Recreate a schema 2 snapshot with the exact legacy name key and receipt bytes.
  const id = randomUUID()
  const operationId = randomUUID()
  const time = "2026-11-28T17:00:00.000Z"
  const insert = db.prepare(`
    INSERT INTO products (id, location_id, sku, name, name_search, unit, price_minor, aisle, created_by, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  insert.run(
    id,
    site,
    item.sku,
    item.name,
    item.name.toLowerCase(),
    item.unit,
    item.priceMinor,
    null,
    staffId,
    time,
  )
  const snapshot = {
    product: {
      ...item,
      id,
      currency: "USD",
      source: "manual",
      sourceId: id,
      updatedAt: time,
      availability: "unknown",
      version: 1,
      archivedAt: null,
    },
    catalogVersion: 1,
  }
  const receiptBytes = JSON.stringify(snapshot)
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(item))
    .digest("hex")
  db.prepare("INSERT INTO receipts VALUES (?, ?, ?, ?, ?)").run(
    site,
    staffId,
    operationId,
    fingerprint,
    receiptBytes,
  )
  db.prepare("UPDATE locations SET revision = 1 WHERE id = ?").run(site)
  db.exec("PRAGMA user_version = 2")

  let api = await restart()
  const steward = await api.login(credentials)
  const associate = await api.login(associateCredentials)
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 3)
  assert.equal(
    db.prepare("SELECT name_search FROM products WHERE id = ?").get(id)
      ?.name_search,
    "caf\u00e9 filters",
  )
  assert.deepEqual(
    await api.create(site, steward.token, { operationId, item }),
    snapshot,
  )
  const spellings = ["Caf\u00e9 Filters", item.name] as const
  for (const query of spellings) {
    const result = await api.search(site, associate.token, {
      kind: "text",
      query,
    })
    assert.equal(result.hasActiveProducts, true)
    assert.deepEqual(result.products, [{ ...snapshot.product, match: "name" }])
    assert.equal(result.truncated, false)
  }
  const revised = await api.change(site, steward.token, {
    operationId: randomUUID(),
    productId: id,
    expectedVersion: 1,
    item: { ...item, name: spellings[0], priceMinor: 1549 },
  })
  api = await restart()
  for (const query of spellings) {
    const result = await api.search(site, associate.token, {
      kind: "text",
      query,
    })
    assert.deepEqual(result.products, [{ ...revised.product, match: "name" }])
  }
  const exact = await api.search(site, associate.token, {
    kind: "exact",
    query: "cafe-01",
  })
  assert.deepEqual(exact.products, [{ ...revised.product, match: "sku" }])
  assert.equal(
    (await api.search(site, associate.token, { kind: "exact", query: "CAFE" }))
      .products.length,
    0,
  )
  await assert.rejects(
    api.search(site, associate.token, { kind: "exact", query: "CAF\u00c9-01" }),
    { code: "invalid" },
  )

  for (const actor of [steward, associate]) {
    const newSite = await api.search(otherSite, actor.token, browse)
    assert.equal(newSite.hasActiveProducts, false)
    assert.deepEqual(newSite.products, [])
    const filtered = await api.search(site, actor.token, {
      ...browse,
      maxPriceMinor: 1548,
    })
    assert.equal(filtered.hasActiveProducts, true)
    assert.deepEqual(filtered.products, [])
  }
  await api.create(otherSite, steward.token, {
    operationId: randomUUID(),
    item,
  })
  const archived = await api.change(site, steward.token, {
    operationId: randomUUID(),
    productId: id,
    expectedVersion: 2,
    archive: true,
  })
  for (const actor of [steward, associate]) {
    for (const query of [browse, { kind: "exact", query: item.sku } as const]) {
      assert.deepEqual(await api.search(site, actor.token, query), {
        mode: "standard",
        catalogVersion: 3,
        hasActiveProducts: false,
        products: [],
        truncated: false,
      })
    }
  }
  assert.deepEqual(await api.detail(site, id, steward.token), archived.product)
  await assert.rejects(api.detail(otherSite, id, associate.token), {
    code: "missing",
    rejection: undefined,
  })
  assert.equal(
    db
      .prepare("SELECT result FROM receipts WHERE operation_id = ?")
      .get(operationId)?.result,
    receiptBytes,
  )
})

test("legacy HTTP responses and the original text query range stay compatible", async () => {
  const id = randomUUID()
  const command = { operationId: randomUUID(), item }
  const client = catalogClient("http://127.0.0.1:1", async (url) => {
    if (String(url).endsWith("/search")) {
      return Response.json({
        mode: "standard",
        catalogVersion: 2,
        products: [],
        truncated: false,
      })
    }
    const isCreate = String(url).endsWith("/products")
    return Response.json(
      { code: isCreate ? "changed" : "missing", requestId: randomUUID() },
      { status: isCreate ? 409 : 404 },
    )
  })
  assert.equal(
    (await client.search(id, "token", browse)).hasActiveProducts,
    undefined,
  )
  await assert.rejects(client.create(id, "token", command), {
    code: "changed",
    rejection: "changed",
  })
  await assert.rejects(
    client.change(id, "token", {
      ...command,
      productId: id,
      expectedVersion: 1,
    }),
    {
      code: "missing",
      rejection: undefined,
    },
  )
  const text = (query: string) =>
    searchRequest.parse({ kind: "text", query }).query
  assert.equal(text("e\u0301".repeat(80)), "\u00e9".repeat(80))
  assert.equal(text("\u0344".repeat(80)), "\u0344".repeat(80))
  assert.throws(() => text("x".repeat(81)))
})
