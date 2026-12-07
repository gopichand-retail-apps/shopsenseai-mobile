import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { test } from "node:test"
import { generateKeyPair, type JWTPayload, SignJWT } from "jose"
import { verifyFederation } from "../server/federated-identity.ts"
import {
  authorizationUrl,
  identityProviders,
  oauthCode,
  publicFederation,
} from "../shared/federation.ts"

const issuer = "https://synthetic-workforce.supabase.co/auth/v1"

test("workforce provider allowlist and exact PKCE callback", () => {
  const key = "sb_publishable_synthetic_public_fixture"
  assert.equal(
    publicFederation("development", issuer, key, "google"),
    undefined,
  )
  assert.equal(publicFederation("release", undefined, key, "google"), undefined)
  assert.equal(
    publicFederation("release", issuer, "sb_secret_fixture", "google"),
    undefined,
  )
  assert.equal(publicFederation("release", issuer, key, "microsoft"), undefined)
  assert.equal(
    publicFederation("release", issuer, key, "apple,apple"),
    undefined,
  )
  const config = publicFederation(
    "release",
    issuer,
    key,
    identityProviders.join(","),
  )
  assert.ok(config)
  for (const provider of config.providers) {
    const url: URL = new URL(
      authorizationUrl(issuer, provider, config.redirect, "test-challenge"),
    )
    assert.equal(`${url.origin}${url.pathname}`, `${issuer}/authorize`)
    assert.equal(url.searchParams.get("provider"), provider)
    assert.equal(url.searchParams.get("code_challenge_method"), "s256")
    assert.equal(url.searchParams.get("code_challenge"), "test-challenge")
    assert.equal(
      url.searchParams.get("scopes"),
      provider === "azure" ? "email" : null,
    )
    assert.equal(url.searchParams.get("redirect_to"), config.redirect)
    assert.equal(
      oauthCode(`${config.redirect}?code=one-use-code`, config.redirect),
      "one-use-code",
    )
    for (const callback of [
      config.redirect,
      `${config.redirect}?error=access_denied&code=ignored`,
      `${config.redirect}?code=one&code=two`,
      `${config.redirect}#access_token=ignored`,
      "shopsense-mobile-staging://auth/callback?code=wrong-environment",
    ])
      assert.equal(oauthCode(callback, config.redirect), undefined)
  }
})

test("JWT authentication requires an asymmetric signature, exact issuer, audience, lifetime and subject", async () => {
  const keys = await generateKeyPair("ES256")
  const other = await generateKeyPair("ES256")
  const verify = verifyFederation(issuer, async () => keys.publicKey)
  const now = Math.floor(Date.now() / 1000)
  const subject = randomUUID()
  const base = {
    iss: issuer,
    sub: subject,
    aud: "authenticated",
    iat: now,
    exp: now + 180,
    role: "authenticated",
    is_anonymous: false,
    workforce_verified: true,
  }
  const sign = (claims: JWTPayload = base, key = keys.privateKey) =>
    new SignJWT(claims).setProtectedHeader({ alg: "ES256" }).sign(key)
  assert.deepEqual(await verify(`Bearer ${await sign()}`), {
    issuer,
    subject,
    expiresAt: base.exp * 1000,
  })
  for (const claims of [
    { ...base, iss: `${issuer}/other` },
    { ...base, sub: "untrusted-email" },
    { ...base, aud: "anon" },
    { ...base, iat: now - 120, exp: now - 10 },
    { ...base, exp: now + 3600 },
    { ...base, role: "service_role" },
    { ...base, is_anonymous: true },
    { ...base, workforce_verified: false },
  ])
    await assert.rejects(verify(`Bearer ${await sign(claims)}`), {
      status: 401,
    })
  await assert.rejects(verify(`Bearer ${await sign(base, other.privateKey)}`), {
    status: 401,
  })
  await assert.rejects(verify(undefined), { status: 401 })
})
