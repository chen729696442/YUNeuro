package org.jianwei.server;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.csrf.HttpSessionCsrfTokenRepository;

@Configuration
class SecurityConfiguration {
    @Bean
    PasswordEncoder passwordEncoder() { return new BoundedPasswordEncoder(12); }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, UserService users) throws Exception {
        // 令牌绑定服务端会话；浏览器先读取会话接口，再通过指定请求头提交所有修改请求。
        var csrfRepository = new HttpSessionCsrfTokenRepository();
        csrfRepository.setHeaderName("X-CSRF-TOKEN");
        var provider = new DaoAuthenticationProvider(users);
        provider.setPasswordEncoder(passwordEncoder());
        http.authenticationProvider(provider)
                .csrf(csrf -> csrf.csrfTokenRepository(csrfRepository)
                        .csrfTokenRequestHandler(new CsrfTokenRequestAttributeHandler()))
                // 匿名开放静态页面、会话、注册登录与分享读取；其余 API 均要求登录。
                // permitAll 只放开身份认证，注册与登录等修改请求仍受上方 CSRF 校验保护。
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/api/health", "/api/auth/session", "/api/auth/register", "/api/auth/login", "/api/shares/**").permitAll()
                        .requestMatchers("/api/**").authenticated()
                        .anyRequest().permitAll())
                // 登录成功后由 Spring Security 更换会话标识并清除旧 CSRF 令牌，客户端须重新获取会话信息。
                .formLogin(form -> form.loginPage("/").loginProcessingUrl("/api/auth/login")
                        .successHandler((request, response, authentication) -> writeJson(response, 200, "{\"authenticated\":true}"))
                        .failureHandler((request, response, error) -> writeJson(response, 401,
                                "{\"code\":\"invalid_credentials\",\"message\":\"用户名或密码不正确。\"}")))
                .logout(logout -> logout.logoutUrl("/api/auth/logout")
                        .deleteCookies("JSESSIONID")
                        .logoutSuccessHandler((request, response, authentication) -> writeJson(response, 200, "{\"authenticated\":false}")))
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, error) -> writeJson(response, 401,
                                "{\"code\":\"authentication_required\",\"message\":\"请先登录后再管理云端实验。\"}"))
                        .accessDeniedHandler((request, response, error) -> writeJson(response, 403,
                                "{\"code\":\"forbidden\",\"message\":\"请求校验失败，请刷新页面后重试。\"}")));
        return http.build();
    }

    static void writeJson(HttpServletResponse response, int status, String json) throws IOException {
        response.setStatus(status);
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write(json);
    }
}
