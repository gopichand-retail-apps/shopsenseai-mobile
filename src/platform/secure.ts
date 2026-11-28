import * as SecureStore from "expo-secure-store"
import { usesLegacyVault, vaultNamespace } from "../profile"
import { pendingCatalog } from "./recovery"

const tokenKey = usesLegacyVault
  ? "shopsense.local.session"
  : `${vaultNamespace}.session`
const options = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
}

export const secure = {
  token: () => SecureStore.getItemAsync(tokenKey, options),
  saveToken: (token: string) =>
    SecureStore.setItemAsync(tokenKey, token, options),
  forgetToken: () => SecureStore.deleteItemAsync(tokenKey, options),
  pending: pendingCatalog(
    {
      read: (key) => SecureStore.getItemAsync(key, options),
      write: (key, value) => SecureStore.setItemAsync(key, value, options),
      remove: (key) => SecureStore.deleteItemAsync(key, options),
    },
    vaultNamespace,
    usesLegacyVault,
  ),
}
