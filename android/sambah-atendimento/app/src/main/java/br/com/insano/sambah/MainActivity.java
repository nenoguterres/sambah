package br.com.insano.sambah;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.ArrayAdapter;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ListView;
import android.widget.ScrollView;
import android.widget.TextView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    static final String EXTRA_ALERT_ID = "alertId";
    static final String EXTRA_CONVERSATION_ID = "conversationId";
    private static final int BG = Color.rgb(15, 20, 27), SURFACE = Color.rgb(28, 37, 49);
    private static final int TEXT = Color.rgb(242, 245, 249), MUTED = Color.rgb(173, 185, 201), ORANGE = Color.rgb(255, 157, 64);
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private final ApiClient api = new ApiClient();
    private final Set<String> sending = new HashSet<>();
    private final Set<String> updatingStatus = new HashSet<>();
    private SessionStore session;
    private LinearLayout loginPanel, workPanel, inboxPanel, chatPanel, messageList;
    private TextView statusText, emptyText, conversationHeader, chatStatus;
    private EditText usernameInput, passwordInput, phoneInput, searchInput, replyInput;
    private Button loginButton, logoutButton, notificationButton, replyButton, resolveButton, retryButton, openFilter, allFilter;
    private ScrollView messageScroll;
    private ListView inboxList;
    private ArrayAdapter<String> inboxAdapter;
    private JSONArray allItems = new JSONArray();
    private List<JSONObject> visibleItems = new ArrayList<>();
    private String selectedId = "", historyFingerprint = "";
    private long selectedVersion, selectionToken, requestToken;
    private boolean showAll, destroyed, started, refreshingInbox, refreshingChat, restoringDraft, selectedClosed;

    private final Runnable refresh = new Runnable() {
        @Override public void run() {
            if (started && loggedIn()) { loadInbox(); refreshConversation(); }
            if (started) main.postDelayed(this, 10000);
        }
    };
    private final BroadcastReceiver updates = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!loggedIn() && workPanel.getVisibility() == View.VISIBLE) { expireUi(); return; }
            if (started && loggedIn()) { loadInbox(); refreshConversation(); }
        }
    };

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        session = new SessionStore(this);
        buildScreen();
        if (loggedIn()) {
            showWork(); startMonitoring();
            String saved = state == null ? "" : state.getString("conversation", "");
            if (!saved.isEmpty()) openConversation(saved);
            openFromIntent(getIntent());
        } else showLogin();
    }
    @Override protected void onStart() {
        super.onStart(); started = true;
        IntentFilter filter = new IntentFilter(AlertPollingService.ACTION_ALERTS_UPDATED);
        androidx.core.content.ContextCompat.registerReceiver(this, updates, filter, androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED);
        main.post(refresh);
    }
    @Override protected void onStop() {
        started = false; saveDraft(); main.removeCallbacks(refresh);
        try { unregisterReceiver(updates); } catch (IllegalArgumentException ignored) { }
        super.onStop();
    }
    @Override protected void onDestroy() {
        destroyed = true; main.removeCallbacksAndMessages(null); executor.shutdownNow(); super.onDestroy();
    }
    @Override protected void onSaveInstanceState(Bundle state) {
        saveDraft(); state.putString("conversation", selectedId); super.onSaveInstanceState(state);
    }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); openFromIntent(intent); }
    @Override public void onBackPressed() {
        if (!selectedId.isEmpty()) showInbox(); else super.onBackPressed();
    }

    private void buildScreen() {
        LinearLayout root = column(); root.setBackgroundColor(BG);
        root.setPadding(dp(16), dp(12), dp(16), dp(12));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(dp(16) + bars.left, dp(12) + bars.top, dp(16) + bars.right, dp(12) + bars.bottom);
                return insets;
            });
        }
        LinearLayout titleRow = row();
        TextView title = label("SamBah", 26, true); title.setTextColor(ORANGE);
        titleRow.addView(title, new LinearLayout.LayoutParams(0, dp(48), 1));
        notificationButton = button("Alertas", false); notificationButton.setOnClickListener(v -> enableNotifications());
        titleRow.addView(notificationButton, new LinearLayout.LayoutParams(dp(84), dp(48)));
        logoutButton = button("Sair", false); logoutButton.setOnClickListener(v -> logout());
        titleRow.addView(logoutButton, new LinearLayout.LayoutParams(dp(64), dp(48)));
        root.addView(titleRow, wrap());
        statusText = label("Atendimento no teu celular", 13, false); statusText.setTextColor(MUTED);
        statusText.setPadding(0, dp(4), 0, dp(12)); root.addView(statusText, wrap());

        loginPanel = column();
        TextView intro = label("Teu atendimento, onde tu estiveres.", 22, true); loginPanel.addView(intro, spaced());
        usernameInput = input("Usuário do SamBah"); usernameInput.setSingleLine(true);
        usernameInput.setText(session.prefs.getString("username", "")); loginPanel.addView(usernameInput, spaced());
        passwordInput = input("Senha"); passwordInput.setSingleLine(true);
        passwordInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD); loginPanel.addView(passwordInput, spaced());
        phoneInput = input("Telefone do atendente"); phoneInput.setInputType(InputType.TYPE_CLASS_PHONE);
        phoneInput.setText(session.phone()); loginPanel.addView(phoneInput, spaced());
        loginButton = button("Entrar e ativar alertas", true); loginButton.setOnClickListener(v -> login()); loginPanel.addView(loginButton, spaced());
        TextView version = label("SamBah 1.1.0 · Atendimento Android", 12, false); version.setTextColor(MUTED); loginPanel.addView(version, spaced());
        root.addView(loginPanel, new LinearLayout.LayoutParams(-1, 0, 1));

        workPanel = column(); inboxPanel = column();
        searchInput = input("Buscar nome ou telefone"); searchInput.setSingleLine(true);
        searchInput.addTextChangedListener(watcher(() -> renderInbox())); inboxPanel.addView(searchInput, wrap());
        LinearLayout filters = row();
        openFilter = button("Abertas", true); allFilter = button("Todas", false);
        openFilter.setOnClickListener(v -> { showAll = false; renderInbox(); });
        allFilter.setOnClickListener(v -> { showAll = true; renderInbox(); });
        filters.addView(openFilter, new LinearLayout.LayoutParams(0, dp(48), 1));
        filters.addView(allFilter, new LinearLayout.LayoutParams(0, dp(48), 1)); inboxPanel.addView(filters, spaced());
        emptyText = label("Carregando conversas…", 16, false); emptyText.setPadding(0, dp(24), 0, dp(12)); inboxPanel.addView(emptyText, wrap());
        inboxAdapter = new ArrayAdapter<String>(this, android.R.layout.simple_list_item_1, new ArrayList<>()) {
            @Override public View getView(int position, View old, ViewGroup parent) {
                TextView view = (TextView) super.getView(position, old, parent);
                view.setTextColor(TEXT); view.setTextSize(16); view.setPadding(dp(12), dp(18), dp(12), dp(18));
                view.setBackground(rounded(SURFACE)); return view;
            }
        };
        inboxList = new ListView(this); inboxList.setAdapter(inboxAdapter); inboxList.setDividerHeight(dp(6));
        inboxList.setOnItemClickListener((parent, view, position, id) -> { if (position < visibleItems.size()) openConversation(visibleItems.get(position).optString("id")); });
        inboxPanel.addView(inboxList, new LinearLayout.LayoutParams(-1, 0, 1));
        Button refreshButton = button("Atualizar conversas", false); refreshButton.setOnClickListener(v -> loadInbox()); inboxPanel.addView(refreshButton, spaced());
        workPanel.addView(inboxPanel, new LinearLayout.LayoutParams(-1, 0, 1));

        chatPanel = column(); Button back = button("Voltar às conversas", false); back.setOnClickListener(v -> showInbox()); chatPanel.addView(back, wrap());
        conversationHeader = label("Abrindo conversa…", 18, true); chatPanel.addView(conversationHeader, spaced());
        chatStatus = label("", 13, false); chatStatus.setTextColor(MUTED); chatPanel.addView(chatStatus, spaced());
        retryButton = button("Preparar nova tentativa", false); retryButton.setVisibility(View.GONE);
        retryButton.setOnClickListener(v -> prepareNewAttempt()); chatPanel.addView(retryButton, spaced());
        messageScroll = new ScrollView(this); messageScroll.setFillViewport(true);
        messageList = column(); messageList.setPadding(0, dp(10), 0, dp(10)); messageScroll.addView(messageList, new ScrollView.LayoutParams(-1, -2));
        chatPanel.addView(messageScroll, new LinearLayout.LayoutParams(-1, 0, 1));
        replyInput = input("Escreva a resposta"); replyInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        replyInput.setMinLines(1); replyInput.setMaxLines(4); replyInput.addTextChangedListener(watcher(this::saveDraft)); chatPanel.addView(replyInput, spaced());
        LinearLayout actions = row(); replyButton = button("Responder", true); resolveButton = button("Concluir", false);
        replyButton.setOnClickListener(v -> sendReply()); resolveButton.setOnClickListener(v -> confirmResolve());
        actions.addView(replyButton, new LinearLayout.LayoutParams(0, dp(52), 1)); actions.addView(resolveButton, new LinearLayout.LayoutParams(0, dp(52), 1)); chatPanel.addView(actions, spaced());
        workPanel.addView(chatPanel, new LinearLayout.LayoutParams(-1, 0, 1));
        root.addView(workPanel, new LinearLayout.LayoutParams(-1, 0, 1)); setContentView(root);
    }

    private void login() {
        String username = usernameInput.getText().toString().trim(), password = passwordInput.getText().toString();
        String phone = phoneInput.getText().toString().replaceAll("\\D", "");
        if (username.isEmpty() || password.isEmpty() || phone.length() < 10) { statusText.setText("Preencha usuário, senha e telefone do atendente."); return; }
        loginButton.setEnabled(false); statusText.setText("Entrando no SamBah…");
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.login(username, password);
                if (result.status == 401) throw new Exception("Confira o usuário e a senha.");
                if (!result.ok() || result.cookie.isEmpty()) throw new Exception(result.error());
                ui(() -> {
                    session.login(username, phone, result.cookie); passwordInput.setText(""); loginButton.setEnabled(true);
                    showWork(); startMonitoring(); loadInbox(); openFromIntent(getIntent());
                    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                            && !session.prefs.getBoolean("notification_asked", false)) enableNotifications();
                });
            } catch (Exception error) { ui(() -> { loginButton.setEnabled(true); statusText.setText("Não entrou: " + readable(error)); }); }
        });
    }
    private void loadInbox() {
        if (!loggedIn() || refreshingInbox) return;
        refreshingInbox = true;
        String identity = session.identity(), cookie = session.cookie();
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.conversations(cookie); check(result, identity, cookie);
                JSONArray items = result.json.optJSONArray("items");
                ui(() -> {
                    refreshingInbox = false; if (!current(identity)) return;
                    allItems = items == null ? new JSONArray() : items; renderInbox();
                    statusText.setText(notificationsEnabled() ? "Conectado · conversas atualizadas" : "Conectado · ative os alertas do Android");
                });
            } catch (Exception error) { ui(() -> { refreshingInbox = false; if (current(identity)) statusText.setText("Sem atualização: " + readable(error)); }); }
        });
    }
    private void renderInbox() {
        if (searchInput == null) return;
        visibleItems = ConversationData.visible(allItems, searchInput.getText().toString(), showAll);
        inboxAdapter.clear();
        for (JSONObject item : visibleItems) {
            String prefix = item.optBoolean("unread") ? "● " : "";
            String last = item.optString("ultimaMensagem", "Sem mensagem de texto").replace('\n', ' ');
            if (last.length() > 110) last = last.substring(0, 110) + "…";
            inboxAdapter.add(prefix + ConversationData.name(item) + "\n" + last);
        }
        inboxAdapter.notifyDataSetChanged(); emptyText.setText("Nenhuma conversa " + (showAll ? "encontrada." : "aberta."));
        emptyText.setVisibility(visibleItems.isEmpty() ? View.VISIBLE : View.GONE);
        openFilter.setAlpha(showAll ? .55f : 1); allFilter.setAlpha(showAll ? 1 : .55f);
    }
    private void openConversation(String id) {
        if (id == null || id.isEmpty() || !loggedIn()) return;
        saveDraft(); selectedId = id; selectedVersion = 0; selectionToken++; refreshingChat = false; historyFingerprint = "";
        messageList.removeAllViews(); conversationHeader.setText("Abrindo conversa…"); chatStatus.setText("");
        inboxPanel.setVisibility(View.GONE); chatPanel.setVisibility(View.VISIBLE);
        restoreDraft(); updateActions(); refreshConversation();
        getSystemService(NotificationManager.class).cancel("conversation:" + id, 101);
    }
    private void refreshConversation() {
        if (selectedId.isEmpty() || !loggedIn() || refreshingChat) return;
        refreshingChat = true;
        String id = selectedId, identity = session.identity(), cookie = session.cookie();
        long token = selectionToken, request = ++requestToken;
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.conversation(id, cookie); check(result, identity, cookie);
                JSONObject conversation = result.json.optJSONObject("conversa");
                if (conversation == null) throw new Exception("Conversa não encontrada.");
                ui(() -> {
                    if (!selected(identity, id, token) || request != requestToken) return;
                    refreshingChat = false; renderConversation(conversation);
                    if (conversation.optBoolean("unread")) markRead(id, identity, cookie, conversation.optLong("version"));
                });
            } catch (Exception error) { ui(() -> {
                if (!selected(identity, id, token) || request != requestToken) return;
                refreshingChat = false; chatStatus.setText("Não atualizou: " + readable(error)); updateActions();
            }); }
        });
    }
    private void renderConversation(JSONObject conversation) {
        selectedVersion = conversation.optLong("version", 0); selectedClosed = ConversationData.closed(conversation);
        conversationHeader.setText(ConversationData.name(conversation) + "\n" + conversation.optString("telefone"));
        JSONArray messages = conversation.optJSONArray("mensagens");
        String fingerprint = messages == null ? "[]" : messages.toString();
        if (!fingerprint.equals(historyFingerprint)) {
            boolean atBottom = historyFingerprint.isEmpty() || messageScroll.getScrollY() + messageScroll.getHeight() >= messageList.getHeight() - dp(100);
            int oldScroll = messageScroll.getScrollY(); historyFingerprint = fingerprint; messageList.removeAllViews();
            for (int i = 0; messages != null && i < messages.length(); i++) {
                JSONObject message = messages.optJSONObject(i); if (message == null) continue;
                boolean outgoing = ConversationData.outgoing(message);
                LinearLayout bubble = column(); bubble.setPadding(dp(12), dp(10), dp(12), dp(10));
                bubble.setBackground(rounded(outgoing ? Color.rgb(71, 47, 29) : SURFACE));
                TextView body = label(ConversationData.body(message), 16, false); body.setTextIsSelectable(true); bubble.addView(body, wrap());
                String delivery = ConversationData.delivery(message);
                String time = message.optString("createdAt");
                if (time.length() >= 16) {
                    try { time = java.time.Instant.parse(time).atZone(java.time.ZoneId.systemDefault()).format(java.time.format.DateTimeFormatter.ofPattern("dd/MM HH:mm")); }
                    catch (Exception ignored) { time = ""; }
                }
                TextView meta = label((outgoing ? "Você · " : "Cliente · ") + time + (delivery.isEmpty() ? "" : " · " + delivery), 11, false);
                meta.setTextColor(MUTED); bubble.addView(meta, spaced());
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-2, -2); params.topMargin = dp(8);
                params.gravity = outgoing ? Gravity.END : Gravity.START;
                if (outgoing) params.leftMargin = dp(20); else params.rightMargin = dp(20); messageList.addView(bubble, params);
            }
            if (messageList.getChildCount() == 0) messageList.addView(label("Sem histórico de mensagens.", 15, false));
            messageScroll.post(() -> { if (!destroyed) { if (atBottom) messageScroll.fullScroll(View.FOCUS_DOWN); else messageScroll.scrollTo(0, oldScroll); } });
        }
        updateActions();
    }
    private void markRead(String id, String identity, String cookie, long version) {
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.action(id, "read", version, cookie); check(result, identity, cookie);
                JSONObject conversation = result.json.optJSONObject("conversa");
                ui(() -> { if (current(identity) && id.equals(selectedId) && conversation != null) selectedVersion = Math.max(selectedVersion, conversation.optLong("version")); });
            } catch (Exception ignored) { /* Reading is retried on the next successful refresh. */ }
        });
    }
    private void sendReply() {
        if (selectedId.isEmpty() || selectedVersion == 0 || sending.contains(selectedId) || updatingStatus.contains(selectedId)) return;
        String id = selectedId, identity = session.identity(), cookie = session.cookie();
        PendingReply stored = PendingReply.restore(session.prefs.getString(session.pendingKey(id), ""));
        String text = replyInput.getText().toString().trim(); if (text.isEmpty() && stored == null) return;
        PendingReply attempt = stored == null ? PendingReply.create(text) : stored;
        // Persist before sending, so a process death cannot turn a retry into a second send.
        if (!session.prefs.edit().putString(session.pendingKey(id), attempt.serialize()).putString(session.draftKey(id), attempt.text).commit()) {
            chatStatus.setText("Não foi possível salvar o envio. Libere espaço no celular."); return;
        }
        sending.add(id); restoreDraft(); updateActions(); chatStatus.setText("Enviando resposta…");
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.reply(id, attempt.text, attempt.id, cookie); check(result, identity, cookie);
                ui(() -> {
                    sending.remove(id); if (!current(identity)) return;
                    if (ConversationData.sent(result.json)) {
                        session.prefs.edit().remove(session.pendingKey(id)).remove(session.draftKey(id)).apply();
                        if (id.equals(selectedId)) { restoreDraft(); chatStatus.setText("Resposta enviada ao WhatsApp."); }
                    } else {
                        // A timeout can happen after delivery. Only a definitive rejection releases the ID.
                        if (ConversationData.rejected(result.json)) session.prefs.edit().remove(session.pendingKey(id)).apply();
                        if (id.equals(selectedId)) { restoreDraft(); chatStatus.setText(ConversationData.failureText(result.json)); }
                    }
                    if (id.equals(selectedId)) { updateActions(); reloadConversation(); } loadInbox();
                });
            } catch (Exception error) { ui(() -> {
                sending.remove(id); if (!current(identity)) return;
                if (id.equals(selectedId)) { updateActions(); chatStatus.setText("Sem confirmação do envio. Toque em Verificar envio para consultar a mesma tentativa."); }
            }); }
        });
    }
    private void confirmResolve() {
        if (selectedVersion == 0 || sending.contains(selectedId) || updatingStatus.contains(selectedId)) return;
        if (selectedClosed) { changeStatus("reopen"); return; }
        if (PendingReply.restore(session.prefs.getString(session.pendingKey(selectedId), "")) != null) {
            chatStatus.setText("Verifique o envio pendente antes de concluir."); return;
        }
        new AlertDialog.Builder(this).setTitle("Concluir atendimento?").setMessage("A conversa continuará disponível em Todas.")
                .setNegativeButton("Voltar", null).setPositiveButton("Concluir", (dialog, which) -> changeStatus("resolve")).show();
    }
    private void prepareNewAttempt() {
        String id = selectedId, identity = session.identity();
        if (id.isEmpty() || sending.contains(id)) return;
        new AlertDialog.Builder(this).setTitle("Preparar outra tentativa?")
                .setMessage("A confirmação anterior não chegou. Confira o histórico: se o cliente já recebeu, outra tentativa pode repetir a mensagem.")
                .setNegativeButton("Continuar verificando", null)
                .setPositiveButton("Preparar", (dialog, which) -> {
                    if (!current(identity) || !id.equals(selectedId)) return;
                    session.prefs.edit().remove(session.pendingKey(id)).apply(); restoreDraft(); updateActions();
                    chatStatus.setText("Resposta pronta. Confira o histórico antes de tocar em Responder.");
                }).show();
    }
    private void changeStatus(String action) {
        String id = selectedId, identity = session.identity(), cookie = session.cookie(); long version = selectedVersion;
        updatingStatus.add(id); updateActions();
        executor.execute(() -> {
            try {
                ApiClient.Result result = api.action(id, action, version, cookie); check(result, identity, cookie);
                ui(() -> { updatingStatus.remove(id); if (!current(identity)) return; if (id.equals(selectedId)) { chatStatus.setText("resolve".equals(action) ? "Atendimento concluído." : "Atendimento reaberto."); reloadConversation(); updateActions(); } loadInbox(); });
            } catch (Exception error) { ui(() -> { updatingStatus.remove(id); if (current(identity) && id.equals(selectedId)) { chatStatus.setText(readable(error)); updateActions(); reloadConversation(); } }); }
        });
    }
    private void saveDraft() {
        if (restoringDraft || selectedId.isEmpty() || replyInput == null || !loggedIn()) return;
        session.prefs.edit().putString(session.draftKey(selectedId), replyInput.getText().toString()).apply();
    }
    private void restoreDraft() {
        restoringDraft = true;
        PendingReply pending = PendingReply.restore(session.prefs.getString(session.pendingKey(selectedId), ""));
        replyInput.setText(pending == null ? session.prefs.getString(session.draftKey(selectedId), "") : pending.text);
        replyInput.setSelection(replyInput.length()); restoringDraft = false;
    }
    private void updateActions() {
        boolean ready = selectedVersion > 0 && !sending.contains(selectedId) && !updatingStatus.contains(selectedId);
        boolean pending = PendingReply.restore(session.prefs.getString(session.pendingKey(selectedId), "")) != null;
        replyInput.setEnabled(ready && !selectedClosed && !pending);
        replyButton.setEnabled(ready && !selectedClosed); replyButton.setText(pending ? "Verificar envio" : "Responder");
        retryButton.setVisibility(pending && ready && !selectedClosed ? View.VISIBLE : View.GONE);
        resolveButton.setEnabled(ready); resolveButton.setText(selectedClosed ? "Reabrir" : "Concluir");
    }
    private void showInbox() {
        saveDraft(); selectedId = ""; selectionToken++; selectedVersion = 0; refreshingChat = false;
        chatPanel.setVisibility(View.GONE); inboxPanel.setVisibility(View.VISIBLE);
        ((android.view.inputmethod.InputMethodManager) getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(replyInput.getWindowToken(), 0);
        loadInbox();
    }
    private void reloadConversation() { refreshingChat = false; requestToken++; refreshConversation(); }
    private void openFromIntent(Intent intent) {
        if (intent == null || !loggedIn()) return;
        String id = intent.getStringExtra(EXTRA_CONVERSATION_ID), alertId = intent.getStringExtra(EXTRA_ALERT_ID);
        intent.removeExtra(EXTRA_CONVERSATION_ID); intent.removeExtra(EXTRA_ALERT_ID);
        if (id != null && !id.isEmpty()) openConversation(id);
        if (alertId != null && !alertId.isEmpty()) {
            String cookie = session.cookie(); executor.execute(() -> { try { api.markAlertRead(alertId, cookie); } catch (Exception ignored) { } });
        }
    }
    private void check(ApiClient.Result result, String identity, String cookie) throws Exception {
        if (result.status == 401) {
            if (session.expire(identity)) ui(this::expireUi);
            throw new Exception("Sessão encerrada. Entre novamente.");
        }
        if (!result.ok()) throw new Exception(result.error());
        session.refreshCookie(cookie, result);
    }
    private void expireUi() {
        stopService(new Intent(this, AlertPollingService.class)); selectedId = ""; selectionToken++; sending.clear(); updatingStatus.clear();
        getSystemService(NotificationManager.class).cancelAll();
        allItems = new JSONArray(); renderInbox(); messageList.removeAllViews(); replyInput.setText("");
        showLogin(); statusText.setText("Sessão encerrada. Entre novamente.");
    }
    private void logout() {
        String cookie = session.cookie(); saveDraft(); session.expire(session.identity()); expireUi();
        executor.execute(() -> { try { api.logout(cookie); } catch (Exception ignored) { } });
    }
    private void showLogin() { loginPanel.setVisibility(View.VISIBLE); workPanel.setVisibility(View.GONE); logoutButton.setVisibility(View.GONE); notificationButton.setVisibility(View.GONE); }
    private void showWork() {
        loginPanel.setVisibility(View.GONE); workPanel.setVisibility(View.VISIBLE); logoutButton.setVisibility(View.VISIBLE); notificationButton.setVisibility(View.VISIBLE);
        chatPanel.setVisibility(View.GONE); inboxPanel.setVisibility(View.VISIBLE); statusText.setText("Conectando ao atendimento…");
    }
    private void startMonitoring() {
        try { startForegroundService(new Intent(this, AlertPollingService.class)); }
        catch (RuntimeException error) { statusText.setText("Abra o app para reativar os alertas."); }
    }
    private boolean notificationsEnabled() { return getSystemService(NotificationManager.class).areNotificationsEnabled(); }
    private void enableNotifications() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                && !session.prefs.getBoolean("notification_asked", false)) {
            session.prefs.edit().putBoolean("notification_asked", true).apply(); requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 10);
        } else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
    }
    private boolean loggedIn() { return !session.cookie().isEmpty(); }
    private boolean current(String identity) { return !destroyed && loggedIn() && identity.equals(session.identity()); }
    private boolean selected(String identity, String id, long token) { return current(identity) && selectedId.equals(id) && selectionToken == token; }
    private void ui(Runnable action) { main.post(() -> { if (!destroyed && !isFinishing()) action.run(); }); }
    private static String readable(Exception error) {
        if (error instanceof SocketTimeoutException) return "A conexão demorou. Vou tentar atualizar novamente.";
        if (error instanceof java.io.IOException) return "Confira a internet. Vou tentar atualizar novamente.";
        return error.getMessage() == null ? "Tente novamente." : error.getMessage();
    }
    private TextWatcher watcher(Runnable action) { return new TextWatcher() {
        public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
        public void onTextChanged(CharSequence s, int start, int before, int count) { }
        public void afterTextChanged(Editable s) { action.run(); }
    }; }
    private LinearLayout column() { LinearLayout v = new LinearLayout(this); v.setOrientation(LinearLayout.VERTICAL); return v; }
    private LinearLayout row() { LinearLayout v = new LinearLayout(this); v.setOrientation(LinearLayout.HORIZONTAL); v.setGravity(Gravity.CENTER_VERTICAL); return v; }
    private GradientDrawable rounded(int color) { GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(12)); return d; }
    private TextView label(String text, int size, boolean bold) { TextView v = new TextView(this); v.setText(text); v.setTextColor(TEXT); v.setTextSize(size); if (bold) v.setTypeface(v.getTypeface(), Typeface.BOLD); return v; }
    private EditText input(String hint) { EditText v = new EditText(this); v.setHint(hint); v.setHintTextColor(MUTED); v.setTextColor(TEXT); v.setTextSize(16); v.setPadding(dp(12), dp(12), dp(12), dp(12)); v.setBackground(rounded(SURFACE)); return v; }
    private Button button(String text, boolean primary) { Button v = new Button(this); v.setText(text); v.setAllCaps(false); v.setTextSize(14); v.setTextColor(primary ? BG : TEXT); v.setBackgroundTintList(android.content.res.ColorStateList.valueOf(primary ? ORANGE : SURFACE)); v.setMinHeight(dp(48)); return v; }
    private LinearLayout.LayoutParams wrap() { return new LinearLayout.LayoutParams(-1, -2); }
    private LinearLayout.LayoutParams spaced() { LinearLayout.LayoutParams p = wrap(); p.topMargin = dp(10); return p; }
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
}
