UPDATE products
SET name_search = catalog_name_search_v1(name)
WHERE name_search <> catalog_name_search_v1(name);
