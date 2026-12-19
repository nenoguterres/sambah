package br.com.insano.sambah;

import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import static org.junit.Assert.*;

public class ApiClientTest {
    private HttpServer server;
    private ApiClient api;
    @Before public void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        api = new ApiClient("http://127.0.0.1:" + server.getAddress().getPort()); server.start();
    }
    @After public void stop() { server.stop(0); }
    @Test public void cookieIsSentAndRefreshedWithoutItsAttributes() throws Exception {
        server.createContext("/api/conversas", exchange -> {
            assertEquals("session=one", exchange.getRequestHeaders().getFirst("Cookie"));
            byte[] body = "{\"ok\":true,\"items\":[]}".getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Set-Cookie", "session=two; HttpOnly; Secure; Path=/");
            exchange.sendResponseHeaders(200, body.length); exchange.getResponseBody().write(body); exchange.close();
        });
        ApiClient.Result result = api.conversations("session=one");
        assertTrue(result.ok()); assertEquals("session=two", result.cookie);
    }
    @Test public void retryCarriesTheSameManualSendIdOverHttp() throws Exception {
        PendingReply attempt = PendingReply.create("Teste de resposta"); AtomicInteger calls = new AtomicInteger();
        server.createContext("/api/conversas/wa_1/responder", exchange -> {
            try {
                JSONObject body = new JSONObject(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                assertEquals(attempt.id, body.getString("manualSendId")); assertEquals(attempt.text, body.getString("text")); calls.incrementAndGet();
                byte[] response = "{\"ok\":true,\"duplicate\":true,\"enviado\":false}".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200, response.length); exchange.getResponseBody().write(response);
            } catch (Exception error) { throw new RuntimeException(error); } finally { exchange.close(); }
        });
        assertFalse(ConversationData.sent(api.reply("wa_1", attempt.text, attempt.id, "session=one").json));
        assertFalse(ConversationData.sent(api.reply("wa_1", attempt.text, attempt.id, "session=one").json)); assertEquals(2, calls.get());
    }
    @Test public void redirectDoesNotForwardSessionOrReportSuccess() throws Exception {
        AtomicInteger leaked = new AtomicInteger();
        server.createContext("/api/conversas", exchange -> {
            exchange.getResponseHeaders().add("Location", "/other-host"); exchange.sendResponseHeaders(302, -1); exchange.close();
        });
        server.createContext("/other-host", exchange -> { leaked.incrementAndGet(); exchange.sendResponseHeaders(200, -1); exchange.close(); });
        ApiClient.Result result = api.conversations("session=private"); assertFalse(result.ok()); assertEquals(302, result.status); assertEquals(0, leaked.get());
    }
    @Test public void htmlOutageHasReadableErrorAndIsNotSuccess() throws Exception {
        server.createContext("/api/conversas", exchange -> {
            byte[] body = "<html>Bad Gateway</html>".getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(502, body.length); exchange.getResponseBody().write(body); exchange.close();
        });
        ApiClient.Result result = api.conversations("session=one"); assertFalse(result.ok()); assertTrue(result.error().contains("indisponível"));
    }
}
