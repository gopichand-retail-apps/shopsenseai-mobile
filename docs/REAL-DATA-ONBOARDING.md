# Synthetic catalog onboarding

The P0 runtime supports a blank local business and one-time first-steward enrollment. Follow the [README](../README.md) to create that store, then give an independent associate account access to the same location. Keep generated passwords private. The tool receives only synthetic preview accounts. For the existing Windows walkthrough, the preview steward and associate credentials are in ignored `.local/preview-steward.xml` and `.local/preview-associate.xml` as same-user encrypted PowerShell credentials. Access them locally with `Import-Clixml` from the same Windows account.

1. Sign in as the steward. Open the assigned store and confirm the empty catalog.
2. Add two synthetic entries with distinct SKUs, prices and units. Check the committed detail after each write.
3. Choose Exact SKU and look up each SKU. Compare source, price and updated time.
4. Restart the API and cold-launch the app. Sign out and repeat as the associate.
5. Confirm the other session sees the same items and has no create permission.

Use a distinct preview database from test databases. The catalog owner is the local runtime and product IDs are generated at first commit. Keep a protected backup using SQLite’s backup API. Before importing real records, approve identity, source mapping, import/change lifecycle, retention, export and deletion procedures.
