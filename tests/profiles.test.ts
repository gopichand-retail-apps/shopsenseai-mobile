import assert from "node:assert/strict"
import { test } from "node:test"
import { apiOrigin, selectProfile } from "../shared/profiles.mjs"

test("profiles validate an exact origin and constrain development to loopback", () => {
  assert.equal(selectProfile("production"), undefined)
  assert.equal(selectProfile("staging"), "staging")
  assert.equal(apiOrigin("development", undefined), "http://127.0.0.1:5771")
  assert.equal(
    apiOrigin("development", "http://127.0.0.1:4000/"),
    "http://127.0.0.1:4000",
  )
  assert.equal(apiOrigin("development", "http://127.0.0.1:65536"), undefined)
  assert.equal(apiOrigin("development", "http://192.168.1.1:5771"), undefined)
  assert.equal(
    apiOrigin("staging", "https://Stage.Shopsense.example.com/"),
    "https://stage.shopsense.example.com",
  )
  assert.equal(
    apiOrigin("release", "https://release.shopsense.example.com"),
    "https://release.shopsense.example.com",
  )
  for (const origin of [
    undefined,
    "http://release.shopsense.example.com",
    "https://release.shopsense.example.com/path",
    "https://release.shopsense.example.com?query=true",
    "https://release.shopsense.example.com#hash",
    "https://release.shopsense.example.com:8443",
    "https://someone@release.shopsense.example.com",
    "https://127.0.0.1",
    "https://local.internal",
    "https://localhost",
    "https://[::1]",
    "https://bad..example.com",
    "https://-invalid.example.com",
  ])
    assert.equal(apiOrigin("release", origin), undefined, origin)
})
