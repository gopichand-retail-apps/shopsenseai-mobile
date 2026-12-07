export const identityProviders = [
  "google",
  "azure",
  "apple",
  "facebook",
] as const
export type IdentityProvider = (typeof identityProviders)[number]

export function issuerUrl(value: string | undefined) {
  return value && /^https:\/\/[a-z0-9-]+\.supabase\.co\/auth\/v1$/.test(value)
    ? value
    : undefined
}

export function publicFederation(
  profile: string | undefined,
  issuerInput: string | undefined,
  key: string | undefined,
  configured: string | undefined,
) {
  if (profile !== "staging" && profile !== "release") return undefined
  const issuer = issuerUrl(issuerInput)
  if (!issuer || !key || !/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key))
    return undefined
  const requested = configured?.split(",").map((value) => value.trim())
  const providers = identityProviders.filter((provider) =>
    requested?.includes(provider),
  )
  if (!providers.length || providers.length !== requested?.length)
    return undefined
  const suffix = profile === "staging" ? "-staging" : ""
  return {
    issuer,
    key,
    providers,
    redirect: `shopsense-mobile${suffix}://auth/callback`,
  }
}

export function oauthCode(callback: string, redirect: string) {
  try {
    const actual = new URL(callback)
    if (
      callback.split("?")[0] !== redirect ||
      actual.hash ||
      actual.searchParams.has("error") ||
      actual.searchParams.has("error_code")
    )
      return undefined
    const [code, ...duplicate] = actual.searchParams.getAll("code")
    if (duplicate.length || !code || code.length > 512) return undefined
    return code
  } catch {
    return undefined
  }
}

export function authorizationUrl(
  issuer: string,
  provider: IdentityProvider,
  redirect: string,
  challenge: string,
) {
  const url = new URL(`${issuer}/authorize`)
  url.searchParams.set("provider", provider)
  url.searchParams.set("redirect_to", redirect)
  url.searchParams.set("code_challenge", challenge)
  url.searchParams.set("code_challenge_method", "s256")
  if (provider === "azure") url.searchParams.set("scopes", "email")
  return url.href
}
