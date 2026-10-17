import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import org.flywaydb.core.Flyway;

/** 仅用于 V2 注释中文化的显式维护工具，不在应用启动时自动运行。 */
class RepairCommentChecksum {
    private static final int OLD_V2 = 1917213299;
    private static final int NEW_V2 = 435701376;

    public static void main(String[] args) throws Exception {
        boolean apply = args.length == 1 && args[0].equals("--apply");
        if (args.length > 0 && !apply) throw new IllegalArgumentException("仅支持 --apply；不传参数时只检查。");
        String url = required("JIANWEI_DB_URL");
        String user = required("JIANWEI_DB_USERNAME");
        String password = required("JIANWEI_DB_PASSWORD");
        Path migrations = Path.of("backend/src/main/resources/db/migration").toAbsolutePath();
        // 一次性工具只接受这两个脚本；后续迁移或回调加入后，不再复用本工具。
        try (var files = Files.list(migrations)) {
            if (!files.map(path -> path.getFileName().toString()).sorted().toList().equals(
                List.of("V1__create_accounts_and_archives.sql", "V2__preserve_snapshot_decimal_text.sql"))) {
                throw new IllegalStateException("迁移目录含其他文件，拒绝继续。");
            }
        }
        Flyway flyway = Flyway.configure().dataSource(url, user, password)
            .locations("filesystem:" + migrations).skipDefaultCallbacks(true).load();
        try (Connection connection = DriverManager.getConnection(url, user, password)) {
            // 先限制为已知的两个成功迁移，避免 repair 顺带删除失败记录或标记缺失迁移。
            String history = history(connection);
            var validation = flyway.validateWithResult();
            if (validation.validationSuccessful) {
                if (!history.contains("\t" + NEW_V2 + "\t")) throw new IllegalStateException("源码不是预期的中文 V2 版本。");
                System.out.println("校验已通过，无需修复。");
                return;
            }
            if (!history.contains("\t" + OLD_V2 + "\t") || validation.invalidMigrations.size() != 1) {
                throw new IllegalStateException("存在预期之外的迁移问题，拒绝修复。");
            }
            var invalid = validation.invalidMigrations.getFirst();
            if (!"2".equals(invalid.version) || !"CHECKSUM_MISMATCH".equals(invalid.errorDetails.errorCode.toString())
                || flyway.info().all().length != 2 || flyway.info().all()[1].getChecksum() != OLD_V2) {
                throw new IllegalStateException("仅允许已知 V2 注释校验差异，拒绝修复。");
            }
            // 固定新脚本的校验值；工具不得被用于掩盖任意 SQL 修改。
            var crc = new java.util.zip.CRC32();
            for (String line : Files.readAllLines(migrations.resolve("V2__preserve_snapshot_decimal_text.sql"), StandardCharsets.UTF_8)) {
                crc.update(line.getBytes(StandardCharsets.UTF_8));
            }
            if ((int) crc.getValue() != NEW_V2) throw new IllegalStateException("V2 文件不是本次维护的预期内容。");
            if (!apply) {
                System.out.println("仅发现已知 V2 注释校验差异；停止所有写入服务并备份数据库后，可加 --apply 修复。");
                return;
            }
            Path backups = Path.of(".local/migration-repairs");
            Files.createDirectories(backups);
            Files.writeString(backups.resolve(connection.getCatalog() + "-" + Instant.now().toEpochMilli() + ".tsv"), history);
            String before = dataDigest(connection);
            var repaired = flyway.repair();
            if (!repaired.migrationsRemoved.isEmpty() || !repaired.migrationsDeleted.isEmpty()
                || repaired.migrationsAligned.size() != 1 || !"2".equals(repaired.migrationsAligned.getFirst().version)) {
                throw new IllegalStateException("修复结果超出预期，需人工检查；请勿重复运行。");
            }
            flyway.validate();
            history(connection);
            if (!before.equals(dataDigest(connection))) throw new IllegalStateException("业务数据摘要发生变化，需检查其他写入者与备份。");
            System.out.println("V2 校验已修复；三个业务表的行数及内容摘要保持一致。迁移历史备份位于 .local/migration-repairs。");
        }
    }

    private static String history(Connection connection) throws Exception {
        StringBuilder text = new StringBuilder("version\tscript\tchecksum\tsuccess\n");
        int index = 0;
        List<String> scripts = List.of("V1__create_accounts_and_archives.sql", "V2__preserve_snapshot_decimal_text.sql");
        try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(
            "SELECT version, script, checksum, success, type FROM flyway_schema_history ORDER BY installed_rank")) {
            while (rows.next()) {
                if (index >= 2 || !String.valueOf(index + 1).equals(rows.getString(1))
                    || !scripts.get(index).equals(rows.getString(2)) || !rows.getBoolean(4) || !"SQL".equals(rows.getString(5))
                    || (index == 0 ? rows.getInt(3) != -1841004440 : rows.getInt(3) != OLD_V2 && rows.getInt(3) != NEW_V2)) {
                    throw new IllegalStateException("迁移历史不符合本工具限定的 V1/V2，拒绝继续。");
                }
                text.append(rows.getString(1)).append('\t').append(rows.getString(2)).append('\t')
                    .append(rows.getInt(3)).append('\t').append(rows.getBoolean(4)).append('\n');
                index++;
            }
        }
        if (index != 2) throw new IllegalStateException("迁移历史不完整；新数据库请正常启动应用，无需修复。");
        return text.toString();
    }

    private static String dataDigest(Connection connection) throws Exception {
        var digest = MessageDigest.getInstance("SHA-256");
        // 不输出账号、密码哈希或快照内容；摘要只用于本次操作前后的完整性比较。
        for (String table : List.of("users", "experiments", "shares")) {
            digest.update(table.getBytes(StandardCharsets.UTF_8));
            try (Statement statement = connection.createStatement(); ResultSet rows = statement.executeQuery(
                "SELECT * FROM " + table + " ORDER BY " + (table.equals("shares") ? "token" : "id"))) {
                while (rows.next()) {
                    digest.update((byte) 1);
                    for (int column = 1; column <= rows.getMetaData().getColumnCount(); column++) {
                        byte[] value = rows.getBytes(column);
                        digest.update(java.nio.ByteBuffer.allocate(4).putInt(value == null ? -1 : value.length).array());
                        if (value != null) digest.update(value);
                    }
                }
            }
        }
        return HexFormat.of().formatHex(digest.digest());
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("缺少环境变量：" + name);
        return value;
    }
}
