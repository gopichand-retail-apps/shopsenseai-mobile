import { fetch } from "expo/fetch"
import { origin } from "./profile"
import { catalogClient } from "./transport"

export { CatalogError } from "./transport"
export const api = catalogClient(origin, fetch)
