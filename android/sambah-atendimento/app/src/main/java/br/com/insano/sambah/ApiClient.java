package br.com.insano.sambah;

import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

/** Uses the same authenticated API as the desktop inbox. */
final class ApiClient {
    static final String BASE_URL = "https://api.insanofoodtruck.com.br";
    private final String baseUrl;
    ApiClient() { this(BASE_URL); }
    ApiClient(String baseUrl) { this.baseUrl = baseUrl; }

    static final class Result {
        final int status;
        final JSONObject json;
        final String cookie;
        Result(int status, JSONObject json, String cookie) {
            this.status = status; this.json = json; this.cookie = cookie;
        }
        boolean ok() { return status >= 200 && status < 300 && json.optBoolean("ok", false); }
        String error() {
            if (status == 401) return "Sessão encerrada. Entre novamente.";
            if (status == 403) return "Teu usuário não tem acesso a esta ação.";
            if (status == 409) return "A conversa mudou. Atualize antes de concluir.";
            if (status >= 500) return "O servidor está indisponível. Tente novamente em instantes.";
            String code = json.optString("error", "");
            String message = json.optString("message", "");
            return !message.isEmpty() ? message : (!code.isEmpty() ? code : "Não foi possível comunicar com o SamBah.");
        }
    }
    Result login(String username, String password) throws Exception {
        return request("POST", "/api/auth/login", new JSONObject().put("username", username).put("password", password), "");
    }
    Result session(String cookie) throws Exception { return request("GET", "/api/auth/me", null, cookie); }
    Result logout(String cookie) throws Exception { return request("POST", "/api/auth/logout", new JSONObject(), cookie); }
    Result conversations(String cookie) throws Exception { return request("GET", "/api/conversas", null, cookie); }
    Result alerts(String phone, String cookie) throws Exception {
        return request("GET", "/api/call-center/alerts?phone=" + encode(phone) + "&unreadOnly=true", null, cookie);
    }
    Result conversation(String id, String cookie) throws Exception {
        return request("GET", "/api/conversas/" + encode(id), null, cookie);
    }
    Result reply(String id, String text, String manualSendId, String cookie) throws Exception {
        return request("POST", "/api/conversas/" + encode(id) + "/responder",
                new JSONObject().put("text", text).put("manualSendId", manualSendId), cookie);
    }
    Result action(String id, String action, long version, String cookie) throws Exception {
        JSONObject body = new JSONObject();
        if (version > 0) body.put("expectedVersion", version);
        return request("POST", "/api/conversas/" + encode(id) + "/" + action, body, cookie);
    }
    Result markAlertRead(String id, String cookie) throws Exception {
        return request("POST", "/api/call-center/alerts/" + encode(id) + "/read", new JSONObject(), cookie);
    }
    Result request(String method, String path, JSONObject payload, String cookie) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(baseUrl + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod(method);
            connection.setConnectTimeout(10000);
            connection.setReadTimeout(15000);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("User-Agent", "SamBah-Android/1.1.0");
            if (cookie != null && !cookie.isEmpty()) connection.setRequestProperty("Cookie", cookie);
            if (payload != null) {
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream output = connection.getOutputStream()) { output.write(bytes); }
            }
            int status = connection.getResponseCode();
            String setCookie = connection.getHeaderField("Set-Cookie");
            String newCookie = setCookie == null ? "" : setCookie.split(";", 2)[0];
            String raw = readAll(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
            JSONObject json;
            try { json = raw.isEmpty() ? new JSONObject() : new JSONObject(raw); }
            catch (org.json.JSONException ignored) {
                json = new JSONObject().put("ok", false).put("message", "O servidor não respondeu corretamente. Tente novamente.");
            }
            return new Result(status, json, newCookie);
        } finally { connection.disconnect(); }
    }
    private static String readAll(InputStream input) throws Exception {
        if (input == null) return "";
        try (InputStream stream = input; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int size;
            while ((size = stream.read(buffer)) != -1) {
                if (output.size() + size > 8 * 1024 * 1024) throw new java.io.IOException("Histórico muito grande. Tente novamente.");
                output.write(buffer, 0, size);
            }
            return output.toString("UTF-8").trim();
        }
    }
    private static String encode(String value) {
        try { return URLEncoder.encode(value, "UTF-8").replace("+", "%20"); }
        catch (java.io.UnsupportedEncodingException impossible) { throw new AssertionError(impossible); }
    }
}
