package org.jianwei.server;

import java.security.SecureRandom;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

@Service
class ExperimentService {
    record Summary(String id, String title, String kind, String createdAt, String shareToken) {}
    record Detail(String id, String title, String kind, JsonNode snapshot, String createdAt, String source) {}
    record PublicShare(String title, String kind, JsonNode snapshot, String createdAt, String source) {}
    record ShareLink(String token, String url) {}
    private static final int MAX_EXPERIMENTS = 200;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String SELECT_SUMMARY = "SELECT e.id, e.title, e.kind, e.created_at, s.token AS share_token FROM experiments e LEFT JOIN shares s ON s.experiment_id = e.id ";
    private final JdbcTemplate jdbc;
    private final JsonMapper mapper;
    private final SnapshotValidator validator;

    ExperimentService(JdbcTemplate jdbc, JsonMapper mapper, SnapshotValidator validator) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.validator = validator;
    }

    List<Summary> list(long owner) {
        return jdbc.query(SELECT_SUMMARY + "WHERE e.owner_id = ? ORDER BY e.created_at DESC, e.id DESC",
                this::summary, owner);
    }

    @Transactional
    public Summary create(long owner, String requestedTitle, String kind, JsonNode snapshot) {
        String title = requestedTitle == null ? "" : requestedTitle.strip();
        if (title.isBlank() || title.codePointCount(0, title.length()) > 120
                || title.codePoints().anyMatch(Character::isISOControl)) {
            throw ApiException.badRequest("实验名称须为 1–120 个字符，且不能含换行或控制字符。");
        }
        validator.validate(kind, snapshot);
        String serialized = mapper.writeValueAsString(snapshot);
        if (serialized.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 950 * 1024) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "snapshot_too_large", "实验快照过大，请缩短训练历史后重试。");
        }
        // 在事务内锁定账号记录，使同一账号的并发保存依次检查配额，避免同时越过数量限制。
        jdbc.queryForObject("SELECT id FROM users WHERE id = ? FOR UPDATE", Long.class, owner);
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM experiments WHERE owner_id = ?", Integer.class, owner);
        if (count != null && count >= MAX_EXPERIMENTS) {
            throw new ApiException(HttpStatus.CONFLICT, "archive_limit", "每个账号最多保存 200 份实验，请删除不需要的记录后重试。");
        }
        String id = UUID.randomUUID().toString();
        jdbc.update("INSERT INTO experiments(id, owner_id, title, kind, snapshot) VALUES (?, ?, ?, ?, ?)",
                id, owner, title, kind, serialized);
        return jdbc.query(SELECT_SUMMARY + "WHERE e.id = ? AND e.owner_id = ?", this::summary, id, owner).getFirst();
    }

    Detail get(long owner, String id) {
        // 将所有者条件写入查询；无法访问的记录与不存在的记录统一返回 404，避免泄露其他账号的档案。
        return jdbc.query("SELECT id, title, kind, snapshot, created_at FROM experiments WHERE id = ? AND owner_id = ?",
                (rs, row) -> new Detail(rs.getString("id"), rs.getString("title"), rs.getString("kind"),
                        mapper.readTree(rs.getString("snapshot")), createdAt(rs), "browser-reported"), id, owner)
                .stream().findFirst().orElseThrow(ApiException::notFound);
    }

    void delete(long owner, String id) {
        if (jdbc.update("DELETE FROM experiments WHERE id = ? AND owner_id = ?", id, owner) == 0) {
            throw ApiException.notFound();
        }
    }

    @Transactional
    public ShareLink share(long owner, String id) {
        lockOwnedExperiment(owner, id);
        var existing = jdbc.query("SELECT token FROM shares WHERE experiment_id = ?", (rs, row) -> rs.getString(1), id);
        if (!existing.isEmpty()) return link(existing.getFirst());
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        // 分享时复制一次标题和快照，公开读取仅访问这份副本，不返回私人档案的所有者信息。
        jdbc.update("INSERT INTO shares(token, experiment_id, title, kind, snapshot) SELECT ?, id, title, kind, snapshot FROM experiments WHERE id = ? AND owner_id = ?",
                token, id, owner);
        return link(token);
    }

    @Transactional
    public void revokeShare(long owner, String id) {
        lockOwnedExperiment(owner, id);
        jdbc.update("DELETE FROM shares WHERE experiment_id = ?", id);
    }

    PublicShare publicShare(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw ApiException.notFound();
        return jdbc.query("SELECT title, kind, snapshot, created_at FROM shares WHERE token = ?",
                (rs, row) -> new PublicShare(rs.getString("title"), rs.getString("kind"),
                        mapper.readTree(rs.getString("snapshot")), createdAt(rs), "browser-reported"), token)
                .stream().findFirst().orElseThrow(ApiException::notFound);
    }

    private void lockOwnedExperiment(long owner, String id) {
        // 分享与撤销先校验所有权并锁行，保证同一实验的分享操作在事务中按顺序完成。
        var owned = jdbc.query("SELECT id FROM experiments WHERE id = ? AND owner_id = ? FOR UPDATE",
                (rs, row) -> rs.getString(1), id, owner);
        if (owned.isEmpty()) throw ApiException.notFound();
    }

    private Summary summary(ResultSet rs, int row) throws SQLException {
        return new Summary(rs.getString("id"), rs.getString("title"), rs.getString("kind"), createdAt(rs), rs.getString("share_token"));
    }

    private String createdAt(ResultSet rs) throws SQLException { return rs.getTimestamp("created_at").toInstant().toString(); }
    private ShareLink link(String token) { return new ShareLink(token, "/?share=" + token); }
}
