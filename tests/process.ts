import { fork } from "node:child_process"
import { once } from "node:events"

export async function launchApiProcess(path: string) {
  const child = fork(
    new URL("./fixtures/api-process.ts", import.meta.url),
    [path],
    { execArgv: [] },
  )
  try {
    const port = await new Promise<number>((resolve, reject) => {
      child.once("error", reject)
      child.once("exit", (code) =>
        reject(new Error(`Test API child exited with code ${code}`)),
      )
      child.once("message", (message: unknown) => {
        if (
          message &&
          typeof message === "object" &&
          "port" in message &&
          typeof message.port === "number"
        ) {
          resolve(message.port)
        } else {
          reject(new Error("Invalid test API startup message"))
        }
      })
    })
    return {
      root: `http://127.0.0.1:${port}`,
      close: async () => {
        if (!child.connected) return
        const exit = once(child, "exit")
        child.disconnect()
        const [code] = await exit
        if (code !== 0)
          throw new Error(`Test API child exited with code ${code}`)
      },
    }
  } catch (error) {
    if (child.connected) child.disconnect()
    throw error
  }
}
