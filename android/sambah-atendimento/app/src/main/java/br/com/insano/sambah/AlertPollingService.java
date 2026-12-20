package br.com.insano.sambah;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/** Keeps the operator's messaging session continuous between SamBah desktop and Android. */
public final class AlertPollingService extends Service {
    static final String ACTION_ALERTS_UPDATED = "br.com.insano.sambah.ALERTS_UPDATED";
    private static final String SERVICE_CHANNEL = "sambah_service", ALERT_CHANNEL = "sambah_alerts";
    private static final int SERVICE_NOTIFICATION_ID = 100;
    private ScheduledExecutorService scheduler;
    private SessionStore session;
    private final ApiClient api = new ApiClient();
    private String lastStatus = "";

    @Override public void onCreate() {
        super.onCreate(); session = new SessionStore(this); createChannels();
        Notification notification = serviceNotification("Conectando ao atendimento…");
        if (Build.VERSION.SDK_INT >= 34) startForeground(SERVICE_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        else startForeground(SERVICE_NOTIFICATION_ID, notification);
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (session.cookie().isEmpty()) { stopSelf(); return START_NOT_STICKY; }
        if (scheduler == null || scheduler.isShutdown()) {
            scheduler = Executors.newSingleThreadScheduledExecutor();
            scheduler.scheduleWithFixedDelay(this::pollSafely, 0, 10, TimeUnit.SECONDS);
        }
        return START_STICKY;
    }
    @Override public void onDestroy() {
        if (scheduler != null) scheduler.shutdownNow(); scheduler = null; super.onDestroy();
    }
    @Override public void onTimeout(int startId, int type) { stopSelf(); }
    @Override public IBinder onBind(Intent intent) { return null; }

    private void pollSafely() {
        String identity = session.identity(), cookie = session.cookie();
        if (cookie.isEmpty()) { stopSelf(); return; }
        try {
            ApiClient.Result result = api.conversations(cookie);
            if (result.status == 401) { expire(identity); return; }
            if (!result.ok()) throw new IllegalStateException(result.error());
            session.refreshCookie(cookie, result);
            if (!identity.equals(session.identity()) || Thread.currentThread().isInterrupted()) return;
            JSONArray items = result.json.optJSONArray("items");
            Map<String, JSONObject> unread = new HashMap<>();
            for (int i = 0; items != null && i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null || !item.optBoolean("unread") || ConversationData.closed(item)) continue;
                String id = item.optString("id"); if (!id.isEmpty()) unread.put(id, item);
            }
            Set<String> previous = new HashSet<>(session.prefs.getStringSet("seen_messages", Collections.emptySet()));
            Set<String> current = new HashSet<>();
            NotificationManager manager = getSystemService(NotificationManager.class);
            NotificationChannel channel = manager.getNotificationChannel(ALERT_CHANNEL);
            boolean enabled = manager.areNotificationsEnabled() && channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
            for (Map.Entry<String, JSONObject> entry : unread.entrySet()) {
                if (!identity.equals(session.identity()) || Thread.currentThread().isInterrupted()) return;
                JSONObject item = entry.getValue();
                String stamp = entry.getKey() + "|" + item.optString("lastInboundMessageId", item.optString("ultimaInteracao", item.optString("updatedAt")));
                if (previous.contains(stamp)) current.add(stamp);
                else if (enabled) { showMessage(item); current.add(stamp); }
            }
            // Do not consume an alert while Android has notifications disabled.
            if (!identity.equals(session.identity()) || Thread.currentThread().isInterrupted()) return;
            session.prefs.edit().putStringSet("seen_messages", current).putLong("monitor_last_success", System.currentTimeMillis()).apply();
            for (android.service.notification.StatusBarNotification active : manager.getActiveNotifications()) {
                String tag = active.getTag();
                if (tag != null && tag.startsWith("conversation:") && !unread.containsKey(tag.substring("conversation:".length()))) manager.cancel(tag, 101);
            }
            updateStatus(enabled ? "Recebendo mensagens de atendimento" : "Notificações desativadas no Android");
            sendBroadcast(new Intent(ACTION_ALERTS_UPDATED).setPackage(getPackageName()));
        } catch (Exception error) {
            if (identity.equals(session.identity()) && !session.cookie().isEmpty()) updateStatus("Sem atualização · aguardando conexão");
        }
    }
    private void expire(String identity) {
        if (!session.expire(identity)) return;
        getSystemService(NotificationManager.class).cancelAll();
        sendBroadcast(new Intent(ACTION_ALERTS_UPDATED).setPackage(getPackageName()));
        stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
        getSystemService(NotificationManager.class).notify(102, new Notification.Builder(this, SERVICE_CHANNEL)
                .setSmallIcon(R.drawable.ic_sambah).setContentTitle("SamBah · entre novamente")
                .setContentText("A sessão encerrou. Abra o aplicativo para continuar recebendo mensagens.")
                .setContentIntent(openIntent("", "")).setAutoCancel(true).build());
    }
    private void showMessage(JSONObject item) {
        String id = item.optString("id"), message = item.optString("ultimaMensagem", "Nova mensagem de atendimento");
        Notification publicVersion = new Notification.Builder(this, ALERT_CHANNEL).setSmallIcon(R.drawable.ic_sambah)
                .setContentTitle("SamBah").setContentText("Nova mensagem de atendimento").build();
        Notification notification = new Notification.Builder(this, ALERT_CHANNEL)
                .setSmallIcon(R.drawable.ic_sambah).setContentTitle(ConversationData.name(item)).setContentText(message)
                .setStyle(new Notification.BigTextStyle().bigText(message)).setCategory(Notification.CATEGORY_MESSAGE)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion)
                .setContentIntent(openIntent(id, "")).setAutoCancel(true).build();
        getSystemService(NotificationManager.class).notify("conversation:" + id, 101, notification);
    }
    private PendingIntent openIntent(String conversationId, String alertId) {
        Intent open = new Intent(this, MainActivity.class)
                .setData(Uri.parse("sambah://conversation/" + Uri.encode(conversationId)))
                .putExtra(MainActivity.EXTRA_CONVERSATION_ID, conversationId).putExtra(MainActivity.EXTRA_ALERT_ID, alertId)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private void updateStatus(String value) {
        if (value.equals(lastStatus)) return; lastStatus = value;
        getSystemService(NotificationManager.class).notify(SERVICE_NOTIFICATION_ID, serviceNotification(value));
    }
    private Notification serviceNotification(String value) {
        return new Notification.Builder(this, SERVICE_CHANNEL).setSmallIcon(R.drawable.ic_sambah).setContentTitle("SamBah ativo")
                .setContentText(value).setContentIntent(openIntent("", "")).setOngoing(true).setOnlyAlertOnce(true).build();
    }
    private void createChannels() {
        NotificationManager manager = getSystemService(NotificationManager.class);
        NotificationChannel service = new NotificationChannel(SERVICE_CHANNEL, "SamBah ativo", NotificationManager.IMPORTANCE_LOW);
        service.setDescription("Conexão do atendimento entre o SamBah e este celular"); manager.createNotificationChannel(service);
        NotificationChannel alerts = new NotificationChannel(ALERT_CHANNEL, "Mensagens de atendimento", NotificationManager.IMPORTANCE_HIGH);
        alerts.setDescription("Clientes com mensagens não lidas no SamBah"); alerts.enableVibration(true); manager.createNotificationChannel(alerts);
    }
}
