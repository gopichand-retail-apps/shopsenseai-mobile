import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto"
import { ApiFailure } from "./errors.ts"

export const sessionTtl = 8 * 60 * 60 * 1000
const tokenPattern = /^Bearer ([a-f0-9]{64})$/
const dummySalt = randomBytes(16).toString("hex")

export function hash(token: string) {
  return createHash("sha256").update(token).digest("hex")
}

export function tokenHashFromHeader(authorization: string | undefined) {
  const token = tokenPattern.exec(authorization ?? "")?.[1]
  if (!token) throw new ApiFailure(401, "unauthenticated")
  return hash(token)
}

export function derivePassword(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(
      password,
      salt,
      64,
      { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, derived) => (error ? reject(error) : resolve(derived)),
    )
  })
}

export async function verifyPassword(
  password: string,
  salt: unknown,
  digest: unknown,
) {
  const candidate = await derivePassword(
    password,
    typeof salt === "string" ? salt : dummySalt,
  )
  const validDigest =
    typeof digest === "string" && /^[a-f0-9]{128}$/.test(digest)
  const expected = validDigest ? Buffer.from(digest, "hex") : Buffer.alloc(64)
  return timingSafeEqual(candidate, expected) && validDigest
}
