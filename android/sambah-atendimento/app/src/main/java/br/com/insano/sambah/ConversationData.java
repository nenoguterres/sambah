package br.com.insano.sambah;

import org.json.JSONArray;
import org.json.JSONObject;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;

final class ConversationData {
    static List<JSONObject> visible(JSONArray items, String query, boolean all) {
        List<JSONObject> result = new ArrayList<>();
        String search = normalize(query);
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null || item.optString("id").isEmpty()) continue;
            if (!all && closed(item)) continue;
            String haystack = normalize(item.optString("nome") + " " + item.optString("telefone"));
            String digits = search.replaceAll("\\D", "");
            boolean phoneMatches = digits.length() >= 4 && item.optString("telefone").replaceAll("\\D", "").contains(digits);
            if (!haystack.contains(search) && !phoneMatches) continue;
            result.add(item);
        }
        result.sort(Comparator.comparing((JSONObject item) -> item.optString("ultimaInteracao", item.optString("updatedAt"))).reversed());
        return result;
    }
    static boolean closed(JSONObject item) {
        String status = item.optString("status");
        return "finalizada".equals(status) || "resolvido".equals(status) || "arquivada".equals(status);
    }
    static String name(JSONObject item) {
        String name = item.optString("nome").trim();
        return name.isEmpty() ? item.optString("telefone", "Cliente WhatsApp") : name;
    }
    static String body(JSONObject message) {
        for (String key : new String[]{"text", "body", "message", "conteudo", "transcricao"}) {
            String value = message.optString(key).trim();
            if (!value.isEmpty()) return value;
        }
        switch (message.optString("type", message.optString("tipo"))) {
            case "audio": return "[Áudio recebido — transcrição indisponível]";
            case "image": return "[Imagem recebida]";
            case "video": return "[Vídeo recebido]";
            case "document": return "[Documento recebido]";
            case "sticker": return "[Figurinha recebida]";
            default: return "[Mensagem sem texto]";
        }
    }
    static boolean outgoing(JSONObject message) {
        String direction = message.optString("direction", message.optString("direcao"));
        return "out".equals(direction) || "saida".equals(direction);
    }
    static String delivery(JSONObject message) {
        if (!outgoing(message)) return "";
        String status = message.optString("status");
        if ("read".equals(status) || "lida".equals(status)) return "Lida";
        if ("delivered".equals(status) || "entregue".equals(status)) return "Entregue";
        if (message.optBoolean("sent") || "sent".equals(status)) return "Enviada ao WhatsApp";
        if ("sending".equals(status)) return "Aguardando confirmação";
        return "Envio não confirmado";
    }
    static boolean sent(JSONObject result) { return result.optBoolean("enviado", false); }
    private static String normalize(String value) {
        return Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "").toLowerCase(Locale.ROOT).trim();
    }
    private ConversationData() {}
}
