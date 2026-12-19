package br.com.insano.sambah;

import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import static org.junit.Assert.*;

public class ApiClientTest {
    private MockWebServer server;
    private ApiClient api;
    @Before public void start() throws Exception {
        server = new MockWebServer(); server.start();
        String url = server.url("/").toString(); api = new ApiClient(url.substring(0, url.length() - 1));
    }
    @After public void stop() throws Exception { server.shutdown(); }
    @Test public void cookieIsSentAndRefreshedWithoutItsAttributes() throws Exception {
        server.enqueue(new MockResponse().setBody("{\"ok\":true,\"items\":[]}")
                .addHeader("Set-Cookie", "session=two; HttpOnly; Secure; Path=/"));
        ApiClient.Result result = api.conversations("session=one");
        assertTrue(result.ok()); assertEquals("session=two", result.cookie);
        assertEquals("session=one", server.takeRequest().getHeader("Cookie"));
    }
    @Test public void retryCarriesTheSameManualSendIdOverHttp() throws Exception {
        PendingReply attempt = PendingReply.create("Teste de resposta");
        for (int i = 0; i < 2; i++) {
            server.enqueue(new MockResponse().setBody("{\"ok\":true,\"duplicate\":true,\"enviado\":false}"));
            assertFalse(ConversationData.sent(api.reply("wa_1", attempt.text, attempt.id, "session=one").json));
            RecordedRequest request = server.takeRequest();
            JSONObject body = new JSONObject(request.getBody().readUtf8());
            assertEquals(attempt.id, body.getString("manualSendId")); assertEquals(attempt.text, body.getString("text"));
            assertEquals("/api/conversas/wa_1/responder", request.getPath());
        }
    }
    @Test public void redirectDoesNotForwardSessionOrReportSuccess() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(302).addHeader("Location", server.url("/other-host")));
        server.enqueue(new MockResponse().setBody("{\"ok\":true}"));
        ApiClient.Result result = api.conversations("session=private");
        assertFalse(result.ok()); assertEquals(302, result.status); assertEquals(1, server.getRequestCount());
    }
    @Test public void htmlOutageHasReadableErrorAndIsNotSuccess() throws Exception {
        server.enqueue(new MockResponse().setResponseCode(502).setBody("<html>Bad Gateway</html>"));
        ApiClient.Result result = api.conversations("session=one"); assertFalse(result.ok()); assertTrue(result.error().contains("indisponível"));
    }
    @Test public void completingConversationUsesExistingRouteAndExpectedVersion() throws Exception {
        server.enqueue(new MockResponse().setBody("{\"ok\":true,\"conversa\":{\"version\":8}}"));
        assertTrue(api.action("wa_1", "resolve", 7, "session=one").ok());
        RecordedRequest request = server.takeRequest();
        assertEquals("/api/conversas/wa_1/resolve", request.getPath());
        assertEquals(7, new JSONObject(request.getBody().readUtf8()).getInt("expectedVersion"));
    }
}
