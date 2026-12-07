import { z } from "zod"

export const sku = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9._-]{0,31}$/i)
  .toUpperCase()
export const money = z.number().int().min(0).max(99_999_999)
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{2,47}$/)
export const password = z.string().min(12).max(128)
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}]+$/u)

export const signIn = z.strictObject({ username, password })
export const role = z.enum(["steward", "associate"])
export const location = z.object({ id: z.uuid(), name: text(80), role })
export const identity = z.object({
  id: z.uuid(),
  username,
  locations: z.array(location).max(50),
})
export const loginResponse = identity.extend({
  token: z.string().regex(/^[a-f0-9]{64}$/),
})

export const entry = z.strictObject({
  sku,
  name: text(120),
  unit: text(24),
  priceMinor: money,
  aisle: text(32).nullable(),
})
export const stockObservation = z
  .object({
    source: z.literal("stocksync"),
    siteId: z.string().min(1),
    skuId: z.string().min(1),
    unit: text(24).refine((unit) => unit.toLowerCase() !== "unknown"),
    onHand: z.number().int().nonnegative(),
    reserved: z.number().int().nonnegative(),
    available: z.number().int().nonnegative(),
    version: z.number().int().positive(),
    observedAt: z.iso.datetime({ offset: true }),
  })
  .refine(
    ({ onHand, reserved, available }) =>
      reserved <= onHand && available === onHand - reserved,
  )
const catalogStock = stockObservation.safeExtend({
  validUntil: z.iso.datetime().optional(),
})
export const product = entry.extend({
  id: z.uuid(),
  currency: z.literal("USD"),
  source: z.literal("manual"),
  sourceId: z.string().min(1),
  updatedAt: z.iso.datetime(),
  availability: z.literal("unknown"),
  stock: catalogStock.optional().catch(undefined),
  version: z.number().int().positive().default(1),
  archivedAt: z.iso.datetime().nullable().default(null),
})
export const creation = z.strictObject({ operationId: z.uuid(), item: entry })
const changeTarget = {
  operationId: z.uuid(),
  productId: z.uuid(),
  expectedVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}
export const productChange = z.union([
  z.strictObject({ ...changeTarget, item: entry }),
  z.strictObject({ ...changeTarget, archive: z.literal(true) }),
])
export const catalogCommand = z.union([creation, productChange])
export const created = z.object({
  product,
  catalogVersion: z.number().int().positive(),
})
const filters = { maxPriceMinor: money.optional() }
export const nameQueryInputLimit = 320
export const searchRequest = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("exact"), query: sku, ...filters }),
  z.strictObject({
    kind: z.literal("text"),
    query: z
      .string()
      .trim()
      .max(nameQueryInputLimit)
      .regex(/^[^\p{Cc}]*$/u)
      .refine(
        (query) => query.length <= 80 || query.normalize("NFC").length <= 80,
      )
      .transform((query) =>
        query.length > 80 ? query.normalize("NFC") : query,
      ),
    ...filters,
  }),
])
export const searchResponse = z.object({
  mode: z.literal("standard"),
  catalogVersion: z.number().int().nonnegative(),
  hasActiveProducts: z.boolean().optional(),
  products: z
    .array(product.extend({ match: z.enum(["sku", "name"]).nullable() }))
    .max(30),
  truncated: z.boolean(),
})
export const errorCode = z.enum([
  "invalid",
  "unauthenticated",
  "denied",
  "missing",
  "duplicate",
  "changed",
  "stale",
  "rate",
  "failed",
])
export const saveRejection = errorCode.extract([
  "changed",
  "missing",
  "duplicate",
  "stale",
])
export const apiError = z.object({
  code: errorCode,
  requestId: z.uuid(),
  saveRejected: z.literal(true).optional(),
})

export type Identity = z.infer<typeof identity>
export type Location = z.infer<typeof location>
export type Entry = z.infer<typeof entry>
export type Product = z.infer<typeof product>
export type StockObservation = z.infer<typeof stockObservation>
export type CatalogStock = z.infer<typeof catalogStock>
export type Creation = z.infer<typeof creation>
export type ProductChange = z.infer<typeof productChange>
export type CatalogCommand = z.infer<typeof catalogCommand>
export type SearchInput = z.input<typeof searchRequest>
export type SearchResult = z.infer<typeof searchResponse>
export type ErrorCode = z.infer<typeof errorCode>
export type SaveRejection = z.infer<typeof saveRejection>

export function toMinorUnits(raw: string): number | undefined {
  const value = raw.trim()
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) return undefined
  const [whole, fraction = ""] = value.split(".")
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"))
}
