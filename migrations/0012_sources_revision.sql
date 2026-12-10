-- A counter of changes to the configured sources, part of every addon's sources stamp
-- (AddonRecord.sourcesStamp, src/worker/db/d1-repo.ts): stream lists cached under older
-- sources are not served. Triggers bump it on every insert, delete and searched-for edit, so
-- it moves even when updated_at does not (same instant, clock skew, a hand-made edit).
-- Recording an admin test result (last_test) is not a change to what a search uses.
CREATE TABLE sources_revision (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  n INTEGER NOT NULL
);
INSERT INTO sources_revision (id, n) VALUES (1, 0);

CREATE TRIGGER sources_revision_insert AFTER INSERT ON sources
BEGIN
  UPDATE sources_revision SET n = n + 1 WHERE id = 1;
END;

CREATE TRIGGER sources_revision_delete AFTER DELETE ON sources
BEGIN
  UPDATE sources_revision SET n = n + 1 WHERE id = 1;
END;

CREATE TRIGGER sources_revision_update
AFTER UPDATE OF kind, name, enabled, position, config, secret_enc, key_hint, updated_at ON sources
BEGIN
  UPDATE sources_revision SET n = n + 1 WHERE id = 1;
END;
