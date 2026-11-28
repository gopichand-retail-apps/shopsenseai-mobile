import type { AddressInfo } from "node:net"
import { openDatabase } from "../../server/database.ts"
import { createApi } from "../../server/http.ts"

const path = process.argv[2]
if (!path || !process.send)
  throw new Error("Isolated API child requires IPC and a test database")
const db = openDatabase(path)
const server = createApi(db)
process.once("disconnect", () => server.close(() => db.close()))
server.listen(0, "127.0.0.1", () => {
  process.send?.({ port: (server.address() as AddressInfo).port })
})
