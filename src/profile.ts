import {
  apiOrigin,
  developmentOrigin,
  selectProfile,
} from "../shared/profiles.mjs"

const configured =
  process.env.EXPO_PUBLIC_SHOPSENSE_PROFILE ??
  (__DEV__ ? "development" : undefined)
export const profile = selectProfile(configured)
const origins = {
  development: process.env.EXPO_PUBLIC_SHOPSENSE_DEVELOPMENT_ORIGIN,
  staging: process.env.EXPO_PUBLIC_SHOPSENSE_STAGING_ORIGIN,
  release: process.env.EXPO_PUBLIC_SHOPSENSE_RELEASE_ORIGIN,
  rehearsal: process.env.EXPO_PUBLIC_SHOPSENSE_REHEARSAL_ORIGIN,
}
const selectedOrigin = profile
  ? apiOrigin(profile, origins[profile])
  : undefined
export const origin =
  !__DEV__ && profile === "development" ? undefined : selectedOrigin

export const usesLegacyVault =
  profile === "development" && origin === developmentOrigin
export const vaultNamespace = `shopsense.v2.${profile ?? "disabled"}.${(origin ?? "disabled").replace(/[:/]/g, "_")}`
