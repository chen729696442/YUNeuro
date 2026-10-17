package org.jianwei.server;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;

@Service
class UserService implements UserDetailsService {
    record Account(long id, String username) {}
    private final JdbcTemplate jdbc;
    private final PasswordEncoder encoder;

    UserService(JdbcTemplate jdbc, PasswordEncoder encoder) {
        this.jdbc = jdbc;
        this.encoder = encoder;
    }

    @Override
    public UserDetails loadUserByUsername(String username) {
        String normalized = username == null ? "" : username.toLowerCase(Locale.ROOT);
        return jdbc.query("SELECT username, password_hash FROM users WHERE username = ?",
                (rs, row) -> User.withUsername(rs.getString("username"))
                        .password(rs.getString("password_hash")).roles("USER").build(), normalized)
                .stream().findFirst().orElseThrow(() -> new UsernameNotFoundException("Unknown account"));
    }

    Account account(String username) {
        return jdbc.query("SELECT id, username FROM users WHERE username = ?",
                (rs, row) -> new Account(rs.getLong("id"), rs.getString("username")), username)
                .stream().findFirst().orElseThrow(() -> new ApiException(HttpStatus.UNAUTHORIZED,
                        "authentication_required", "请重新登录。"));
    }

    Account register(String username, String password) {
        validateCredentials(username, password);
        String normalized = username.toLowerCase(Locale.ROOT);
        try {
            jdbc.update("INSERT INTO users(username, password_hash) VALUES (?, ?)", normalized, encoder.encode(password));
        } catch (DuplicateKeyException ignored) {
            throw new ApiException(HttpStatus.CONFLICT, "username_taken", "该用户名已被使用，请更换用户名。");
        }
        return account(normalized);
    }

    static void validateCredentials(String username, String password) {
        if (username == null || !username.matches("[A-Za-z0-9_-]{3,32}")) {
            throw ApiException.badRequest("用户名须为 3–32 位英文字母、数字、下划线或短横线，忽略大小写。");
        }
        // BCrypt 的长度上限按编码后的字节计算；中文等多字节字符不能只按字符串长度判断。
        if (password == null || password.length() < 10
                || password.getBytes(StandardCharsets.UTF_8).length > 72 || password.indexOf('\0') >= 0) {
            throw ApiException.badRequest("密码至少 10 个字符，UTF-8 编码不超过 72 字节，且不能包含空字符。");
        }
    }
}
