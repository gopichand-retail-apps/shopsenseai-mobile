import { z } from "zod"
import {
  apiError,
  type Creation,
  created,
  type ErrorCode,
  identity,
  loginResponse,
  type ProductChange,
  product,
  type SaveRejection,
  type SearchInput,
  saveRejection,
  searchResponse,
} from "../shared/contracts.ts"

export class CatalogError extends Error {
  constructor(code: ErrorCode | "network", rejection?: SaveRejection) {
    super(code)
    this.code = code
    this.rejection = rejection
  }

  readonly code: ErrorCode | "network"
  readonly rejection?: SaveRejection
}

type Options = {
  token?: string
  data?: unknown
  method?: "DELETE" | "PATCH"
  signal?: AbortSignal
}

const statuses: Record<ErrorCode, readonly number[]> = {
  invalid: [400, 413, 415],
  unauthenticated: [401],
  denied: [403],
  missing: [404],
  duplicate: [409],
  changed: [409],
  stale: [409],
  rate: [429],
  failed: [503],
}

export function catalogClient(
  root: string | undefined,
  transport: typeof fetch,
) {
  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: Options = {},
  ) {
    if (!root) throw new CatalogError("network")
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (options.signal?.aborted) abort()
    options.signal?.addEventListener("abort", abort, { once: true })
    const deadline = setTimeout(abort, 6_000)
    try {
      const response = await transport(root + path, {
        method: options.method ?? (options.data === undefined ? "GET" : "POST"),
        headers: {
          ...(options.token
            ? { Authorization: `Bearer ${options.token}` }
            : {}),
          ...(options.data !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body:
          options.data === undefined ? undefined : JSON.stringify(options.data),
        signal: controller.signal,
        credentials: "omit",
        redirect: "error",
      })
      if (response.status === 429) throw new CatalogError("rate")
      const body: unknown = await response.json()
      if (!response.ok) {
        const failure = apiError.safeParse(body)
        if (
          !failure.success ||
          !statuses[failure.data.code].includes(response.status)
        )
          throw new CatalogError("failed")
        const rejected = saveRejection.safeParse(failure.data.code)
        throw new CatalogError(
          failure.data.code,
          rejected.success &&
            (failure.data.saveRejected || response.status === 409)
            ? rejected.data
            : undefined,
        )
      }
      const parsed = schema.safeParse(body)
      if (!parsed.success) throw new CatalogError("failed")
      return parsed.data
    } catch (err) {
      throw err instanceof CatalogError ? err : new CatalogError("network")
    } finally {
      clearTimeout(deadline)
      options.signal?.removeEventListener("abort", abort)
    }
  }

  return {
    login: (data: { username: string; password: string }) =>
      request("/v1/sessions", loginResponse, { data }),
    me: (token: string, signal?: AbortSignal) =>
      request("/v1/me", identity, { token, signal }),
    logout: (token: string) =>
      request("/v1/sessions/current", z.object({ revoked: z.literal(true) }), {
        method: "DELETE",
        token,
      }),
    search: (
      locationId: string,
      token: string,
      data: SearchInput,
      signal?: AbortSignal,
    ) =>
      request(`/v1/locations/${locationId}/search`, searchResponse, {
        token,
        data,
        signal,
      }),
    detail: (
      locationId: string,
      productId: string,
      token: string,
      signal?: AbortSignal,
    ) =>
      request(`/v1/locations/${locationId}/products/${productId}`, product, {
        token,
        signal,
      }),
    create: (
      locationId: string,
      token: string,
      data: Creation,
      signal?: AbortSignal,
    ) =>
      request(`/v1/locations/${locationId}/products`, created, {
        token,
        data,
        signal,
      }),
    change: (
      locationId: string,
      token: string,
      data: ProductChange,
      signal?: AbortSignal,
    ) =>
      request(
        `/v1/locations/${locationId}/products/${data.productId}`,
        created,
        {
          method: "PATCH",
          token,
          data,
          signal,
        },
      ),
  }
}
