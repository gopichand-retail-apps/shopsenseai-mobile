# Device matrix

| Target                      | Baseline                                                                    | Verification                                                                                            |
| --------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Android development         | Expo-generated minSdk 24, target 36, compile 37                             | Pixel 7 AVD, Android 15/API 35, x86_64, 1080×2400 at 420 dpi. See [build evidence](RELEASE-EVIDENCE.md) |
| Android physical and tablet | ARM64, compact phone and split layout when width allows                     | Physical hardware, tablet layout and TalkBack pending                                                   |
| iOS                         | Expo SDK 58 baseline iOS 16.4 and Xcode 26.4+. iPhone and iPad targets      | JavaScript export verified. Native build, simulator, VoiceOver and device signing require Mac/Xcode     |
| Voice and camera            | Text and software keyboard included. No voice or scanner capabilities in P0 | Permissions and hardware tests apply when capabilities are added                                        |

The native client uses dynamic type, native fields, navigation focus and distinct error labels. See [accessibility checks](08-PERFORMANCE-AND-ACCESSIBILITY.md).
