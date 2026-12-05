# Local native build

Use Node 24.15.0, npm 11.12.1, JDK 17, Android SDK/Build Tools 37, NDK 27.1.12297006 and CMake 3.31.6 on Windows. Package versions are in the npm lockfile. [Expo compatibility](https://docs.expo.dev/versions/v58.0.0/)

Probe ports 5771 and 5772 with a loopback bind. Start the API with `npm.cmd run api` and verify `GET http://127.0.0.1:5771/health`. Build the local debug profile from the repository root.

```powershell
$env:EXPO_PUBLIC_SHOPSENSE_PROFILE = 'development'
$env:EXPO_OFFLINE = '1'
$env:EXPO_NO_TELEMETRY = '1'
$env:EXPO_IMAGE_UTILS_NO_SHARP = '1'
npm.cmd exec -- expo prebuild --platform android --no-install
Push-Location android
.\gradlew.bat --init-script ..\tools\windows-cmake.init.gradle :app:assembleDebug -PreactNativeArchitectures=x86_64 --max-workers=2 --console=plain
Pop-Location
npm.cmd run start
```

This workspace used the isolated Pixel 7 AVD `ShopSenseMobile_IT_API35` on port 5594. Verify identity before installation or applying the mappings.

```powershell
adb -s emulator-5594 emu avd name
adb -s emulator-5594 reverse tcp:5771 tcp:5771
adb -s emulator-5594 reverse tcp:5772 tcp:5772
adb -s emulator-5594 install -r android/app/build/outputs/apk/debug/app-debug.apk
adb -s emulator-5594 shell am start -a android.intent.action.VIEW -d 'exp+shopsense-mobile://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A5772' com.shopsensemobile.app.dev
```

On shutdown stop only the locally owned API and Metro. Remove only these two mappings. SQLite persists in `.local/shopsense-mobile.sqlite`. Retain it for reopening the scenario.

On Mac, use a compatible Xcode to build the native iOS target. Windows JavaScript exports establish bundling only. [Expo local development](https://docs.expo.dev/guides/local-app-development/)

## Android release and rehearsal

Use a clean source export and `npm ci`. Set `EXPO_NO_TELEMETRY=1` and `EXPO_NO_DOTENV=1`. Select the Expo profile with `EXPO_PUBLIC_SHOPSENSE_PROFILE` and set an explicit `SHOPSENSE_ANDROID_VERSION_CODE`.

| Profile   | HTTPS origin setting                                                             | Android package                                        |
| --------- | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Staging   | `EXPO_PUBLIC_SHOPSENSE_STAGING_ORIGIN`, an approved origin distinct from release | `com.shopsensemobile.app.staging`                      |
| Release   | `EXPO_PUBLIC_SHOPSENSE_RELEASE_ORIGIN`, the approved production origin           | `SHOPSENSE_RELEASE_PACKAGE`, confirm with Play Console |
| Rehearsal | `EXPO_PUBLIC_SHOPSENSE_REHEARSAL_ORIGIN=https://10.0.2.2:58443`                  | `com.shopsensemobile.app.rehearsal`                    |

Supply `SHOPSENSE_KEYSTORE`, `SHOPSENSE_STORE_PASSWORD`, `SHOPSENSE_KEY_ALIAS` and `SHOPSENSE_KEY_PASSWORD` from protected build storage. For rehearsal supply the public local CA file with `SHOPSENSE_REHEARSAL_CA_FILE`. Production uses Android system trust. Prebuild separately for each profile with `expo prebuild --platform android --clean --no-install`, then run `:app:bundleRelease -PreactNativeArchitectures=arm64-v8a` with the Windows CMake init script above.

Staging and release also require `EXPO_PUBLIC_SHOPSENSE_AUTH_ISSUER`, the matching publishable `EXPO_PUBLIC_SHOPSENSE_AUTH_KEY` and `EXPO_PUBLIC_SHOPSENSE_AUTH_PROVIDERS`. Check that the generated app has the environment's callback scheme and that its configured providers match the approved Auth issuer. Validate provider cancellation and return on an installed staging build. [Issuer setup and enrollment](03-ARCHITECTURE.md#6-workforce-identity-and-producer-contracts)

Inspect the merged permissions, embedded JavaScript, signing fingerprint, version and SHA-256. Validate with bundletool and check ZIP alignment and each native ELF load segment. Google Play requires target API 36 or later for mobile submissions. The owner confirms the upload certificate, package and highest used code in Play Console. The app-signing certificate governs updates to Play-installed copies. [Android target API](https://support.google.com/googleplay/android-developer/answer/11926878) · [Android page sizes](https://developer.android.com/guide/practices/page-sizes) · [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756)

## Store listing draft

**Short description.** Search and maintain an authorized retail store catalog.

| Listing promise                                    | User journey                                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Search by product name or exact SKU                | Sign in with a store-issued account, pick a granted location, and run a standard search.                |
| See manually maintained product prices and details | Open a result to see the USD price, store, source, update time and unknown availability.                |
| Maintain a catalog with steward access             | Add, correct or archive a product. Return to the same account and store to recover an interrupted save. |

Provide dedicated synthetic steward and associate accounts for reviewers through Play Console App access. Include a sample SKU, an authorized store and instructions for a product correction and recovery. Confirm reachability on an ordinary network, complete content rating and audience, and verify account-specific test requirements in Play Console before rollout. [Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)
