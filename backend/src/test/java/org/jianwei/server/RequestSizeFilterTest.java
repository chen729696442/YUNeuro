package org.jianwei.server;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RequestSizeFilterTest {
    @Test void rejectsJsonBodyLargerThanLimit() throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/experiments");
        request.setContentType("application/json");
        request.setContent(new byte[RequestSizeFilter.MAX_BYTES + 1]);
        var response = new MockHttpServletResponse();
        var called = new AtomicBoolean();
        new RequestSizeFilter().doFilter(request, response, (req, res) -> called.set(true));
        assertFalse(called.get());
        assertEquals(413, response.getStatus());
        assertTrue(response.getContentAsString().contains("payload_too_large"));
    }

    @Test void enforcesLimitWhenContentLengthIsUnknown() throws Exception {
        // 模拟分块传输：请求头没有长度时，仍须依据实际读取的字节数执行上限。
        var request = new MockHttpServletRequest("POST", "/api/experiments") {
            @Override public long getContentLengthLong() { return -1; }
        };
        request.setContentType("application/json");
        request.setContent(new byte[RequestSizeFilter.MAX_BYTES + 1]);
        var response = new MockHttpServletResponse();
        new RequestSizeFilter().doFilter(request, response, (req, res) -> fail("Oversized chunked body reached the handler"));
        assertEquals(413, response.getStatus());
    }

    @Test void preservesTheBodyForTheController() throws Exception {
        var request = new MockHttpServletRequest("POST", "/api/experiments");
        request.setContentType("application/json");
        String json = "{\"title\":\"测试\"}";
        request.setContent(json.getBytes(StandardCharsets.UTF_8));
        new RequestSizeFilter().doFilter(request, new MockHttpServletResponse(), (req, res) ->
                assertEquals(json, new String(req.getInputStream().readAllBytes(), StandardCharsets.UTF_8)));
    }
}
