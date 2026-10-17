package org.jianwei.server;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class BoundedPasswordEncoderTest {
    private final BoundedPasswordEncoder encoder = new BoundedPasswordEncoder(4);

    @Test void doesNotAuthenticateAnOverlongPasswordSharingTheSame72BytePrefix() {
        // 超长密码即使前 72 字节与正确密码相同，也必须拒绝登录。
        String password = "x".repeat(72);
        String encoded = encoder.encode(password);
        assertTrue(encoder.matches(password, encoded));
        assertFalse(encoder.matches(password + "different-suffix", encoded));
    }

    @Test void appliesTheBoundaryToUtf8BytesAndKeepsSaltedHashes() {
        String password = "中".repeat(24);
        String encoded = encoder.encode(password);
        assertTrue(encoder.matches(password, encoded));
        assertFalse(encoder.matches(password + "中", encoded));
        assertNotEquals(encoded, encoder.encode(password));
        assertFalse(encoded.contains(password));
    }
}
