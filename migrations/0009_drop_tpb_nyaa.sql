-- The tpb and nyaa source kinds are removed (both sites answer every request from Cloudflare
-- with HTTP 429). Drop their stored sources and every reference to them from the source
-- selections of templates and addons (FilterProfile.sources). A selection left empty is
-- removed: an absent selection means "every enabled source", the same as deleting a source in
-- the admin UI.

UPDATE templates
SET
  filters = CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM json_each(templates.filters, '$.sources') AS s
      WHERE s.value NOT IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
    ) THEN json_remove(templates.filters, '$.sources')
    ELSE json_set(
      templates.filters,
      '$.sources',
      json((
        SELECT json_group_array(value) FROM (
          SELECT s.value AS value FROM json_each(templates.filters, '$.sources') AS s
          WHERE s.value NOT IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
          ORDER BY s.key
        )
      ))
    )
  END,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE json_type(templates.filters, '$.sources') = 'array'
  AND EXISTS (
    SELECT 1 FROM json_each(templates.filters, '$.sources') AS s
    WHERE s.value IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
  );

UPDATE addons
SET
  filters = CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM json_each(addons.filters, '$.sources') AS s
      WHERE s.value NOT IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
    ) THEN json_remove(addons.filters, '$.sources')
    ELSE json_set(
      addons.filters,
      '$.sources',
      json((
        SELECT json_group_array(value) FROM (
          SELECT s.value AS value FROM json_each(addons.filters, '$.sources') AS s
          WHERE s.value NOT IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
          ORDER BY s.key
        )
      ))
    )
  END,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE json_type(addons.filters, '$.sources') = 'array'
  AND EXISTS (
    SELECT 1 FROM json_each(addons.filters, '$.sources') AS s
    WHERE s.value IN (SELECT id FROM sources WHERE kind IN ('tpb', 'nyaa'))
  );

DELETE FROM sources WHERE kind IN ('tpb', 'nyaa');
