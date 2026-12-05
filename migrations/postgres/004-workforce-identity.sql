BEGIN;

CREATE TABLE shopsense_catalog.workforce_identities (
  issuer text NOT NULL CHECK (issuer LIKE 'https://%/auth/v1'),
  subject uuid NOT NULL,
  staff_id uuid NOT NULL REFERENCES shopsense_catalog.staff(id),
  workforce_member_id text NOT NULL CHECK (length(workforce_member_id) BETWEEN 1 AND 128),
  verified_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY (issuer, subject),
  UNIQUE (issuer, staff_id),
  UNIQUE (issuer, workforce_member_id)
);

-- The runtime can lock the approved binding during a write without UPDATE rights.
CREATE FUNCTION shopsense_catalog.lock_workforce_identity(p_issuer text, p_subject uuid)
RETURNS uuid LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, shopsense_catalog, pg_temp
AS $identity$
  SELECT st.id
  FROM workforce_identities AS i JOIN staff AS st ON st.id = i.staff_id
  WHERE i.issuer = p_issuer AND i.subject = p_subject
    AND i.revoked_at IS NULL AND st.active = 1
  FOR SHARE OF i, st
$identity$;

REVOKE ALL ON FUNCTION shopsense_catalog.lock_workforce_identity(text, uuid) FROM PUBLIC;

CREATE FUNCTION shopsense_catalog.apply_workforce_command(
  p_issuer text, p_subject uuid, p_expires_at bigint,
  p_location uuid, p_operation uuid, p_fingerprint text,
  p_new_id uuid, p_product_id uuid, p_expected_version bigint,
  p_archive boolean, p_item jsonb
) RETURNS TABLE (receipt jsonb, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, shopsense_catalog, pg_temp
AS $command$
DECLARE
  actor uuid;
  transient_key text := gen_random_uuid()::text;
BEGIN
  actor := lock_workforce_identity(p_issuer, p_subject);
  IF actor IS NULL THEN RAISE EXCEPTION 'unauthenticated'; END IF;
  -- Reuse the receipt routine. This row exists only within the statement's transaction.
  INSERT INTO sessions (token_hash, staff_id, expires_at)
  VALUES (transient_key, actor, p_expires_at);
  RETURN QUERY SELECT applied.receipt, applied.replayed FROM apply_command(
    transient_key, p_location, p_operation, p_fingerprint, p_new_id,
    p_product_id, p_expected_version, p_archive, p_item
  ) AS applied;
  DELETE FROM sessions WHERE token_hash = transient_key;
END;
$command$;

REVOKE ALL ON FUNCTION shopsense_catalog.apply_workforce_command(
  text, uuid, bigint, uuid, uuid, text, uuid, uuid, bigint, boolean, jsonb
) FROM PUBLIC;

COMMIT;
