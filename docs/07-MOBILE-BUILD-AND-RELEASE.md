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

For staging or release, set `EXPO_PUBLIC_SHOPSENSE_PROFILE` to `staging` or `release` and supply the matching `EXPO_PUBLIC_SHOPSENSE_STAGING_ORIGIN` or `EXPO_PUBLIC_SHOPSENSE_RELEASE_ORIGIN`. Use the approved, distinct HTTPS origins. Rebuild in a clean disposable source directory so the generated package, scheme, native network policy and JavaScript profile agree. Staging uses `com.shopsensemobile.app.staging`. The release candidate uses `com.shopsensemobile.app`, subject to the owner's Play record. Expo's debug-signing default is removed from generated release build types. Review the generated manifest and use the local Gradle `:app:bundleRelease -PreactNativeArchitectures=arm64-v8a` task. The owner signs the resulting unsigned bundle through their protected workflow and verifies the package, target SDK, version code, signing fingerprint, ARM64 libraries, 16 KB alignment and SHA-256 before distribution. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) · [Android page sizes](https://developer.android.com/guide/practices/page-sizes)

On Mac, use a compatible Xcode to build the native iOS target. Windows JavaScript exports establish bundling only. [Expo local development](https://docs.expo.dev/guides/local-app-development/)
