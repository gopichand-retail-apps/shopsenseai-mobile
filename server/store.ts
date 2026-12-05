import type {
  CatalogCommand,
  Identity,
  Product,
  SearchInput,
  SearchResult,
} from "../shared/contracts.ts"
import type { mutateCatalog } from "./catalog.ts"

type MaybePromise<T> = T | Promise<T>
type Header = string | undefined
export type Credentials = { username: string; password: string }

export interface CatalogStore {
  health(): MaybePromise<void>
  login(credentials: Credentials): Promise<Identity & { token: string }>
  identity(header: Header): MaybePromise<Identity>
  logout(header: Header): MaybePromise<void>
  search(
    header: Header,
    locationId: string,
    input: SearchInput,
  ): MaybePromise<SearchResult>
  detail(header: Header, locationId: string, id: string): MaybePromise<Product>
  mutate(
    header: Header,
    locationId: string,
    command: CatalogCommand,
  ): MaybePromise<ReturnType<typeof mutateCatalog>>
}
