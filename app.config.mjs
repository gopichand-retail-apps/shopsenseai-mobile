import { readFileSync } from "node:fs"
import { apiOrigin, selectProfile } from "./shared/profiles.mjs"

const profile = selectProfile(
  process.env.EXPO_PUBLIC_SHOPSENSE_PROFILE ?? "development",
)
if (!profile) throw new Error("Select a valid ShopSense build profile")
const dev = profile === "development"
const origins = {
  development: process.env.EXPO_PUBLIC_SHOPSENSE_DEVELOPMENT_ORIGIN,
  staging: process.env.EXPO_PUBLIC_SHOPSENSE_STAGING_ORIGIN,
  release: process.env.EXPO_PUBLIC_SHOPSENSE_RELEASE_ORIGIN,
}
if (!apiOrigin(profile, origins[profile]))
  throw new Error(`Configure a valid ShopSense API origin for ${profile}`)
const stage = apiOrigin("staging", origins.staging)
if (stage && stage === apiOrigin("release", origins.release))
  throw new Error("Staging and release must use different origins")
const suffix = dev ? "dev" : profile === "staging" ? "staging" : ""
const packageId = suffix
  ? `com.shopsensemobile.app.${suffix}`
  : "com.shopsensemobile.app"
const scheme = suffix ? `shopsense-mobile-${suffix}` : "shopsense-mobile"
const content = JSON.parse(
  readFileSync(
    new URL("./public/shopsense.model.json", import.meta.url),
    "utf8",
  ),
)
const name = content.locales[content.defaultLocale]["app.name"]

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
    versionCode: 1,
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
    buildNumber: "1",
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
    ["./tools/android-privacy.mjs", { development: dev }],
  ],
}
