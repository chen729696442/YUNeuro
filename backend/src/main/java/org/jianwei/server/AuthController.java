package org.jianwei.server;

import java.security.Principal;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AuthController {
    record Registration(String username, String password) {}
    private final UserService users;

    AuthController(UserService users) { this.users = users; }

    @GetMapping("/api/health")
    Map<String, String> health() { return Map.of("status", "ok"); }

    @GetMapping("/api/auth/session")
    Map<String, Object> session(Principal principal, CsrfToken csrfToken) {
        // 匿名访问也返回 CSRF 令牌，注册或登录前即可建立受保护的请求流程。
        var result = new LinkedHashMap<String, Object>();
        result.put("authenticated", principal != null);
        result.put("user", principal == null ? null : users.account(principal.getName()));
        result.put("csrfToken", csrfToken.getToken());
        result.put("csrfHeaderName", csrfToken.getHeaderName());
        return result;
    }

    @PostMapping("/api/auth/register")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> register(@RequestBody Registration request) {
        return Map.of("user", users.register(request.username(), request.password()));
    }
}
