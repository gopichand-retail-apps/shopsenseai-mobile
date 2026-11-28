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
