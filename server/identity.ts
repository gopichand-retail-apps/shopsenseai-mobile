import { randomBytes, randomUUID } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import {
  type Identity,
  identity,
  type Location,
  loginResponse,
} from "../shared/contracts.ts"
import { transaction } from "./database.ts"
import { ApiFailure } from "./errors.ts"

import {
  derivePassword,
  hash,
  sessionTtl,
  tokenHashFromHeader,
  verifyPassword,
} from "./session-crypto.ts"

function profile(db: DatabaseSync, staffId: string): Identity {
  const staff = db
    .prepare("SELECT id, username FROM staff WHERE id = ? AND active = 1")
    .get(staffId)
  if (!staff) throw new ApiFailure(401, "unauthenticated")
  const locations = db
    .prepare(`
    SELECT l.id, l.name, m.role FROM memberships m JOIN locations l
      ON l.id = m.location_id AND l.org_id = m.org_id
    WHERE m.staff_id = ? ORDER BY l.name, l.id LIMIT 50
  `)
    .all(staffId)
  return identity.parse({ ...staff, locations })
}

export async function login(
  db: DatabaseSync,
  credentials: { username: string; password: string },
) {
  const row = db
    .prepare(
      "SELECT id, salt, password_hash FROM staff WHERE username = ? AND active = 1",
    )
    .get(credentials.username)
  const valid = await verifyPassword(
    credentials.password,
    row?.salt,
    row?.password_hash,
  )
  if (!row || !valid) throw new ApiFailure(401, "unauthenticated")

  const staffId = String(row.id)
  const token = randomBytes(32).toString("hex")
  return transaction(db, () => {
    const now = Date.now()
    const verified = profile(db, staffId)
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now)
    db.prepare(`
      DELETE FROM sessions WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE staff_id = ?
        ORDER BY expires_at DESC, token_hash LIMIT -1 OFFSET 7
      )
    `).run(staffId)
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(
      hash(token),
      staffId,
      now + sessionTtl,
    )
    return loginResponse.parse({ ...verified, token })
  })
}

export function authenticate(
  db: DatabaseSync,
  authorization: string | undefined,
) {
  const tokenHash = tokenHashFromHeader(authorization)
  const session = db
    .prepare(`
    SELECT s.staff_id FROM sessions s JOIN staff u ON s.staff_id = u.id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
  `)
    .get(tokenHash, Date.now())
  if (!session) throw new ApiFailure(401, "unauthenticated")
  return { staffId: String(session.staff_id), tokenHash }
}

export function currentIdentity(db: DatabaseSync, staffId: string) {
  return profile(db, staffId)
}

export function logout(db: DatabaseSync, tokenHash: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash)
}

export function authorize(
  db: DatabaseSync,
  staffId: string,
  locationId: string,
  write = false,
) {
  const grant = db
    .prepare(`
    SELECT m.role, l.revision FROM memberships m
    JOIN locations l ON l.id = m.location_id AND l.org_id = m.org_id
    JOIN staff u ON u.id = m.staff_id AND u.org_id = m.org_id AND u.active = 1
    WHERE m.staff_id = ? AND l.id = ?
  `)
    .get(staffId, locationId)
  if (!grant || (write && grant.role !== "steward"))
    throw new ApiFailure(403, "denied")
  return Number(grant.revision)
}

type Enrollment = { username: string; password: string; role: Location["role"] }

export async function provision(
  db: DatabaseSync,
  account: Enrollment,
  target: { organization: string; location: string } | { locationId: string },
) {
  const salt = randomBytes(16).toString("hex")
  const digest = (await derivePassword(account.password, salt)).toString("hex")
  return transaction(db, () => {
    let locationId: string
    let orgId: string
    if ("locationId" in target) {
      locationId = target.locationId
      const existing = db
        .prepare("SELECT org_id FROM locations WHERE id = ?")
        .get(locationId)
      if (!existing) throw new ApiFailure(404, "missing")
      orgId = String(existing.org_id)
    } else {
      if (db.prepare("SELECT 1 FROM organizations LIMIT 1").get())
        throw new ApiFailure(409, "duplicate")
      orgId = randomUUID()
      locationId = randomUUID()
      db.prepare("INSERT INTO organizations VALUES (?, ?)").run(
        orgId,
        target.organization,
      )
      db.prepare(
        "INSERT INTO locations (id, org_id, name) VALUES (?, ?, ?)",
      ).run(locationId, orgId, target.location)
    }
    const staffId = randomUUID()
    db.prepare(
      "INSERT INTO staff (id, org_id, username, salt, password_hash) VALUES (?, ?, ?, ?, ?)",
    ).run(staffId, orgId, account.username, salt, digest)
    db.prepare("INSERT INTO memberships VALUES (?, ?, ?, ?)").run(
      orgId,
      staffId,
      locationId,
      account.role,
    )
    return { staffId, locationId }
  })
}
