package org.jianwei.server;

import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

@RestControllerAdvice
class ApiErrors {
    private static final Logger log = LoggerFactory.getLogger(ApiErrors.class);

    @ExceptionHandler(ApiException.class)
    ResponseEntity<?> applicationError(ApiException error) {
        return ResponseEntity.status(error.status).body(body(error.code, error.getMessage()));
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    ResponseEntity<?> malformedRequest(Exception ignored) {
        return ResponseEntity.badRequest().body(body("invalid_request", "请求格式无效，请检查 JSON 和参数。"));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<?> databaseFailure(DataAccessException error) {
        // No SQL, connection credentials, snapshots, or exception text in the HTTP response or log.
        log.error("Database operation failed ({})", error.getClass().getSimpleName());
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(body("storage_unavailable", "暂时无法访问实验存储，请稍后重试。"));
    }

    static Map<String, String> body(String code, String message) {
        return Map.of("code", code, "message", message);
    }
}
