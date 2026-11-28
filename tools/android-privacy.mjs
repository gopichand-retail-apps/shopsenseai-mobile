import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} from "expo/config-plugins"

export default function withPrivateBackup(config, { development }) {
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults)
    app.$["android:allowBackup"] = "false"
    app.$["android:fullBackupContent"] = "@xml/shopsense_backup"
    app.$["android:dataExtractionRules"] = "@xml/shopsense_extraction"
    app.$["android:usesCleartextTraffic"] = "false"
    app.$["android:networkSecurityConfig"] = "@xml/shopsense_network"
    return mod
  })
  config = withAppBuildGradle(config, (mod) => {
    const template =
      /(release\s*\{[^}]*?)\bsigningConfig signingConfigs\.debug\r?\n/
    const unsigned = "// ShopSense release is unsigned until owner signing."
    const source = mod.modResults.contents
    if (template.test(source))
      mod.modResults.contents = source.replace(template, `$1${unsigned}\n`)
    else if (!source.includes(unsigned))
      throw new Error("Review Expo release signing template")
    return mod
  })
  return withDangerousMod(config, [
    "android",
    (mod) => {
      const dir = join(
        mod.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      )
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, "shopsense_network.xml"),
        '<network-security-config><base-config cleartextTrafficPermitted="false" />' +
          (development
            ? '<domain-config cleartextTrafficPermitted="true"><domain>127.0.0.1</domain></domain-config>'
            : "") +
          "</network-security-config>",
      )
      const exclusions = [
        "root",
        "file",
        "database",
        "sharedpref",
        "external",
        "device_root",
        "device_file",
        "device_database",
        "device_sharedpref",
      ]
        .map((domain) => `<exclude domain="${domain}" path="." />`)
        .join("")
      writeFileSync(
        join(dir, "shopsense_backup.xml"),
        `<full-backup-content>${exclusions}</full-backup-content>`,
      )
      writeFileSync(
        join(dir, "shopsense_extraction.xml"),
        "<data-extraction-rules><cloud-backup>" +
          exclusions +
          "</cloud-backup><device-transfer>" +
          exclusions +
          "</device-transfer></data-extraction-rules>",
      )
      return mod
    },
  ])
}
