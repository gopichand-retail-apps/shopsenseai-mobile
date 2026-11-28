CREATE TABLE organizations (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;

CREATE TABLE locations (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  UNIQUE(org_id, id), UNIQUE(org_id, name)
) STRICT;

CREATE TABLE staff (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES organizations(id),
  username TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)), UNIQUE(org_id, id)
) STRICT;

CREATE TABLE memberships (
  org_id TEXT NOT NULL, staff_id TEXT NOT NULL, location_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('steward', 'associate')),
  PRIMARY KEY(staff_id, location_id),
  FOREIGN KEY(org_id, staff_id) REFERENCES staff(org_id, id),
  FOREIGN KEY(org_id, location_id) REFERENCES locations(org_id, id)
) STRICT;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, staff_id TEXT NOT NULL REFERENCES staff(id), expires_at INTEGER NOT NULL
) STRICT;
CREATE INDEX session_expiry ON sessions(expires_at);
CREATE INDEX session_staff ON sessions(staff_id, expires_at);

CREATE TABLE products (
  id TEXT PRIMARY KEY, location_id TEXT NOT NULL REFERENCES locations(id),
  sku TEXT NOT NULL CHECK(length(sku) BETWEEN 1 AND 32 AND sku = upper(sku)),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  name_search TEXT NOT NULL, unit TEXT NOT NULL CHECK(length(unit) BETWEEN 1 AND 24),
  price_minor INTEGER NOT NULL CHECK(price_minor BETWEEN 0 AND 99999999),
  aisle TEXT CHECK(aisle IS NULL OR length(aisle) BETWEEN 1 AND 32),
  created_by TEXT NOT NULL REFERENCES staff(id), updated_at TEXT NOT NULL,
  UNIQUE(location_id, sku)
) STRICT;
CREATE INDEX products_location_name ON products(location_id, name_search, sku);

CREATE TABLE receipts (
  location_id TEXT NOT NULL REFERENCES locations(id), staff_id TEXT NOT NULL REFERENCES staff(id),
  operation_id TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(location_id, staff_id, operation_id)
) STRICT;
