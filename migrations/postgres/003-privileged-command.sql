BEGIN;
-- The migration owner owns the tables and function. The API login owns neither.
ALTER FUNCTION shopsense_catalog.apply_command(text, uuid, uuid, text, uuid, uuid, bigint, boolean, jsonb)
  SECURITY DEFINER SET search_path = pg_catalog, shopsense_catalog, pg_temp;
REVOKE ALL ON FUNCTION shopsense_catalog.apply_command(text, uuid, uuid, text, uuid, uuid, bigint, boolean, jsonb)
  FROM PUBLIC;
COMMIT;
