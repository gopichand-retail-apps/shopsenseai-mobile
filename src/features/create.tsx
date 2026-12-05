import { randomUUID } from "expo-crypto"
import { type ComponentRef, useEffect, useRef, useState } from "react"
import { type TextInput, View } from "react-native"
import {
  type CatalogCommand,
  type Entry,
  entry,
  type SaveRejection,
  toMinorUnits,
} from "../../shared/contracts"
import { api, CatalogError } from "../api"
import { type CopyKey, t } from "../content"
import type { Screen } from "../navigation"
import { secure } from "../platform/secure"
import { profile } from "../profile"
import { useSession } from "../session"
import {
  Action,
  Copy,
  errorText,
  Field,
  Loading,
  layout,
  Note,
  Page,
} from "../ui"

const labels = {
  sku: "product.sku",
  name: "product.name",
  unit: "product.unit",
  priceMinor: "product.price",
  aisle: "product.aisle",
} satisfies Record<keyof Entry, CopyKey>
const invalid = {
  sku: "common.skuInvalid",
  name: "common.nameInvalid",
  unit: "common.unitInvalid",
  priceMinor: "common.priceInvalid",
  aisle: "common.aisleInvalid",
} satisfies Record<keyof Entry, CopyKey>
const initial = { sku: "", name: "", priceMinor: "", unit: "", aisle: "" }
const fields = Object.keys(initial) as (keyof Entry)[]
const rejectionCopy = {
  changed: "product.rejectedChanged",
  missing: "product.rejectedMissing",
  duplicate: "product.duplicate",
  stale: "product.stale",
} satisfies Record<SaveRejection, CopyKey>

export function CreateScreen({ route, navigation }: Screen<"Create">) {
  const { locationId, productId, archive } = route.params
  const { session } = useSession()
  const [reload, setReload] = useState(0)
  const site = session?.actor.locations.find(
    (site) => site.id === locationId && site.role === "steward",
  )
  if (!session || !site)
    return (
      <Page>
        <Note warning>{t("common.denied")}</Note>
      </Page>
    )
  return (
    <CatalogForm
      key={`${session.actor.id}.${locationId}.${productId ?? "new"}.${archive ?? false}.${reload}`}
      route={route}
      navigation={navigation}
      subject={session.actor.id}
      token={session.token}
      store={site.name}
      retry={() => setReload((current) => current + 1)}
    />
  )
}

function formFor({ priceMinor, aisle, sku, name, unit }: Entry) {
  return {
    sku,
    name,
    unit,
    priceMinor: (priceMinor / 100).toFixed(2),
    aisle: aisle ?? "",
  }
}

