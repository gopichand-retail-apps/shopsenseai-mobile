# Security and permissions

| Principal         | Actions                                                                     |
| ----------------- | --------------------------------------------------------------------------- |
| Unauthenticated   | Health and sign-in                                                          |
| Associate         | Review own identity, search and detail at assigned locations, sign out      |
| Steward           | Associate actions plus product creation at locations with the steward grant |
| Local OS operator | One-time bootstrap and local accounts through the app-owned CLI             |

Password hashes use salted scrypt. Tokens are random, expire after eight hours and only a SHA-256 digest is stored on the server. Sessions are explicitly revocable, and staff must remain active. A fresh location grant governs both first-time and retried writes. JSON validation and prepared statements bind user inputs. Rate and concurrency limits are process-local and intended for the single preview service. The server rejects browser origins and unexpected loopback Host headers. Errors omit payload and credential data. No module emits raw query telemetry.

The debug native app sends synthetic credentials and requests through Android ADB reverse to loopback HTTP. Staging and release require distinct, validated HTTPS origins. Requests omit cookies and refuse redirects through Expo’s native fetch. SecureStore retains the bearer token separately from the pending catalog command. It uses OS-backed storage and the device-only unlocked Keychain class where supported. Sign-out clears the device credential and in-memory catalog data while preserving the sealed command for the original account, store and API origin. If server revocation cannot be reached, the server expiry bounds the session. App restore rechecks membership before displaying the catalog. Android disables backup and sets explicit legacy, cloud and transfer exclusions. [Release evidence](RELEASE-EVIDENCE.md)

The SQLite catalog is protected by local filesystem permissions. There is no separate database encryption, network access beyond the local development loopback, provider egress or external message dispatch. Staff or business data migration, retention, account recovery and device-sharing policy require owner review before operational use.

## Privacy and support copy for owner review

ShopSense AI Mobile is a work catalog for authorized retail staff. Your organization enrolls staff and assigns store access. In the workforce build, the selected identity provider and the configured Auth issuer handle sign-in through your device browser. The catalog API uses the issuer's signed staff identifier and ShopSense's store permissions for access. The configured Auth issuer receives token and refresh requests. The standalone rehearsal uses a local catalog password over the rehearsal HTTPS connection and stores a salted password hash and hashed session reference. Store searches and product updates go to the catalog service. Operation receipts help resolve interrupted saves. The refresh credential or standalone session and unfinished save use protected device storage. App backup and device transfer are disabled for the protected Android data. Standard search makes no AI requests and uses neither the microphone nor location sensors.

Contact your store administrator for access, help correcting a price, a data request or account closure. For an interrupted save, return to the same account and store to review the pending operation. Keep passwords and catalog content out of support messages.

Before publication, confirm the public support contact, data controller and processors, retention for staff records, attribution, receipts and backups, and how access or deletion requests are verified. Staff enrollment is administrative. Verify applicable Play account deletion requirements against that enrollment flow. [Play account deletion](https://support.google.com/googleplay/android-developer/answer/13327111)

For Data safety review, evaluate staff usernames and identifiers, credentials and session handling, search terms and user-entered catalog updates. Expo and React Native run the mobile app. SecureStore protects local session and pending command data. Confirm SDK egress, production hosting processors, retention and sharing before the store declaration. [Play Data safety](https://support.google.com/googleplay/android-developer/answer/10787469)
