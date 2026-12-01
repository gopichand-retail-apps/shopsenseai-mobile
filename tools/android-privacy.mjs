import { copyFileSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  AndroidConfig,
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
} from "expo/config-plugins"

export default function withPrivateBackup(
  config,
  { development, rehearsalCa },
) {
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
    const marker = "// ShopSense release signing"
    const signing = development
      ? `${marker} disabled for this profile`
      : `${marker}
            def releaseSecrets = ["SHOPSENSE_KEYSTORE", "SHOPSENSE_STORE_PASSWORD", "SHOPSENSE_KEY_ALIAS", "SHOPSENSE_KEY_PASSWORD"]
                .collectEntries { name -> [(name): providers.environmentVariable(name).orNull] }
            if (releaseSecrets.values().any { !it } || !file(releaseSecrets.SHOPSENSE_KEYSTORE).isFile()) {
                throw new GradleException("Set the four ShopSense signing settings in protected build storage.")
            }
            signingConfig signingConfigs.create("shopsenseRelease") {
                storeFile file(releaseSecrets.SHOPSENSE_KEYSTORE)
                storePassword releaseSecrets.SHOPSENSE_STORE_PASSWORD
                keyAlias releaseSecrets.SHOPSENSE_KEY_ALIAS
                keyPassword releaseSecrets.SHOPSENSE_KEY_PASSWORD
            }`
    const source = mod.modResults.contents
    if (template.test(source))
      mod.modResults.contents = source.replace(
        template,
        (_, start) => `${start}${signing}\n`,
      )
    else if (!source.includes(marker))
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
      if (rehearsalCa) {
        const raw = join(dir, "..", "raw")
        mkdirSync(raw, { recursive: true })
        copyFileSync(rehearsalCa, join(raw, "shopsense_rehearsal_ca.pem"))
      }
      writeFileSync(
        join(dir, "shopsense_network.xml"),
        '<network-security-config><base-config cleartextTrafficPermitted="false" />' +
          (development
            ? '<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config>'
            : "") +
          (rehearsalCa
            ? '<domain-config><domain includeSubdomains="false">10.0.2.2</domain><trust-anchors><certificates src="@raw/shopsense_rehearsal_ca" /></trust-anchors></domain-config>'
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
