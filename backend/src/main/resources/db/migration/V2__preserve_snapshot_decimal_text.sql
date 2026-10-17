-- MySQL 的二进制 JSON 重编码可能使浏览器双精度数值变化一个最小浮点间隔（ULP）。
-- 将通过校验的 JSON 保存为文本，避免后续读写改变上传的十进制数值。
-- 原有 JSON 行保留当前已存数值；迁移无法恢复此前已经丢失的精度。
ALTER TABLE experiments MODIFY COLUMN snapshot LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
ALTER TABLE experiments ADD CONSTRAINT ck_experiments_snapshot_json CHECK (JSON_VALID(snapshot));
ALTER TABLE shares MODIFY COLUMN snapshot LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
ALTER TABLE shares ADD CONSTRAINT ck_shares_snapshot_json CHECK (JSON_VALID(snapshot));
