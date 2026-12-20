package br.com.insano.sambah;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import static org.junit.Assert.*;

public class ConversationDataTest {
    @Test public void readConversationRemainsInInboxAndClosedHistoryIsAccessible() throws Exception {
        JSONObject read = new JSONObject("{\"id\":\"wa_1\",\"nome\":\"Kazuko\",\"unread\":false,\"status\":\"em_atendimento\"}");
        JSONObject closed = new JSONObject("{\"id\":\"wa_2\",\"status\":\"finalizada\"}");
        JSONArray list = new JSONArray().put(read).put(closed);
        assertEquals(1, ConversationData.visible(list, "", false).size());
        assertEquals("wa_1", ConversationData.visible(list, "", false).get(0).getString("id"));
        assertEquals(2, ConversationData.visible(list, "", true).size());
    }
    @Test public void searchAcceptsAccentsAndFormattedPhone() throws Exception {
        JSONArray items = new JSONArray().put(new JSONObject("{\"id\":\"wa_1\",\"nome\":\"João\",\"telefone\":\"5551980413745\"}"));
        assertEquals(1, ConversationData.visible(items, "joao", false).size());
        assertEquals(1, ConversationData.visible(items, "98041-3745", false).size());
        assertTrue(ConversationData.visible(items, "outro", false).isEmpty());
    }
    @Test public void failedDuplicateIsNeverReportedAsSent() throws Exception {
        assertFalse(ConversationData.sent(new JSONObject("{\"ok\":true,\"duplicate\":true,\"enviado\":false}")));
        assertTrue(ConversationData.sent(new JSONObject("{\"ok\":true,\"duplicate\":true,\"enviado\":true}")));
        assertEquals("Enviada ao WhatsApp", ConversationData.delivery(new JSONObject("{\"direction\":\"out\",\"sent\":true,\"status\":\"sent\"}")));
    }
    @Test public void nonTextMessagesRemainVisibleAndTranscriptionIsUsed() throws Exception {
        assertEquals("[Imagem recebida]", ConversationData.body(new JSONObject("{\"type\":\"image\"}")));
        assertEquals("Quero falar com Neno", ConversationData.body(new JSONObject("{\"type\":\"audio\",\"transcricao\":\"Quero falar com Neno\"}")));
    }
    @Test public void retryAfterProcessRecreationUsesSameIdAndText() {
        PendingReply original = PendingReply.create("Boa noite!");
        PendingReply restored = PendingReply.restore(original.serialize());
        assertNotNull(restored); assertEquals(original.id, restored.id); assertEquals(original.text, restored.text);
        assertNotEquals(original.id, PendingReply.create("Boa noite!").id);
        assertNull(PendingReply.restore("corrompido"));
    }
    @Test public void timeoutNeverReleasesAttemptAsThoughItWereRejected() throws Exception {
        assertFalse(ConversationData.rejected(new JSONObject("{\"enviado\":false,\"message\":{\"status\":\"send_failed\",\"httpStatus\":null}}")));
        assertFalse(ConversationData.rejected(new JSONObject("{\"enviado\":false,\"duplicate\":true,\"message\":{\"status\":\"sending\"}}")));
        assertTrue(ConversationData.rejected(new JSONObject("{\"enviado\":false,\"message\":{\"status\":\"meta_error\",\"httpStatus\":400}}")));
    }
}
