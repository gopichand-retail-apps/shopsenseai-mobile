import { createContext, useContext } from "react"
import type { Identity } from "../shared/contracts"

export type Session = { actor: Identity; token: string }

type Context = {
  session: Session | null
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  expire: (token: string) => void
  canWrite: (token: string, locationId: string) => boolean
}
export const SessionContext = createContext<Context | null>(null)

export function useSession() {
  const context = useContext(SessionContext)
  if (!context) throw new Error("Session provider unavailable")
  return context
}
