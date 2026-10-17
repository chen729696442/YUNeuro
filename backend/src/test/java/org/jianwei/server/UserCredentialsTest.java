package org.jianwei.server;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class UserCredentialsTest {
    @Test void acceptsSupportedAccountNamesAndLongPasswordsWithinBcryptLimit() {
        assertDoesNotThrow(() -> UserService.validateCredentials("Student_42", "a".repeat(72)));
    }

    @Test void rejectsUnicodeUserNamesAndShortPasswords() {
        assertThrows(ApiException.class, () -> UserService.validateCredentials("学员", "long-enough-password"));
        assertThrows(ApiException.class, () -> UserService.validateCredentials("student", "123456789"));
    }

    @Test void enforcesUtf8ByteLimitRatherThanTruncatingPasswords() {
        assertDoesNotThrow(() -> UserService.validateCredentials("student", "中".repeat(24)));
        assertThrows(ApiException.class, () -> UserService.validateCredentials("student", "中".repeat(25)));
        assertThrows(ApiException.class, () -> UserService.validateCredentials("student", "a".repeat(73)));
    }
}