function CatalogForm({
  route,
  navigation,
  subject,
  token,
  store,
  retry,
}: Screen<"Create"> & {
  subject: string
  token: string
  store: string
  retry: () => void
}) {
  const { locationId, productId, archive } = route.params
  const { expire, deny, canWrite } = useSession()
  const [form, setForm] = useState(initial)
  const [pending, setPending] = useState<CatalogCommand | null>(null)
  const [rejection, setRejection] = useState<SaveRejection>()
  const [version, setVersion] = useState<number>()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<CopyKey>()
  const [invalidField, setInvalidField] = useState<keyof Entry>()
  const saving = useRef(false)
  const delivery = useRef<AbortController | null>(null)
  const inputRefs = useRef<
    Partial<Record<keyof Entry, ComponentRef<typeof TextInput>>>
  >({})

  useEffect(() => {
    const active = new AbortController()
    setReady(false)
    setError(undefined)
    async function load() {
      try {
        const stored = await secure.pending(subject, locationId).load()
        if (active.signal.aborted || !canWrite(token, locationId)) return
        if (stored) {
          setPending(stored)
          if ("item" in stored) setForm(formFor(stored.item))
          setError("product.uncertain")
        } else if (productId) {
          const item = await api.detail(
            locationId,
            productId,
            token,
            active.signal,
          )
          if (active.signal.aborted || !canWrite(token, locationId)) return
          if (item.archivedAt) {
            setError("product.archived")
            return
          }
          setForm(formFor(item))
          setVersion(item.version)
        }
        setReady(true)
      } catch (err) {
        if (active.signal.aborted) return
        if (err instanceof CatalogError && err.code === "unauthenticated")
          expire(token)
        else if (err instanceof CatalogError && err.code === "denied")
          deny(token, locationId)
        else setError(errorText(err))
      }
    }
    void load()
    return () => {
      active.abort()
      delivery.current?.abort()
    }
  }, [canWrite, deny, expire, locationId, productId, subject, token])

  function commandFromForm(): CatalogCommand | undefined {
    const target =
      productId && version ? { productId, expectedVersion: version } : undefined
    if (productId && !target) return
    if (archive && target)
      return { operationId: randomUUID(), ...target, archive: true }
    const parsed = entry.safeParse({
      ...form,
      priceMinor: toMinorUnits(form.priceMinor),
      aisle: form.aisle.trim() || null,
    })
    if (parsed.success)
      return { operationId: randomUUID(), ...target, item: parsed.data }
    const field = fields.find((name) =>
      parsed.error.issues.some((issue) => issue.path[0] === name),
    )
    setInvalidField(field)
    setError(field ? invalid[field] : "common.invalid")
    if (field) inputRefs.current[field]?.focus()
  }

  async function submit() {
    if (saving.current || !ready || rejection || !canWrite(token, locationId))
      return
    const proposal = pending ?? commandFromForm()
    if (!proposal) return
    const active = new AbortController()
    delivery.current = active
    const current = () => !active.signal.aborted && canWrite(token, locationId)
    const journal = secure.pending(subject, locationId)
    saving.current = true
    setBusy(true)
    setError(undefined)
    setInvalidField(undefined)
    let command: CatalogCommand | undefined
    try {
      command = await journal.reserve(proposal)
      if (!current()) return
      setPending(command)
      if (command.operationId !== proposal.operationId) {
        if ("item" in command) setForm(formFor(command.item))
        setError("product.uncertain")
        return
      }
      const receipt = await ("productId" in command
        ? api.change(locationId, token, command, active.signal)
        : api.create(locationId, token, command, active.signal))
      await journal.finish(command.operationId)
      if (!current()) return
      setPending(null)
      if (navigation.isFocused())
        navigation.replace("Product", {
          locationId,
          productId: receipt.product.id,
          saved: true,
        })
    } catch (err) {
      if (!current()) return
      if (err instanceof CatalogError && err.code === "unauthenticated") {
        expire(token)
      } else if (err instanceof CatalogError && err.code === "denied") {
        deny(token, locationId)
      } else if (command && err instanceof CatalogError && err.rejection) {
        setRejection(err.rejection)
      } else {
        const rateLimited = err instanceof CatalogError && err.code === "rate"
        setError(command && !rateLimited ? "product.uncertain" : errorText(err))
      }
    } finally {
      saving.current = false
      if (!active.signal.aborted) setBusy(false)
    }
  }

  async function acknowledgeRejection() {
    if (
      saving.current ||
      !pending ||
      !rejection ||
      !canWrite(token, locationId)
    )
      return
    const active = new AbortController()
    delivery.current = active
    const current = () => !active.signal.aborted && canWrite(token, locationId)
    saving.current = true
    setBusy(true)
    setError(undefined)
    try {
      await secure.pending(subject, locationId).finish(pending.operationId)
      if (!current()) return
      setPending(null)
      setRejection(undefined)
      setReady(false)
      if (navigation.isFocused()) navigation.popTo("Search", { locationId })
    } catch {
      if (current()) setError("product.couldNotClose")
    } finally {
      saving.current = false
      if (!active.signal.aborted) setBusy(false)
    }
  }

  if (pending && rejection)
    return (
      <Page>
        <View style={layout.tight}>
          <Copy kind="meta">{store}</Copy>
          <Copy kind="title">{t("product.resolveSave")}</Copy>
        </View>
        <Copy kind="meta">
          {t("product.reference", {
            id: "item" in pending ? pending.item.sku : pending.productId,
          })}
        </Copy>
        <Note warning>{t(rejectionCopy[rejection])}</Note>
        <Copy>{t("product.closeExplanation")}</Copy>
        {error && <Note warning>{t(error)}</Note>}
        <Action
          label={t("product.closeRejected")}
          disabled={busy}
          onPress={acknowledgeRejection}
        />
      </Page>
    )

  const archiving = pending ? "archive" in pending : Boolean(archive)
  const editing = pending ? "productId" in pending : Boolean(productId)
  return (
    <Page>
      <View style={layout.tight}>
        <Copy kind="meta">{store}</Copy>
        <Copy kind="title">
          {t(
            archiving
              ? "product.archive"
              : editing
                ? "product.correct"
                : "product.createTitle",
          )}
        </Copy>
        <Copy>
          {t(
            archiving
              ? "product.archiveDescription"
              : profile === "development"
                ? "product.createSynthetic"
                : "product.createDescription",
          )}
        </Copy>
      </View>
      {pending && "archive" in pending && (
        <Copy kind="meta">
          {t("product.reference", { id: pending.productId })}
        </Copy>
      )}
      {!ready && !error && <Loading />}
      {(!archiving || !pending) &&
        fields.map((name) => (
          <Field
            key={name}
            label={t(labels[name])}
            value={form[name]}
            invalid={invalidField === name}
            editable={ready && !archiving && !busy && !pending}
            fieldRef={(ref) => {
              if (ref) inputRefs.current[name] = ref
              else delete inputRefs.current[name]
            }}
            autoCapitalize={name === "sku" ? "characters" : "sentences"}
            keyboardType={name === "priceMinor" ? "decimal-pad" : "default"}
            autoCorrect={name !== "sku"}
            maxLength={
              { sku: 32, name: 120, priceMinor: 9, unit: 24, aisle: 32 }[name]
            }
            onChangeText={(value) =>
              setForm((old) => ({ ...old, [name]: value }))
            }
          />
        ))}
      {error && <Note warning>{t(error)}</Note>}
      {!ready && error && error !== "product.archived" && (
        <Action outline label={t("common.retry")} onPress={retry} />
      )}
      <Action
        label={t(
          busy
            ? "product.saving"
            : pending
              ? "product.recover"
              : archiving
                ? "product.confirmArchive"
                : "product.save",
        )}
        disabled={busy || !ready}
        onPress={submit}
      />
    </Page>
  )
}
