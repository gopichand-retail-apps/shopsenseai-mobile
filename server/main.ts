import { localFile, openDatabase } from "./database.ts"
import { createApi } from "./http.ts"

const db = openDatabase(localFile)
const server = createApi(db)
server.once("error", (err: NodeJS.ErrnoException) => {
  console.error(JSON.stringify({ outcome: "listen_failed", code: err.code }))
  db.close()
  process.exitCode = 1
})
server.listen(5771, "127.0.0.1", () =>
  console.log("ShopSense AI local API ready on 127.0.0.1:5771"),
)

function stop() {
  server.close(() => db.close())
}

process.once("SIGINT", stop)
process.once("SIGTERM", stop)
