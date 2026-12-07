import { useFocusEffect, useIsFocused } from "@react-navigation/native"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  AppState,
  FlatList,
  Pressable,
  useWindowDimensions,
  View,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import {
  nameQueryInputLimit,
  type Product,
  type SearchInput,
  type SearchResult,
  searchRequest,
  toMinorUnits,
} from "../../shared/contracts"
import { api, CatalogError } from "../api"
import {
  availabilityText,
  type CopyKey,
  currentStock,
  formatStockTime,
  formatTime,
  price,
  t,
} from "../content"
import type { Screen } from "../navigation"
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
  Panel,
  useColors,
} from "../ui"

type ResultLine = SearchResult["products"][number]

function ProductRow({
  item,
  store,
  open,
}: {
  item: ResultLine
  store: string
  open: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={open}
      style={({ pressed }) => ({
        minHeight: 48,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Panel>
        <Copy kind="heading">{item.name}</Copy>
        <View style={[layout.row, { justifyContent: "space-between" }]}>
          <Copy>{item.sku}</Copy>
          <Copy kind="label">{price(item.priceMinor, item.currency)}</Copy>
        </View>
        <Copy kind="meta">
          {t("product.priceEvidence", {
            store,
            source: t("product.manual"),
            date: formatTime(item.updatedAt),
          })}
        </Copy>
        <Copy kind="meta">{t("product.stockUnknown")}</Copy>
        {item.match && (
          <Copy kind="meta">
            {t("search.productEvidence", {
              match: t(
                item.match === "sku" ? "search.skuMatch" : "search.nameMatch",
              ),
            })}
          </Copy>
        )}
      </Panel>
    </Pressable>
  )
}

function useCatalog(locationId: string, token: string) {
  const { deny, expire } = useSession()
  const [result, setResult] = useState<SearchResult>()
  const [blockingError, setBlockingError] = useState<CopyKey>()
  const [busy, setBusy] = useState(true)
  const request = useRef<AbortController | null>(null)
  const previousQuery = useRef<SearchInput>({ kind: "text", query: "" })

  const load = useCallback(
    async (input: SearchInput = previousQuery.current) => {
      request.current?.abort()
      const active = new AbortController()
      request.current = active
      previousQuery.current = input
      setBusy(true)
      setBlockingError(undefined)
      setResult(undefined)
      try {
        const data = await api.search(locationId, token, input, active.signal)
        if (active.signal.aborted) return
        // An unfiltered result also establishes presence on an older API.
        if (
          data.hasActiveProducts === undefined &&
          input.kind === "text" &&
          input.query === "" &&
          input.maxPriceMinor === undefined
        ) {
          setResult({ ...data, hasActiveProducts: data.products.length > 0 })
        } else {
          setResult(data)
        }
      } catch (err) {
        if (active.signal.aborted) return
        if (err instanceof CatalogError && err.code === "unauthenticated")
          expire(token)
        else if (err instanceof CatalogError && err.code === "denied")
          deny(token, locationId)
        else setBlockingError(errorText(err))
      } finally {
        if (!active.signal.aborted) setBusy(false)
      }
    },
    [deny, expire, locationId, token],
  )
  useFocusEffect(
    useCallback(() => {
      if (token) void load()
      return () => request.current?.abort()
    }, [load, token]),
  )
  return { load, result, blockingError, busy }
}

export function SearchScreen({ route, navigation }: Screen<"Search">) {
  const { locationId } = route.params
  const { session } = useSession()
  const site = session?.actor.locations.find(
    (location) => location.id === locationId,
  )
  const { load, result, blockingError, busy } = useCatalog(
    locationId,
    site ? (session?.token ?? "") : "",
  )
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const { width, fontScale } = useWindowDimensions()
  const split = width >= 840 && fontScale <= 1.3
  const padding = {
    paddingTop: 16,
    paddingBottom: insets.bottom + 24,
    paddingStart: Math.max(16, insets.left),
    paddingEnd: Math.max(16, insets.right),
  }
  const [kind, setKind] = useState<SearchInput["kind"]>("text")
  const [query, setQuery] = useState("")
  const [maximum, setMaximum] = useState("")
  const [error, setError] = useState<CopyKey>()
  if (!site)
    return (
      <Page>
        <Note warning>{t("common.denied")}</Note>
      </Page>
    )

  function submit() {
    const maxPriceMinor = toMinorUnits(maximum)
    if (maximum.trim() && maxPriceMinor === undefined)
      return setError("common.priceInvalid")
    const input = searchRequest.safeParse({ kind, query, maxPriceMinor })
    if (!input.success) return setError("common.queryInvalid")
    setError(undefined)
    void load(input.data)
  }

  const controls = (
    <View style={layout.stack}>
      <View style={layout.tight}>
        <Copy kind="meta">{site.name}</Copy>
        <Copy kind="title">{t("search.title")}</Copy>
        <Copy>{t("search.description")}</Copy>
      </View>
      <Panel accent>
        <Copy kind="label">{t("search.standard")}</Copy>
        <Copy kind="meta">{t("search.aiOff")}</Copy>
      </Panel>
      <View style={layout.row}>
        <Action
          outline={kind !== "text"}
          selected={kind === "text"}
          label={t("search.textMode")}
          onPress={() => {
            setKind("text")
            setError(undefined)
          }}
        />
        <Action
          outline={kind !== "exact"}
          selected={kind === "exact"}
          label={t("search.skuMode")}
          onPress={() => {
            setKind("exact")
            setError(undefined)
          }}
        />
      </View>
      <Field
        label={t(kind === "exact" ? "product.sku" : "search.query")}
        value={query}
        maxLength={kind === "text" ? nameQueryInputLimit : 80}
        onChangeText={setQuery}
        autoCorrect={kind === "text"}
        autoCapitalize={kind === "exact" ? "characters" : "none"}
        returnKeyType="search"
        onSubmitEditing={submit}
        invalid={error === "common.queryInvalid"}
      />
      <Field
        label={t("search.max")}
        value={maximum}
        onChangeText={setMaximum}
        keyboardType="decimal-pad"
        maxLength={9}
        invalid={error === "common.priceInvalid"}
      />
      {error && <Note warning>{t(error)}</Note>}
      <Action label={t("search.action")} onPress={submit} />
      {site.role === "steward" && (
        <Action
          outline
          label={t("nav.add")}
          onPress={() => navigation.navigate("Create", { locationId })}
        />
      )}
    </View>
  )

  const catalogEmpty =
    result && !(result.hasActiveProducts ?? result.catalogVersion > 0)
  const summary = (
    <View style={layout.tight}>
      <Copy kind="heading">{t("search.results")}</Copy>
      {busy && <Loading />}
      {blockingError && (
        <>
          <Note warning>{t(blockingError)}</Note>
          <Action
            outline
            label={t("common.retry")}
            onPress={() => {
              void load()
            }}
          />
        </>
      )}
      {result && (
        <Copy kind="meta">
          {t("search.catalogRevision", { revision: result.catalogVersion })}
        </Copy>
      )}
      {result && result.products.length === 0 && (
        <Note>
          {t(catalogEmpty ? "search.emptyCatalog" : "search.noMatches")}
        </Note>
      )}
      {catalogEmpty && (
        <Copy kind="meta">
          {t(
            site.role === "steward"
              ? "search.emptySteward"
              : "search.emptyAssociate",
          )}
        </Copy>
      )}
      {result && result.products.length > 0 && (
        <Note>
          {result.products.length === 1
            ? t("search.one")
            : t(result.truncated ? "search.more" : "search.count", {
                count: result.products.length,
              })}
        </Note>
      )}
    </View>
  )

  const list = (
    <FlatList
      data={result?.products ?? []}
      keyExtractor={(item) => item.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={layout.grow}
      contentContainerStyle={[padding, layout.stack]}
      ListHeaderComponent={
        <View style={layout.stack}>
          {!split && controls}
          {summary}
        </View>
      }
      renderItem={({ item }) => (
        <ProductRow
          item={item}
          store={site.name}
          open={() =>
            navigation.navigate("Product", { locationId, productId: item.id })
          }
        />
      )}
    />
  )

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.paper,
        flexDirection: split ? "row" : "column",
      }}
    >
      {split && (
        <View style={{ width: Math.min(384, width * 0.42) }}>
          <Page>{controls}</Page>
        </View>
      )}
      {list}
    </View>
  )
}

export function ProductScreen({ route, navigation }: Screen<"Product">) {
  const { locationId, productId, saved } = route.params
  const { session, deny, expire } = useSession()
  const token = session?.token ?? ""
  const [detail, setDetail] = useState<{
    token: string
    locationId: string
    item: Product
  }>()
  const [error, setError] = useState<CopyKey>()
  const activeDetail = useRef<AbortController | null>(null)
  const site = session?.actor.locations.find((site) => site.id === locationId)
  const allowed = Boolean(site)
  const focused = useIsFocused()
  const item =
    detail?.token === token &&
    detail.locationId === locationId &&
    detail.item.id === productId
      ? detail.item
      : undefined
  const stock = focused ? currentStock(item?.stock) : undefined
  const validUntil = stock?.validUntil
  const hasStock = Boolean(stock)

  const loadDetail = useCallback(
    (clear = true) => {
      if (!allowed || !token) return
      activeDetail.current?.abort()
      const current = new AbortController()
      activeDetail.current = current
      if (clear) setDetail(undefined)
      setError(undefined)
      void api
        .detail(locationId, productId, token, current.signal)
        .then((data) => {
          if (!current.signal.aborted)
            setDetail({ token, locationId, item: data })
        })
        .catch((err: unknown) => {
          if (current.signal.aborted) return
          setDetail(undefined)
          if (err instanceof CatalogError && err.code === "unauthenticated")
            expire(token)
          else if (err instanceof CatalogError && err.code === "denied")
            deny(token, locationId)
          else setError(errorText(err))
        })
    },
    [allowed, deny, expire, locationId, productId, token],
  )
  useFocusEffect(
    useCallback(() => {
      loadDetail()
      const listener = AppState.addEventListener("change", (state) => {
        if (state === "active") loadDetail()
        else {
          activeDetail.current?.abort()
          setDetail(undefined)
        }
      })
      return () => {
        listener.remove()
        activeDetail.current?.abort()
      }
    }, [loadDetail]),
  )
  useEffect(() => {
    if (!validUntil) return
    const timer = setTimeout(
      () => {
        setDetail((current) =>
          current?.item.stock?.validUntil === validUntil
            ? { ...current, item: { ...current.item, stock: undefined } }
            : current,
        )
      },
      Math.max(0, Date.parse(validUntil) - Date.now() + 1),
    )
    return () => clearTimeout(timer)
  }, [validUntil])
  useEffect(() => {
    if (!hasStock) return
    const timer = setInterval(() => loadDetail(false), 15_000)
    return () => clearInterval(timer)
  }, [hasStock, loadDetail])

  if (!site)
    return (
      <Page>
        <Note warning>{t("common.denied")}</Note>
      </Page>
    )
  return (
    <Page>
      {!item && !error && <Loading />}
      {error && (
        <>
          <Note warning>{t(error)}</Note>
          <Action
            outline
            label={t("common.retry")}
            onPress={() => loadDetail()}
          />
        </>
      )}
      {item && (
        <>
          {saved && <Note>{t("product.saved")}</Note>}
          {item.archivedAt && <Note>{t("product.archived")}</Note>}
          <Panel accent>
            <Copy kind="meta">{site.name}</Copy>
            <Copy kind="meta">{item.sku}</Copy>
            <Copy kind="title">{item.name}</Copy>
            <Fact
              label={item.archivedAt ? "product.lastPrice" : "product.price"}
              value={price(item.priceMinor, item.currency)}
            />
          </Panel>
          <Panel>
            <Fact label="product.unit" value={item.unit} />
            <Fact
              label="product.aisleDetail"
              value={item.aisle ?? t("product.unrecorded")}
            />
            <Fact label="product.stock" value={availabilityText(stock)} />
            {stock && (
              <Fact
                label="product.stockEvidence"
                value={t("product.stockObserved", {
                  onHand: stock.onHand,
                  reserved: stock.reserved,
                  unit: stock.unit,
                  site: stock.siteId,
                  version: stock.version,
                  date: formatStockTime(stock.observedAt),
                })}
              />
            )}
            <Fact label="product.source" value={t("product.manual")} />
            <Fact label="product.updated" value={formatTime(item.updatedAt)} />
            {item.archivedAt && (
              <Fact
                label="product.archiveTime"
                value={formatTime(item.archivedAt)}
              />
            )}
          </Panel>
          {site.role === "steward" && !item.archivedAt && (
            <View style={layout.row}>
              <Action
                outline
                label={t("product.correct")}
                onPress={() =>
                  navigation.navigate("Create", { locationId, productId })
                }
              />
              <Action
                outline
                label={t("product.archive")}
                onPress={() =>
                  navigation.navigate("Create", {
                    locationId,
                    productId,
                    archive: true,
                  })
                }
              />
            </View>
          )}
        </>
      )}
    </Page>
  )
}

function Fact({ label, value }: { label: CopyKey; value: string }) {
  return (
    <View style={{ gap: 4 }}>
      <Copy kind="meta">{t(label)}</Copy>
      <Copy>{value}</Copy>
    </View>
  )
}
