import { randomBytes } from "node:crypto"
import { z } from "zod"
import { localFile, openDatabase } from "../server/database.ts"
import { provision } from "../server/identity.ts"
import { role, username } from "../shared/contracts.ts"

const operator = z.discriminatedUnion("command", [
  z.object({
    command: z.literal("bootstrap"),
    login: username,
    organization: z.string().trim().min(1).max(80),
    location: z.string().trim().min(1).max(80),
  }),
  z.object({
    command: z.literal("add"),
    login: username,
    locationId: z.uuid(),
    role,
  }),
])
const [, , command, login, a, b] = process.argv
const input = operator.safeParse(
  command === "bootstrap"
    ? { command, login, organization: a, location: b }
    : { command, login, locationId: a, role: b },
)
if (!input.success) {
  console.error(
    "Usage: npm run enroll -- bootstrap <username> <business> <location> | add <username> <location-id> <role>",
  )
  process.exitCode = 1
} else {
  const data = input.data
  const db = openDatabase(localFile)
  try {
    const password = randomBytes(18).toString("hex")
    const account = {
      username: data.login,
      password,
      role: data.command === "bootstrap" ? ("steward" as const) : data.role,
    }
    const result = await provision(db, account, data)
    console.log(
      JSON.stringify({
        username: account.username,
        password,
        locationId: result.locationId,
      }),
    )
  } catch {
    console.error(
      "Enrollment failed. Check the command, location and existing accounts.",
    )
    process.exitCode = 1
  } finally {
    db.close()
  }
}
