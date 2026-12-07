import { fetch } from "expo/fetch"
import {
  CryptoDigestAlgorithm,
  CryptoEncoding,
  digestStringAsync,
  getRandomBytesAsync,
} from "expo-crypto"
import { z } from "zod"
import {
  authorizationUrl,
  type IdentityProvider,
  oauthCode,
} from "../../shared/federation"
import { federation } from "../profile"
import { CatalogError } from "../transport"
import { secure } from "./secure"

const tokens = z.object({
  access_token: z.string().min(1).max(6000),
  refresh_token: z.string().min(1).max(512),
  expires_at: z.number().int().positive(),
})
type Tokens = z.infer<typeof tokens>
let active: Tokens | undefined
let queue = Promise.resolve<unknown>(undefined)

function serialize<T>(action: () => Promise<T>) {
  const result = queue.then(action, action)
  queue = result.catch(() => undefined)
  return result
}

async function issuerRequest(path: string, data?: unknown, bearer?: string) {
  if (!federation) throw new CatalogError("failed")
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6_000)
  try {
    const response = await fetch(federation.issuer + path, {
      method: "POST",
      headers: {
        apikey: federation.key,
        "Content-Type": "application/json",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
      credentials: "omit",
      redirect: "error",
      signal: controller.signal,
    })
    if (response.status === 429) throw new CatalogError("rate")
    if ([400, 401, 403, 422].includes(response.status))
      throw new CatalogError("unauthenticated")
    if (!response.ok) throw new CatalogError("failed")
    return bearer ? undefined : tokens.parse(await response.json())
  } catch (error) {
    throw error instanceof CatalogError ? error : new CatalogError("network")
  } finally {
    clearTimeout(timer)
  }
}

export const workforce = {
  async signIn(provider: IdentityProvider) {
    if (!federation?.providers.includes(provider))
      throw new CatalogError("denied")
    const bytes = await getRandomBytesAsync(32)
    const verifier = Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("")
    const digest = await digestStringAsync(
      CryptoDigestAlgorithm.SHA256,
      verifier,
      {
        encoding: CryptoEncoding.BASE64,
      },
    )
    const challenge = digest
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")
    const { openAuthSessionAsync } = await import("expo-web-browser")
    const result = await openAuthSessionAsync(
      authorizationUrl(
        federation.issuer,
        provider,
        federation.redirect,
        challenge,
      ),
      federation.redirect,
    )
    if (result.type !== "success") return undefined
    const code = oauthCode(result.url, federation.redirect)
    if (!code) throw new CatalogError("unauthenticated")
    return issuerRequest("/token?grant_type=pkce", {
      auth_code: code,
      code_verifier: verifier,
    })
  },
  accept: (session: Tokens) =>
    serialize(async () => {
      await secure.saveRefresh(session.refresh_token)
      active = session
    }),
  access: () =>
    serialize(async () => {
      if (active && active.expires_at * 1000 > Date.now() + 30_000)
        return active
      const refresh = await secure.refresh()
      if (!refresh) return undefined
      const renewed = await issuerRequest("/token?grant_type=refresh_token", {
        refresh_token: refresh,
      })
      if (!renewed) throw new CatalogError("failed")
      await secure.saveRefresh(renewed.refresh_token)
      active = renewed
      return renewed
    }),
  revoke: (token: string) =>
    issuerRequest("/logout?scope=local", undefined, token),
  forget: () =>
    serialize(async () => {
      active = undefined
      await secure.forgetRefresh()
    }),
}
