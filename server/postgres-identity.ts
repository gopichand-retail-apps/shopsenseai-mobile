import { randomBytes } from "node:crypto"
import type { Pool, PoolClient } from "pg"
import { identity, loginResponse } from "../shared/contracts.ts"
import { ApiFailure } from "./errors.ts"
import type { FederatedActor } from "./federated-identity.ts"
import {
  hash,
  sessionTtl,
  tokenHashFromHeader,
  verifyPassword,
} from "./session-crypto.ts"
import type { Credentials } from "./store.ts"

export async function inTransaction<T>(
  pool: Pool,
  mode: "read" | "write",
  action: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect()
  let invalid = false
  try {
    await client.query(
      mode === "read"
        ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"
        : "BEGIN",
    )
    const value = await action(client)
    await client.query("COMMIT")
    return value
  } catch (error) {
    try {
      await client.query("ROLLBACK")
    } catch {
      invalid = true
    }
    throw error
  } finally {
    client.release(invalid)
  }
}

export async function sessionStaff(
  client: PoolClient,
  header: string | undefined,
) {
  const tokenHash = tokenHashFromHeader(header)
  const {
    rows: [staff],
  } = await client.query<{ id: string }>(
    `
    SELECT u.id FROM shopsense_catalog.sessions s JOIN shopsense_catalog.staff u ON u.id = s.staff_id
    WHERE token_hash = $1 AND expires_at > $2 AND u.active = 1
  `,
    [tokenHash, Date.now()],
  )
  if (!staff) throw new ApiFailure(401, "unauthenticated")
  return staff.id
}

export async function workforceStaff(
  client: PoolClient,
  actor: FederatedActor,
) {
  const {
    rows: [staff],
  } = await client.query<{ id: string }>(
    `SELECT st.id FROM shopsense_catalog.workforce_identities i
     JOIN shopsense_catalog.staff st ON st.id = i.staff_id AND st.active = 1
     WHERE i.issuer = $1 AND i.subject = $2 AND i.revoked_at IS NULL`,
    [actor.issuer, actor.subject],
  )
  if (!staff) throw new ApiFailure(401, "unauthenticated")
  return staff.id
}

export async function staffIdentity(client: PoolClient, staffId: string) {
  const {
    rows: [staff],
  } = await client.query(
    `
    SELECT id, username FROM shopsense_catalog.staff WHERE id = $1 AND active = 1
  `,
    [staffId],
  )
  if (!staff) throw new ApiFailure(401, "unauthenticated")
  const { rows: locations } = await client.query(
    `
    SELECT l.id, l.name, m.role FROM shopsense_catalog.memberships m
    JOIN shopsense_catalog.locations l ON l.id = m.location_id AND l.org_id = m.org_id
    WHERE m.staff_id = $1 ORDER BY l.name COLLATE "C", l.id LIMIT 50
  `,
    [staffId],
  )
  return identity.parse({ ...staff, locations })
}

export function postgresIdentity(pool: Pool) {
  return {
    login: (credentials: Credentials) => signIn(pool, credentials),
    identity: (header: string | undefined) =>
      inTransaction(pool, "read", async (client) =>
        staffIdentity(client, await sessionStaff(client, header)),
      ),
    async logout(header: string | undefined) {
      const { rowCount } = await pool.query(
        `
        DELETE FROM shopsense_catalog.sessions s USING shopsense_catalog.staff u
        WHERE s.token_hash = $1 AND s.expires_at > $2 AND s.staff_id = u.id AND u.active = 1
      `,
        [tokenHashFromHeader(header), Date.now()],
      )
      if (rowCount !== 1) throw new ApiFailure(401, "unauthenticated")
    },
  }
}

type LoginRow = { id: string; salt: string; password_hash: string }

async function signIn(pool: Pool, credentials: Credentials) {
  const {
    rows: [staff],
  } = await pool.query<LoginRow>(
    `
    SELECT id, salt, password_hash FROM shopsense_catalog.staff WHERE username = $1 AND active = 1
  `,
    [credentials.username],
  )
  const valid = await verifyPassword(
    credentials.password,
    staff?.salt,
    staff?.password_hash,
  )
  if (!staff || !valid) throw new ApiFailure(401, "unauthenticated")

  return inTransaction(pool, "write", async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [staff.id],
    )
    const { rowCount } = await client.query(
      `
      SELECT 1 FROM shopsense_catalog.staff
      WHERE id = $1 AND active = 1 AND salt = $2 AND password_hash = $3
    `,
      [staff.id, staff.salt, staff.password_hash],
    )
    if (rowCount !== 1) throw new ApiFailure(401, "unauthenticated")
    const verified = await staffIdentity(client, staff.id)
    const token = randomBytes(32).toString("hex")
    const now = Date.now()
    await client.query(
      `
      DELETE FROM shopsense_catalog.sessions WHERE staff_id = $1 AND
        (expires_at <= $2 OR token_hash IN (
          SELECT token_hash FROM shopsense_catalog.sessions WHERE staff_id = $1 AND expires_at > $2
          ORDER BY expires_at DESC, token_hash OFFSET 7
        ))
    `,
      [staff.id, now],
    )
    await client.query(
      `
      INSERT INTO shopsense_catalog.sessions (token_hash, staff_id, expires_at) VALUES ($1, $2, $3)
    `,
      [hash(token), staff.id, now + sessionTtl],
    )
    return loginResponse.parse({ ...verified, token })
  })
}
