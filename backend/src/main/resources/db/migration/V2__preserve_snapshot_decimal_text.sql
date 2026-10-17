-- MySQL's binary JSON representation may change a browser double by one ULP.
-- Keep validated JSON as text so future reads preserve the uploaded decimal values.
-- Existing JSON rows retain their current stored values; lost precision is not recoverable.
ALTER TABLE experiments MODIFY COLUMN snapshot LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
ALTER TABLE experiments ADD CONSTRAINT ck_experiments_snapshot_json CHECK (JSON_VALID(snapshot));
ALTER TABLE shares MODIFY COLUMN snapshot LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
ALTER TABLE shares ADD CONSTRAINT ck_shares_snapshot_json CHECK (JSON_VALID(snapshot));
