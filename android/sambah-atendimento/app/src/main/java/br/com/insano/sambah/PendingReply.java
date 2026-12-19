package br.com.insano.sambah;

import org.json.JSONObject;
import java.util.UUID;

/** The ID survives network retries and activity/process recreation. */
final class PendingReply {
    final String id;
    final String text;
    PendingReply(String id, String text) { this.id = id; this.text = text; }
    static PendingReply create(String text) { return new PendingReply("android:" + UUID.randomUUID(), text); }
    static PendingReply restore(String value) {
        try {
            JSONObject json = new JSONObject(value);
            String id = json.optString("id"), text = json.optString("text");
            return id.isEmpty() || text.isEmpty() ? null : new PendingReply(id, text);
        } catch (Exception ignored) { return null; }
    }
    String serialize() {
        try { return new JSONObject().put("id", id).put("text", text).toString(); }
        catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
    }
}
