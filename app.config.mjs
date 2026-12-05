import { readFileSync } from "node:fs"
import { publicFederation } from "./shared/federation.ts"
import { apiOrigin, selectProfile } from "./shared/profiles.mjs"

const profile = selectProfile(
  process.env.EXPO_PUBLIC_SHOPSENSE_PROFILE ?? "development",
)
if (!profile) throw new Error("Select a valid ShopSense build profile")
const dev = profile === "development"
const rehearsal = profile === "rehearsal"
const origins = {
  development: process.env.EXPO_PUBLIC_SHOPSENSE_DEVELOPMENT_ORIGIN,
  staging: process.env.EXPO_PUBLIC_SHOPSENSE_STAGING_ORIGIN,
  release: process.env.EXPO_PUBLIC_SHOPSENSE_RELEASE_ORIGIN,
  rehearsal: process.env.EXPO_PUBLIC_SHOPSENSE_REHEARSAL_ORIGIN,
}
if (!apiOrigin(profile, origins[profile]))
  throw new Error(`Configure a valid ShopSense API origin for ${profile}`)
if (
  !dev &&
  !rehearsal &&
  !publicFederation(
    profile,
    process.env.EXPO_PUBLIC_SHOPSENSE_AUTH_ISSUER,
    process.env.EXPO_PUBLIC_SHOPSENSE_AUTH_KEY,
    process.env.EXPO_PUBLIC_SHOPSENSE_AUTH_PROVIDERS,
  )
)
  throw new Error(
    "Configure the ShopSense workforce issuer and enabled providers",
  )
const stage = apiOrigin("staging", origins.staging)
if (stage && stage === apiOrigin("release", origins.release))
  throw new Error("Staging and release must use different origins")
const suffix = dev
  ? "dev"
  : rehearsal
    ? "rehearsal"
    : profile === "staging"
      ? "staging"
      : ""
const packageId =
  profile === "release"
    ? process.env.SHOPSENSE_RELEASE_PACKAGE
    : `com.shopsensemobile.app.${suffix}`
if (
  !packageId ||
  !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/.test(packageId) ||
  (profile === "release" && /\.(dev|staging|rehearsal)$/.test(packageId))
)
  throw new Error("Configure an owner-approved ShopSense release package")
const rawCode = dev ? "1" : process.env.SHOPSENSE_ANDROID_VERSION_CODE
const versionCode = Number(rawCode)
if (!rawCode || !/^[1-9]\d*$/.test(rawCode) || versionCode > 2_100_000_000)
  throw new Error("Configure the next ShopSense Android version code")
const rehearsalCa = process.env.SHOPSENSE_REHEARSAL_CA_FILE
if (rehearsal && !rehearsalCa)
  throw new Error("Configure the disposable rehearsal CA")
const scheme = suffix ? `shopsense-mobile-${suffix}` : "shopsense-mobile"
const content = JSON.parse(
  readFileSync(
    new URL("./public/shopsense.model.json", import.meta.url),
    "utf8",
  ),
)
const label = content.locales[content.defaultLocale]["app.name"]
const name = rehearsal ? `${label} Rehearsal` : label

export default {
  name,
  slug: "shopsense-mobile",
  version: "0.1.0",
  scheme,
  userInterfaceStyle: "automatic",
  updates: { enabled: false },
  icon: "./assets/icon.png",
  android: {
    package: packageId,
    versionCode,
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: "./assets/mark.png",
      backgroundColor: "#176047",
    },
    blockedPermissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
    ],
  },
  ios: {
    bundleIdentifier: packageId,
    buildNumber: String(versionCode),
    supportsTablet: true,
    ...(dev
      ? {
          infoPlist: {
            NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
          },
        }
      : {}),
  },
  plugins: [
    ...(dev ? [["expo-dev-client", { launchMode: "most-recent" }]] : []),
    [
      "expo-secure-store",
      { configureAndroidBackup: false, faceIDPermission: false },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/mark.png",
        imageWidth: 128,
        backgroundColor: "#176047",
      },
    ],
    [
      "./tools/android-privacy.mjs",
      { development: dev, rehearsalCa: rehearsal ? rehearsalCa : null },
    ],
  ],
}
