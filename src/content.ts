import { z } from "zod"
import bundle from "../public/shopsense.model.json" with { type: "json" }
import type { Product, StockObservation } from "../shared/contracts.ts"

export type CopyKey = keyof typeof bundle.locales.en

const contentSchema = z.strictObject({
  schemaVersion: z.literal(1),
  defaultLocale: z.string(),
  locales: z.record(z.string(), z.record(z.string(), z.string().min(1))),
})
const templateKeys = (value: string) =>
  [...value.matchAll(/\{(\w+)\}/g)]
    .map((match) => match[1])
    .sort()
    .join()

export function validateContent(value: unknown) {
  const model = contentSchema.parse(value)
  const baseline = model.locales[model.defaultLocale]
  if (!baseline) throw new Error("Missing default locale")
  const keys = Object.keys(bundle.locales.en)
  for (const language of Object.values(model.locales)) {
    if (Object.keys(language).length !== keys.length)
      throw new Error("Content key mismatch")
    for (const key of keys) {
      const translated = language[key]
      const reference = baseline[key]
      if (
        !translated ||
        !reference ||
        templateKeys(translated) !== templateKeys(reference)
      ) {
        throw new Error("Content template mismatch")
      }
    }
  }
  return model
}

const model = validateContent(bundle)
const locale = Intl.DateTimeFormat().resolvedOptions().locale
const language =
  model.locales[locale] ??
  model.locales[locale.split("-")[0] ?? ""] ??
  bundle.locales.en

export function t(key: CopyKey, values: Record<string, number | string> = {}) {
  return (language[key] ?? bundle.locales.en[key]).replace(
    /\{(\w+)\}/g,
    (placeholder, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : placeholder,
  )
}

export function price(value: number, currency: "USD") {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "code",
  }).format(value / 100)
}

export const formatTime = (value: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value))

export function availabilityText(stock: StockObservation | undefined) {
  return stock
    ? t("product.stockAvailable", {
        quantity: stock.available,
        unit: stock.unit,
      })
    : t("product.stockUnknown")
}

export function currentStock(stock: Product["stock"], now = Date.now()) {
  if (!stock?.validUntil) return undefined
  return now <= Date.parse(stock.validUntil) ? stock : undefined
}

export const formatStockTime = (value: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(new Date(value))
