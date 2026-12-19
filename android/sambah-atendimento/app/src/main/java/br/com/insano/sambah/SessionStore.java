package br.com.insano.sambah;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.UUID;

final class SessionStore {
    static final String PREFS = "sambah_android";
    final SharedPreferences prefs;
    SessionStore(Context context) { prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    String cookie() { return prefs.getString("cookie", ""); }
    String identity() { return prefs.getString("session_identity", "legacy"); }
    String phone() { return prefs.getString("operator_phone", "5551980413745"); }
    synchronized void login(String username, String phone, String cookie) {
        prefs.edit().putString("username", username).putString("operator_phone", phone)
                .putString("cookie", cookie).putString("session_identity", UUID.randomUUID().toString())
                .remove("seen_alerts").remove("seen_messages").apply();
    }
    void refreshCookie(String requestedCookie, ApiClient.Result result) {
        synchronized (SessionStore.class) {
            if (!result.cookie.isEmpty() && requestedCookie.equals(cookie())) prefs.edit().putString("cookie", result.cookie).apply();
        }
    }
    boolean expire(String requestedIdentity) {
        synchronized (SessionStore.class) {
            if (!identity().equals(requestedIdentity)) return false;
            prefs.edit().remove("cookie").putString("session_identity", UUID.randomUUID().toString()).apply();
            return true;
        }
    }
    String draftKey(String conversationId) { return "draft:" + prefs.getString("username", "") + ":" + conversationId; }
    String pendingKey(String conversationId) { return "pending:" + prefs.getString("username", "") + ":" + conversationId; }
}
