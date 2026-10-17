package org.jianwei.server;

import java.nio.charset.StandardCharsets;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;

/** 注册与登录统一限制 UTF-8 字节数，避免 BCrypt 将前 72 字节相同的超长密码视为等价密码。 */
final class BoundedPasswordEncoder implements PasswordEncoder {
    private final BCryptPasswordEncoder delegate;

    BoundedPasswordEncoder(int strength) { delegate = new BCryptPasswordEncoder(strength); }

    @Override public String encode(CharSequence rawPassword) {
        if (!valid(rawPassword)) throw new IllegalArgumentException("Password outside supported bounds");
        return delegate.encode(rawPassword);
    }

    @Override public boolean matches(CharSequence rawPassword, String encodedPassword) {
        return valid(rawPassword) && delegate.matches(rawPassword, encodedPassword);
    }

    @Override public boolean upgradeEncoding(String encodedPassword) { return delegate.upgradeEncoding(encodedPassword); }

    private boolean valid(CharSequence rawPassword) {
        if (rawPassword == null || rawPassword.length() < 10 || rawPassword.length() > 72) return false;
        String value = rawPassword.toString();
        return value.indexOf('\0') < 0 && value.getBytes(StandardCharsets.UTF_8).length <= 72;
    }
}
