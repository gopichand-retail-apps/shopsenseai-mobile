import type { NativeStackScreenProps } from "@react-navigation/native-stack"

export type Routes = {
  SignIn: undefined
  Locations: undefined
  Search: { locationId: string }
  Product: { locationId: string; productId: string; saved?: boolean }
  Create: { locationId: string; productId?: string; archive?: boolean }
}

export type Screen<Name extends keyof Routes> = NativeStackScreenProps<
  Routes,
  Name
>
