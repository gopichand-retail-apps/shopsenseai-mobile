BEGIN;

CREATE SCHEMA shopsense_catalog;
REVOKE ALL ON SCHEMA shopsense_catalog FROM PUBLIC;
SET LOCAL search_path = shopsense_catalog, pg_catalog;

CREATE TABLE organizations (id uuid PRIMARY KEY, name text NOT NULL);

CREATE TABLE locations (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  name text NOT NULL,
  revision bigint NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740991),
  UNIQUE (org_id, id), UNIQUE (org_id, name)
);

CREATE TABLE staff (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id),
  username text NOT NULL UNIQUE,
  salt text NOT NULL,
  password_hash text NOT NULL,
  active integer NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  UNIQUE (org_id, id)
);

CREATE TABLE memberships (
  org_id uuid NOT NULL,
  staff_id uuid NOT NULL,
  location_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('steward', 'associate')),
  PRIMARY KEY (staff_id, location_id),
  FOREIGN KEY (org_id, staff_id) REFERENCES staff(org_id, id),
  FOREIGN KEY (org_id, location_id) REFERENCES locations(org_id, id)
);
CREATE INDEX memberships_location ON memberships (org_id, location_id);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  staff_id uuid NOT NULL REFERENCES staff(id),
  expires_at bigint NOT NULL
);
CREATE INDEX sessions_expiry ON sessions (expires_at);
CREATE INDEX sessions_staff ON sessions (staff_id, expires_at);

CREATE TABLE products (
  id uuid PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES locations(id),
  sku text NOT NULL CHECK (sku ~ '^[A-Z0-9][A-Z0-9._-]{0,31}$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  name_search text COLLATE "C" NOT NULL,
  unit text NOT NULL CHECK (length(unit) BETWEEN 1 AND 24),
  price_minor integer NOT NULL CHECK (price_minor BETWEEN 0 AND 99999999),
  aisle text CHECK (length(aisle) BETWEEN 1 AND 32),
  created_by uuid NOT NULL REFERENCES staff(id),
  updated_at timestamptz NOT NULL,
  version bigint NOT NULL DEFAULT 1 CHECK (version BETWEEN 1 AND 9007199254740991),
  archived_at timestamptz,
  UNIQUE (location_id, sku)
);
CREATE INDEX products_location_name ON products (location_id, name_search, sku)
  WHERE archived_at IS NULL;
CREATE INDEX products_creator ON products (created_by);

CREATE TABLE receipts (
  location_id uuid NOT NULL REFERENCES locations(id),
  staff_id uuid NOT NULL REFERENCES staff(id),
  operation_id uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  result text NOT NULL CHECK (jsonb_typeof(result::jsonb) = 'object'),
  PRIMARY KEY (location_id, staff_id, operation_id)
);
CREATE INDEX receipts_staff ON receipts (staff_id);

REVOKE ALL ON ALL TABLES IN SCHEMA shopsense_catalog FROM PUBLIC;
COMMIT;
