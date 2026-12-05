import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose"
import { z } from "zod"
import { ApiFailure } from "./errors.ts"

export type FederatedActor = {
  issuer: string
  subject: string
  expiresAt: number
}

export function verifyFederation(
  issuer: string,
  keys: JWTVerifyGetKey = createRemoteJWKSet(
    new URL(`${issuer}/.well-known/jwks.json`),
    { timeoutDuration: 2_500, cacheMaxAge: 300_000 },
  ),
) {
  return async (header: string | undefined): Promise<FederatedActor> => {
    const token = /^Bearer ([A-Za-z0-9._-]{1,6000})$/.exec(header ?? "")?.[1]
    if (!token) throw new ApiFailure(401, "unauthenticated")
    try {
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ["ES256", "RS256"],
        issuer,
        audience: "authenticated",
        requiredClaims: ["sub", "exp", "iat"],
        maxTokenAge: 900,
      })
      const subject = z.uuid().parse(payload.sub)
      if (
        payload.role !== "authenticated" ||
        payload.is_anonymous !== false ||
        payload.workforce_verified !== true ||
        Number(payload.exp) - Number(payload.iat) > 900
      )
        throw new ApiFailure(401, "unauthenticated")
      return { issuer, subject, expiresAt: Number(payload.exp) * 1000 }
    } catch (error) {
      if (
        error instanceof Error &&
        ["ERR_JWKS_TIMEOUT", "ERR_JOSE_GENERIC", "ERR_JWKS_INVALID"].includes(
          "code" in error ? String(error.code) : "",
        )
      )
        throw new ApiFailure(503, "failed")
      throw new ApiFailure(401, "unauthenticated")
    }
  }
}

export type VerifyFederation = ReturnType<typeof verifyFederation>
