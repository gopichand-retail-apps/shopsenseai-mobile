BEGIN;

CREATE FUNCTION shopsense_catalog.apply_command(
  p_token_hash text, p_location uuid, p_operation uuid, p_fingerprint text,
  p_new_id uuid, p_product_id uuid, p_expected_version bigint,
  p_archive boolean, p_item jsonb
) RETURNS TABLE (receipt jsonb, replayed boolean)
LANGUAGE plpgsql
SET search_path = shopsense_catalog, pg_catalog
AS $operation$
DECLARE
  actor uuid;
  business uuid;
  catalog_revision bigint;
  previous receipts%ROWTYPE;
  target products%ROWTYPE;
  prior_version bigint;
  prior_archive timestamptz;
  observed_at timestamptz;
  result jsonb;
BEGIN
  SELECT st.id INTO actor
  FROM sessions AS s JOIN staff AS st ON st.id = s.staff_id
  WHERE s.token_hash = p_token_hash AND st.active = 1
    AND s.expires_at > EXTRACT(EPOCH FROM clock_timestamp()) * 1000
  FOR SHARE OF s, st;
  IF NOT FOUND THEN RAISE EXCEPTION 'unauthenticated'; END IF;

  -- This location row serializes writes, revisions and receipt decisions at the store.
  SELECT l.org_id, l.revision INTO business, catalog_revision
  FROM locations AS l WHERE l.id = p_location FOR UPDATE;
  PERFORM 1 FROM memberships
  WHERE org_id = business AND staff_id = actor AND location_id = p_location
    AND role = 'steward'
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'denied'; END IF;

  SELECT * INTO previous FROM receipts
  WHERE location_id = p_location AND staff_id = actor AND operation_id = p_operation;
  IF FOUND THEN
    IF previous.fingerprint IS DISTINCT FROM p_fingerprint THEN
      RAISE EXCEPTION 'changed';
    END IF;
    RETURN QUERY SELECT previous.result::jsonb, true;
    RETURN;
  END IF;

  observed_at := clock_timestamp();
  IF p_product_id IS NULL THEN
    INSERT INTO products (id, location_id, sku, name, name_search, unit,
      price_minor, aisle, created_by, updated_at)
    VALUES (p_new_id, p_location, p_item->>'sku', p_item->>'name',
      p_item->>'nameSearch', p_item->>'unit', (p_item->>'priceMinor')::integer,
      p_item->>'aisle', actor, observed_at)
    ON CONFLICT (location_id, sku) DO NOTHING RETURNING * INTO target;
    IF NOT FOUND THEN RAISE EXCEPTION 'duplicate'; END IF;
  ELSE
    SELECT version, archived_at INTO prior_version, prior_archive
    FROM products WHERE location_id = p_location AND id = p_product_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing'; END IF;
    IF prior_version IS DISTINCT FROM p_expected_version OR prior_archive IS NOT NULL THEN
      RAISE EXCEPTION 'stale';
    END IF;
    IF p_archive THEN
      UPDATE products SET archived_at = observed_at, version = version + 1
      WHERE location_id = p_location AND id = p_product_id RETURNING * INTO STRICT target;
    ELSE
      IF EXISTS (SELECT 1 FROM products
        WHERE location_id = p_location AND sku = p_item->>'sku' AND id <> p_product_id) THEN
        RAISE EXCEPTION 'duplicate';
      END IF;
      UPDATE products
      SET sku = p_item->>'sku', name = p_item->>'name', name_search = p_item->>'nameSearch',
        unit = p_item->>'unit', price_minor = (p_item->>'priceMinor')::integer,
        aisle = p_item->>'aisle', updated_at = observed_at, version = version + 1
      WHERE location_id = p_location AND id = p_product_id RETURNING * INTO STRICT target;
    END IF;
  END IF;

  UPDATE locations SET revision = catalog_revision + 1 WHERE id = p_location;
  result := jsonb_build_object(
    'catalogVersion', catalog_revision + 1,
    'product', jsonb_build_object(
      'id', target.id, 'sku', target.sku, 'name', target.name,
      'unit', target.unit, 'aisle', target.aisle, 'priceMinor', target.price_minor,
      'source', 'manual', 'sourceId', target.id, 'currency', 'USD', 'availability', 'unknown',
      'updatedAt', to_char(target.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'version', target.version,
      'archivedAt', to_char(target.archived_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  );
  INSERT INTO receipts (location_id, staff_id, operation_id, fingerprint, result)
  VALUES (p_location, actor, p_operation, p_fingerprint, result::text);
  RETURN QUERY SELECT result, false;
END;
$operation$;

REVOKE ALL ON FUNCTION shopsense_catalog.apply_command(text, uuid, uuid, text, uuid, uuid, bigint, boolean, jsonb)
  FROM PUBLIC;
COMMIT;
