import { type CatalogCommand, catalogCommand } from "../../shared/contracts.ts"

type Vault = {
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
  remove: (key: string) => Promise<void>
}

export function pendingCatalog(
  vault: Vault,
  namespace: string,
  legacy = false,
) {
  const queued = new Map<string, Promise<unknown>>()

  function exclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
    const next = (queued.get(key) ?? Promise.resolve()).then(action, action)
    queued.set(key, next)
    return next.finally(() => {
      if (queued.get(key) === next) queued.delete(key)
    })
  }

  return (subject: string, site: string) => {
    const suffix = `pending.${subject}.${site}`
    const key = `${namespace}.${suffix}`
    const oldKey = `shopsense.local.${suffix}`

    async function load() {
      const stored = await vault.read(key)
      const current =
        stored === null ? null : catalogCommand.parse(JSON.parse(stored))
      if (legacy) {
        const old = await vault.read(oldKey)
        if (old !== null) {
          const command = catalogCommand.parse(JSON.parse(old))
          if (current && current.operationId !== command.operationId)
            return current
          // Seal the new copy before removing the old one. Either interruption is recoverable.
          if (!current) await vault.write(key, JSON.stringify(command))
          await vault.remove(oldKey)
          return current ?? command
        }
      }
      return current
    }

    return {
      load: () => exclusive(key, load),
      reserve: (proposal: CatalogCommand) =>
        exclusive(key, async () => {
          const existing = await load()
          if (existing) return existing
          await vault.write(key, JSON.stringify(proposal))
          return proposal
        }),
      finish: (operationId: string) =>
        exclusive(key, async () => {
          const existing = await load()
          if (existing?.operationId === operationId) await vault.remove(key)
        }),
    }
  }
}
