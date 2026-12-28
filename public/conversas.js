const state = {
  items: [],
  summary: {},
  selectedId: "",
  selectedConversation: null,
  conversationRequest: 0,
  filter: "all",
  query: "",
  activeRole: "",
  activeUser: "",
  refreshing: false,
  sending: false,
  drafts: new Map(),
  pushSubscription: null,
  pendingSends: new Map(),
  deletingMessageIds: new Set(),
  lastAttentionTotal: 0,
  connectionError: false,
  wakeLock: null,
  reloadingForUpdate: false
};

const SAMBAH_CONVERSAS_VERSION = "2.0.0";
const SAMBAH_CONVERSAS_ASSET_VERSION = "20261228-conversas-2";
const SAMBAH_CONVERSAS_TITLE = "SamBah Central";
const listEl = document.querySelector("#conversationList");
const chatEl = document.querySelector("#chatPane");
const searchInput = document.querySelector("#searchInput");
const refreshButton = document.querySelector("#refreshButton");
const resetQueueButton = document.querySelector("#resetQueueButton");
const connectionStatusEl = document.querySelector("#connectionStatus");
const humanAlertPanelEl = document.querySelector("#humanAlertPanel");
const pushPanelEl = document.querySelector("#pushPanel");
const ACTION_ENDPOINTS = {
  read: "/read",
  unread: "/unread",
  claim: "/claim",
  release: "/release",
  transfer: "/transfer",
  resolve: "/resolve",
  reopen: "/reopen",
  waiting: "/waiting",
  archive: "/archive",
  messages: "/messages"
};
refreshButton?.addEventListener("click", refreshInbox);
resetQueueButton?.addEventListener("click", resetInitialQueue);
searchInput?.addEventListener("input", (event) => {
  state.query = event.target.value;
  renderList();
});
document.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((item) => item.classList.toggle("active", item === button));
    renderList();
  });
});

init();
setInterval(refreshInbox, 15000);
setInterval(checkForRelease, 5 * 60 * 1000);
window.addEventListener("online", () => refreshInbox({ initial: false }));
window.addEventListener("offline", () => {
  state.connectionError = true;
  renderConnectionStatus();
});
window.addEventListener("pageshow", () => refreshInbox({ initial: false }));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  requestScreenWakeLock();
  refreshInbox({ initial: false });
  navigator.serviceWorker?.getRegistration?.().then((registration) => registration?.update?.()).catch(() => {});
});

async function authFetch(url, options = {}) {
  const response = await fetch(url, options);
  if (response.status !== 401) return response;
  const loginUrl = "/login?next=/conversas";
  if (typeof window.__sambahNavigateToLogin === "function") window.__sambahNavigateToLogin(loginUrl);
  else window.location.assign(loginUrl);
  const error = new Error("Sessão expirada");
  error.sessionRedirect = true;
  throw error;
}

async function init() {
  const authenticated = await loadActiveUser();
  if (!authenticated) return;
  await registerServiceWorker();
  await recoverPushSubscription();
  await requestScreenWakeLock();
  await checkForRelease();
  await refreshInbox({ initial: true });
}

async function checkForRelease() {
  try {
    const response = await authFetch("/api/releases/current", { cache: "no-store" });
    const release = await response.json();
    if (!release.ok || release.version === SAMBAH_CONVERSAS_VERSION) return;
    const banner = document.createElement("section");
    banner.className = "release-update-banner";
    banner.innerHTML = `<strong>Atualização ${escapeHtml(release.version)} disponível</strong><button type="button">Atualizar agora</button>`;
    banner.querySelector("button")?.addEventListener("click", async () => {
      const registration = await navigator.serviceWorker?.getRegistration?.();
      await registration?.update?.();
      location.reload();
    });
    document.body.prepend(banner);
  } catch {}
}

async function loadActiveUser() {
  try {
    const response = await authFetch("/api/auth/me", { cache: "no-store" });
    if (!response.ok) return true;
    const data = await response.json();
    state.activeRole = data.user?.role || "ADMIN";
    state.activeUser = data.user?.username || data.user?.displayName || "operador";
    if (resetQueueButton) resetQueueButton.hidden = state.activeRole !== "ADMIN";
    return true;
  } catch (error) {
    if (error.sessionRedirect) return false;
    state.activeRole = "";
    state.activeUser = "";
    return true;
  }
}

async function refreshInbox({ initial = false } = {}) {
  if (state.refreshing) return;
  state.refreshing = true;
  refreshButton?.classList.add("spinning");
  if (initial && !state.items.length) listEl.innerHTML = `<div class="loading">Carregando...</div>`;
  const listScroll = listEl.scrollTop;
  const messageEl = chatEl.querySelector("#messageList");
  const wasNearBottom = messageEl ? messageEl.scrollHeight - messageEl.scrollTop - messageEl.clientHeight < 120 : true;
  const messageScroll = messageEl?.scrollTop || 0;
  try {
    await loadWhatsappStatus();
    const response = await authFetch("/api/conversas", { cache: "no-store" });
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || "Erro ao carregar conversas");
    state.items = data.items || [];
    state.summary = data.summary || {};
    state.connectionError = false;
    updateCounters();
    const requestedId = new URLSearchParams(location.search).get("conversationId") || "";
    if (!state.selectedId && requestedId) state.selectedId = requestedId;
    renderList();
    listEl.scrollTop = listScroll;
    if (state.selectedId) await openConversation(state.selectedId, { silent: true, wasNearBottom, messageScroll });
    renderPushPanel();
  } catch (error) {
    if (error.sessionRedirect) return;
    state.connectionError = true;
    renderConnectionStatus();
    if (!state.items.length) listEl.innerHTML = `<div class="loading">${escapeHtml(error.message || "Nao foi possivel carregar.")}</div>`;
  } finally {
    state.refreshing = false;
    refreshButton?.classList.remove("spinning");
  }
}

async function loadWhatsappStatus() {
  try {
    const response = await authFetch("/admin/whatsapp/status", { cache: "no-store" });
    state.whatsappStatus = response.ok ? await response.json() : {};
  } catch {
    state.whatsappStatus = {};
  }
  renderConnectionStatus();
}

function renderConnectionStatus() {
  if (!connectionStatusEl) return;
  if (state.connectionError || navigator.onLine === false) {
    connectionStatusEl.className = "connection-status warn";
    connectionStatusEl.innerHTML = "<strong>Reconectando</strong><span>O SamBah tentará novamente automaticamente.</span>";
    return;
  }
  const status = state.whatsappStatus || {};
  const ready = status.configured === true && status.sendEnabled === true;
  connectionStatusEl.className = `connection-status ${ready ? "ok" : "warn"}`;
  connectionStatusEl.innerHTML = `<strong>${ready ? "Meta pronto" : "Meta em atenção"}</strong><span>envio=${Boolean(status.sendEnabled)} | inbox=${Boolean(status.receivingActive)}</span>`;
}

function updateCounters() {
  for (const [key, value] of Object.entries(state.summary || {})) {
    const el = document.querySelector(`[data-count="${key}"]`);
    if (el) el.textContent = String(value || 0);
  }
  updateAttentionAlert();
}

function updateAttentionAlert() {
  const attentionItems = state.items.filter((item) => item.unread === true || item.status === "humano");
  const total = attentionItems.length;
  document.title = total > 0 ? `(${total}) ${SAMBAH_CONVERSAS_TITLE}` : SAMBAH_CONVERSAS_TITLE;
  updateAppBadge(total);
  if (!humanAlertPanelEl) return;
  if (!total) {
    humanAlertPanelEl.innerHTML = "";
    humanAlertPanelEl.classList.remove("pulse");
    state.lastAttentionTotal = 0;
    return;
  }
  const first = attentionItems[0] || {};
  const waitingMinutes = minutesSince(first.ultimaInteracao || first.updatedAt || first.createdAt);
  const waitingLabel = waitingMinutes >= 10 ? ` · ATRASADO ${waitingMinutes} min` : waitingMinutes > 0 ? ` · aguardando ${waitingMinutes} min` : " · agora";
  humanAlertPanelEl.innerHTML = `
    <strong><span class="human-alert-count">${total}</span> ${total === 1 ? "atendimento precisa" : "atendimentos precisam"} de resposta</strong>
    <span>${escapeHtml(first.nome || "Cliente WhatsApp")}${escapeHtml(waitingLabel)} · ${escapeHtml(first.ultimaMensagem || "Nova conversa aguardando")}</span>
    <div class="human-alert-actions">
      <button type="button" data-alert-focus="${escapeAttr(first.id || "")}">Responder agora</button>
    </div>
  `;
  if (total > state.lastAttentionTotal) {
    humanAlertPanelEl.classList.remove("pulse");
    void humanAlertPanelEl.offsetWidth;
    humanAlertPanelEl.classList.add("pulse");
    showLocalHumanNotification(first);
  }
  state.lastAttentionTotal = total;
  humanAlertPanelEl.querySelector("[data-alert-focus]")?.addEventListener("click", (event) => {
    const id = event.currentTarget.dataset.alertFocus;
    if (id) openConversation(id);
  });
}

async function showLocalHumanNotification(conversation = {}) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const options = {
    body: `${conversation.nome || "Cliente WhatsApp"}: ${conversation.ultimaMensagem || "Nova conversa aguardando"}`,
    tag: `sambah-human-${conversation.id || "pending"}`,
    renotify: true,
    data: { url: `/conversas?conversationId=${encodeURIComponent(conversation.id || "")}` }
  };
  try {
    const registration = await navigator.serviceWorker?.ready;
    if (registration?.showNotification) await registration.showNotification("SamBah: atendimento humano", options);
    else new Notification("SamBah: atendimento humano", options);
  } catch {}
}

function minutesSince(value) {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return 0;
  return Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
}

function updateAppBadge(total) {
  try {
    if (total > 0 && typeof navigator.setAppBadge === "function") navigator.setAppBadge(total);
    if (total <= 0 && typeof navigator.clearAppBadge === "function") navigator.clearAppBadge();
  } catch {}
}

function renderList() {
  const items = state.items.filter(matchesFilter).filter(matchesSearch);
  if (!items.length) {
    listEl.innerHTML = `<div class="loading">Nenhuma conversa neste filtro.</div>`;
    return;
  }
  listEl.innerHTML = items.map((item) => `
    <button class="conversation-item${item.id === state.selectedId ? " selected" : ""}${item.unread ? " unread" : ""}" type="button" data-id="${escapeAttr(item.id)}">
      <span class="avatar">${escapeHtml(initialsFor(item.nome || item.telefone || "WA"))}</span>
      <span class="conversation-main">
        <span class="conversation-top"><strong>${escapeHtml(item.nome || "Cliente WhatsApp")}</strong><small>${formatTime(item.ultimaInteracao || item.updatedAt || item.createdAt)}</small></span>
        <span class="conversation-preview">${escapeHtml(item.ultimaMensagem || "Sem mensagem")}</span>
        <span class="conversation-tags">
          <em>${escapeHtml(labelStatus(item.status))}</em>
          ${item.unread ? "<em class=\"tag-unread\">Não lida</em>" : ""}
          ${item.assignedOperatorName ? `<em>${escapeHtml(item.assignedOperatorName)}</em>` : ""}
        </span>
      </span>
    </button>
  `).join("");
  listEl.querySelectorAll("[data-id]").forEach((button) => button.addEventListener("click", () => openConversation(button.dataset.id)));
}

async function openConversation(id, { silent = false, wasNearBottom = true, messageScroll = 0 } = {}) {
  const request = ++state.conversationRequest;
  state.selectedId = id;
  renderList();
  if (!silent && chatEl.dataset.conversationId !== id) {
    delete chatEl.dataset.conversationId;
    state.selectedConversation = null;
    chatEl.innerHTML = `<div class="empty-state"><strong>Carregando conversa...</strong></div>`;
  }
  try {
    const response = await authFetch(`/api/conversas/${encodeURIComponent(id)}`, { cache: "no-store" });
    const data = await response.json();
    if (request !== state.conversationRequest || state.selectedId !== id) return;
    if (!data.ok) throw new Error(data.error || "Conversa nao encontrada");
    state.selectedConversation = data.conversa;
    renderChat(data.conversa, { wasNearBottom, messageScroll });
    if (!silent) document.dispatchEvent(new CustomEvent("sambah:conversation-opened", { detail: { id: data.conversa.id } }));
    if (data.conversa.unread) await postConversationAction(id, "read", { quiet: true });
    await acknowledgeOpenAlert(id);
  } catch (error) {
    if (error.sessionRedirect || request !== state.conversationRequest || state.selectedId !== id) return;
    if (silent && chatEl.dataset.conversationId === id) {
      state.connectionError = true;
      renderConnectionStatus();
      return;
    }
    delete chatEl.dataset.conversationId;
    chatEl.innerHTML = `<div class="empty-state"><strong>${escapeHtml(error.message || "Falha ao abrir conversa")}</strong></div>`;
  }
}

function renderChat(conversa, { wasNearBottom = true, messageScroll = 0 } = {}) {
  const messages = conversa.mensagens || [];
  const draft = loadDraft(conversa.id);
  const sameConversation = chatEl.dataset.conversationId === conversa.id && chatEl.querySelector("#replyText");
  const markup = `
    <header class="chat-header">
      <span class="avatar large">${escapeHtml(initialsFor(conversa.nome || conversa.telefone || "WA"))}</span>
      <div class="chat-title">
        <strong>${escapeHtml(conversa.nome || "Cliente WhatsApp")}</strong>
        <small>${escapeHtml(conversa.telefone || "")} · ${escapeHtml(labelStatus(conversa.status))} · Responsável: ${escapeHtml(conversa.assignedOperatorName || "sem responsável")} · Lida por: ${escapeHtml(conversa.readBy || "-")}</small>
      </div>
      <div class="chat-actions">
        <button class="chat-menu-button" type="button" data-toggle-menu title="Acoes">...</button>
        <div class="action-menu" id="actionMenu">${renderActionMenu(conversa)}</div>
      </div>
    </header>
    <section class="message-list" id="messageList">${messages.map(renderMessage).join("") || `<div class="day-marker">Sem histórico ainda</div>`}</section>
    <section class="reply-panel">
      <textarea id="replyText" rows="2" placeholder="Escreve tua resposta pelo SamBah...">${escapeHtml(draft)}</textarea>
      <button class="send-button" type="button" id="sendReply"${state.sending ? " disabled" : ""}>Enviar</button>
    </section>
    <p class="reply-status" id="replyStatus"></p>
  `;
  if (sameConversation) {
    // Atualize histórico/cabeçalho sem desconectar o textarea, foco, cursor ou IME.
    const updated = document.createElement("template");
    updated.innerHTML = markup;
    const menuOpen = chatEl.querySelector("#actionMenu")?.classList.contains("open");
    for (const selector of [".chat-header", "#messageList"]) {
      chatEl.querySelector(selector)?.replaceWith(updated.content.querySelector(selector));
    }
    if (menuOpen) chatEl.querySelector("#actionMenu")?.classList.add("open");
    bindChat(conversa, { bindReply: false });
  } else {
    chatEl.innerHTML = markup;
    chatEl.dataset.conversationId = conversa.id;
    bindChat(conversa);
  }
  const messageEl = chatEl.querySelector("#messageList");
  if (messageEl) messageEl.scrollTop = wasNearBottom ? messageEl.scrollHeight : messageScroll;
}

function bindChat(conversa, { bindReply = true } = {}) {
  chatEl.querySelector("[data-toggle-menu]")?.addEventListener("click", () => chatEl.querySelector("#actionMenu")?.classList.toggle("open"));
  chatEl.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => handleAction(conversa, button.dataset.action)));
  chatEl.querySelectorAll("[data-delete-message]").forEach((button) => {
    button.addEventListener("click", () => {
      deleteMessage(conversa.id, button.dataset.deleteMessage);
    });
  });
  if (!bindReply) return;
  const reply = chatEl.querySelector("#replyText");
  reply?.addEventListener("input", () => saveDraft(conversa.id, reply.value));
  reply?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    sendReply(conversa.id);
  });
  chatEl.querySelector("#sendReply")?.addEventListener("click", () => sendReply(conversa.id));
}

function renderActionMenu(conversa) {
  const actions = [];
  if (conversa.unread) actions.push(["read", "Marcar como lida"]);
  else actions.push(["unread", "Marcar como não lida"]);
  if (canClaim(conversa)) actions.push(["claim", "Assumir atendimento"]);
  if (conversa.assignedOperatorPhone) actions.push(["release", "Liberar atendimento"], ["transfer", "Transferir atendimento"]);
  if (!["finalizada", "resolvido", "arquivada"].includes(conversa.status)) actions.push(["waiting", "Aguardando cliente"], ["resolve", "Finalizar atendimento"]);
  if (["finalizada", "resolvido", "arquivada"].includes(conversa.status)) actions.push(["reopen", "Reabrir atendimento"]);
  if (conversa.status !== "arquivada") actions.push(["archive", "Arquivar"]);
  actions.push(["event-form", "Abrir formulário de evento"]);
  if (state.activeRole === "ADMIN") actions.push(["clear", "Limpar histórico"]);
  if (state.activeRole === "ADMIN" && conversa.canDelete === true) actions.push(["delete-conversation", "Excluir conversa"]);
  return actions.map(([action, label]) => {
    if (action === "delete-conversation") return `<button type="button" data-action="delete-conversation">${escapeHtml(label)}</button>`;
    return `<button type="button" data-action="${action}">${escapeHtml(label)}</button>`;
  }).join("");
}

async function handleAction(conversa, action) {
  if (action === "event-form") {
    window.open(`/evento/insano?conversationId=${encodeURIComponent(conversa.id)}&phone=${encodeURIComponent(conversa.telefone || "")}`, "_blank", "noopener");
    return;
  }
  if (action === "delete" || action === "delete-conversation") return deleteConversation(conversa.id);
  if (action === "clear") return clearHistory(conversa.id);
  const body = { expectedVersion: conversa.version || 0 };
  if (action === "transfer") {
    const target = window.prompt("Telefone do operador destino");
    if (!target) return;
    body.targetOperatorPhone = target;
  }
  await postConversationAction(conversa.id, action, { body });
}

async function postConversationAction(id, action, { body = {}, quiet = false } = {}) {
  const status = chatEl.querySelector("#replyStatus");
  try {
    const response = await authFetch(`/api/conversas/${encodeURIComponent(id)}${ACTION_ENDPOINTS[action] || `/${action}`}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || "action_failed");
    if (!quiet && status) status.textContent = "Ação salva.";
    await refreshInbox({ initial: false });
  } catch (error) {
    if (error.sessionRedirect) return;
    if (status) status.textContent = error.message || "Falha na ação.";
  }
}

async function sendReply(id) {
  if (state.sending || chatEl.dataset.conversationId !== id) return;
  const textarea = chatEl.querySelector("#replyText");
  const status = chatEl.querySelector("#replyStatus");
  const originalText = textarea?.value || "";
  const text = originalText.trim();
  if (!text) return;
  state.sending = true;
  const sendButton = chatEl.querySelector("#sendReply");
  if (sendButton) sendButton.disabled = true;
  // Uma resposta de rede perdida não significa que o envio falhou.
  const pending = state.pendingSends.get(id);
  const manualSendId = pending?.text === text ? pending.manualSendId
    : `manual:${id}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  state.pendingSends.set(id, { text, manualSendId });
  status.textContent = "Enviando...";
  try {
    const response = await authFetch(`/api/conversas/${encodeURIComponent(id)}/responder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, manualSendId })
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || data.reason || "send_failed");
    const result = data.message?.status || data.reason;
    const accepted = result ? ["sent", "delivered", "read"].includes(result) : data.enviado === true;
    if (accepted || isFailedStatus(result) || result === "mock_logged") state.pendingSends.delete(id);
    if (accepted && (loadDraft(id) || textarea.value) === originalText) {
      clearDraft(id);
      const current = chatEl.querySelector("#replyText");
      if (chatEl.dataset.conversationId === id && current?.value === originalText) current.value = "";
    }
    status.textContent = accepted ? "Envio aceito. Confira a entrega no histórico."
      : result === "sending" ? "Envio em andamento." : manualSendFailureText(data);
    await refreshInbox({ initial: false });
  } catch (error) {
    if (error.sessionRedirect) return;
    status.textContent = "Envio não confirmado. Verifique o histórico antes de tentar novamente.";
  } finally {
    state.sending = false;
    const currentSendButton = chatEl.querySelector("#sendReply");
    if (currentSendButton) currentSendButton.disabled = false;
  }
}

async function clearHistory(id) {
  if (!window.confirm("Limpar todo o histórico desta conversa?")) return;
  const response = await authFetch(`/api/conversas/${encodeURIComponent(id)}${ACTION_ENDPOINTS.messages}`, { method: "DELETE" });
  const data = await response.json();
  if (!data.ok) window.alert(data.error || "Falha ao limpar histórico.");
  await refreshInbox({ initial: false });
}

async function deleteMessage(conversationId, messageId) {
  const operationId = `${conversationId}:${messageId}`;
  if (!conversationId || !messageId || state.deletingMessageIds.has(operationId)) return;
  if (!window.confirm("Excluir esta mensagem do histórico? Apenas ADMIN pode fazer isso.")) return;
  const status = chatEl.querySelector("#replyStatus");
  state.deletingMessageIds.add(operationId);
  setDeleteMessageButtonState(messageId, true);
  if (status) status.textContent = "Excluindo mensagem...";
  try {
    const response = await authFetch(`/api/conversas/${encodeURIComponent(conversationId)}/mensagens/${encodeURIComponent(messageId)}`, {
      method: "DELETE"
    });
    const data = await response.json();
    if (!data.ok) throw new Error(messageDeleteErrorMessage(response.status, data.error));
    if (status) status.textContent = "Mensagem excluída por ADMIN.";
    await refreshInbox({ initial: false });
  } catch (error) {
    if (error.sessionRedirect) return;
    if (status) status.textContent = error.message || "Não foi possível excluir a mensagem.";
  } finally {
    state.deletingMessageIds.delete(operationId);
    setDeleteMessageButtonState(messageId, false);
  }
}

async function deleteConversation(id) {
  if (!window.confirm("Tem certeza que deseja excluir esta conversa inteira?")) return;
  try {
    const response = await authFetch(`/api/conversas/${encodeURIComponent(id)}`, { method: "DELETE" });
    const data = await response.json();
    if (!data.ok) throw new Error(conversationDeleteErrorMessage(data.error, data.reason));
    state.selectedId = "";
    state.selectedConversation = null;
    await refreshInbox({ initial: false });
  } catch (error) {
    if (error.sessionRedirect) return;
    window.alert(error.message || "Falha ao excluir conversa.");
  }
}

function setDeleteMessageButtonState(messageId, disabled) {
  chatEl.querySelectorAll("[data-delete-message]").forEach((button) => {
    if (button.dataset.deleteMessage === messageId) button.disabled = disabled;
  });
}

function messageDeleteErrorMessage(status, error = "") {
  if (status === 403 || error === "admin_required") return "Somente administrador pode excluir mensagens";
  if (status === 404 || error === "message_not_found") return "Mensagem não encontrada";
  if (status === 409) return "A mensagem foi alterada por outro atendimento. Atualize a conversa e tente novamente.";
  return "Não foi possível excluir a mensagem.";
}

function conversationDeleteErrorMessage(error = "", reason = "") {
  if (reason === "conversa_ativa" || error === "conversation_not_deletable") return "Esta conversa ainda está ativa e não pode ser excluída.";
  if (error === "admin_required") return "Somente administrador pode excluir a conversa.";
  if (error === "conversation_not_found") return "Conversa não encontrada.";
  return "Não foi possível excluir a conversa.";
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register(`/sambah-conversas-sw.js?v=${SAMBAH_CONVERSAS_ASSET_VERSION}`);
    await registration.update();
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (state.reloadingForUpdate) return;
      state.reloadingForUpdate = true;
      location.reload();
    });
  } catch {}
}

async function requestScreenWakeLock() {
  if (!("wakeLock" in navigator) || document.visibilityState !== "visible" || state.wakeLock) return;
  try {
    state.wakeLock = await navigator.wakeLock.request("screen");
    state.wakeLock.addEventListener("release", () => {
      state.wakeLock = null;
    }, { once: true });
  } catch {
    state.wakeLock = null;
  }
}

function renderPushPanel() {
  if (!pushPanelEl) return;
  pushPanelEl.innerHTML = `<button type="button" id="enablePush">Ativar alertas neste dispositivo</button>`;
  pushPanelEl.querySelector("#enablePush")?.addEventListener("click", enablePush);
}

function scrollMessagesToBottom() {
  const list = chatEl.querySelector("#messageList");
  if (list) list.scrollTop = list.scrollHeight;
  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}

function playHumanAlertSound() {
  try {
    const audio = new Audio();
    audio.volume = 0.15;
  } catch {}
}

async function enablePush() {
  if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) return;
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return;
  const result = await ensurePushSubscription();
  window.alert(result.ok ? "Alertas ativados neste dispositivo." : result.message || "Não foi possível ativar alertas.");
}

async function recoverPushSubscription() {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
  try {
    await ensurePushSubscription();
  } catch {}
}

async function ensurePushSubscription() {
  const keyResult = await (await authFetch("/api/call-center/push/public-key")).json();
  if (!keyResult.publicKey) return { ok: false, message: "Chave Web Push não configurada." };
  const registration = await navigator.serviceWorker.ready;
  const expectedKey = urlBase64ToUint8Array(keyResult.publicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !pushSubscriptionUsesKey(subscription, expectedKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey
    });
  }
  const payload = subscription.toJSON();
  payload.deviceId = deviceId();
  const response = await authFetch("/api/call-center/push/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json();
  if (data.ok && keyResult.keyId) localStorage.setItem("sambah:push:keyId", keyResult.keyId);
  return { ok: data.ok === true, message: data.ok ? "" : "Não foi possível ativar alertas." };
}

function pushSubscriptionUsesKey(subscription, expectedKey) {
  const current = subscription?.options?.applicationServerKey;
  if (!current) return false;
  const currentBytes = new Uint8Array(current);
  if (currentBytes.length !== expectedKey.length) return false;
  return currentBytes.every((value, index) => value === expectedKey[index]);
}

async function acknowledgeOpenAlert(conversationId) {
  try {
    const result = await (await authFetch("/api/call-center/alerts?unreadOnly=true", { cache: "no-store" })).json();
    const alert = (result.alerts || []).find((item) => item.conversationId === conversationId);
    if (alert) await authFetch(`/api/call-center/alerts/${encodeURIComponent(alert.id)}/acknowledge`, { method: "POST" });
  } catch {}
}

function matchesFilter(item) {
  if (state.filter === "queue" || state.filter === "all") return !["finalizada", "resolvido", "arquivada"].includes(item.status);
  if (state.filter === "history") return ["finalizada", "resolvido", "arquivada"].includes(item.status);
  if (state.filter === "unread") return item.unread === true;
  if (state.filter === "human") return item.status === "humano";
  if (state.filter === "inProgress") return item.status === "em_atendimento";
  if (state.filter === "resolved") return ["finalizada", "resolvido"].includes(item.status);
  return true;
}

function matchesSearch(item) {
  const query = normalizeText(state.query);
  if (!query) return true;
  return normalizeText(`${item.nome || ""} ${item.telefone || ""} ${item.ultimaMensagem || ""}`).includes(query);
}

function canClaim(conversa) {
  return !conversa.assignedOperatorPhone && !["finalizada", "resolvido", "arquivada"].includes(conversa.status);
}

function draftKey(id) {
  return `sambah:draft:${state.activeUser || "anon"}:${id}`;
}

function loadDraft(id) {
  if (state.drafts.has(id)) return state.drafts.get(id);
  const value = localStorage.getItem(draftKey(id)) || "";
  state.drafts.set(id, value);
  return value;
}

function saveDraft(id, text) {
  state.drafts.set(id, text);
  localStorage.setItem(draftKey(id), text);
}

function clearDraft(id) {
  state.drafts.delete(id);
  localStorage.removeItem(draftKey(id));
}

function isFailedStatus(status) {
  return ["failed", "send_failed", "meta_send_failed", "meta_error", "meta_configuration_incomplete",
    "registrada_sem_envio", "envio_real_indisponivel"].includes(status);
}

function isUnconfirmed(status) {
  return ["meta_timeout", "meta_request_failed", "meta_missing_message_id"].includes(status);
}

function renderMessage(message) {
  const errorDetail = message.direction === "out" && (isFailedStatus(message.status) || isUnconfirmed(message.status) || message.errorMessage)
    ? `<span class="message-error">${escapeHtml(manualSendFailureText({ message }))}</span>`
    : "";
  return `<article class="message ${message.direction === "out" ? "out" : "in"}">
    <p>${escapeHtml(displayMessageText(message))}</p>
    <small>${escapeHtml(formatTime(message.createdAt))} · ${escapeHtml(labelStatus(message.status))}</small>
    ${errorDetail}
    ${state.activeRole === "ADMIN" ? `<button class="message-delete" type="button" data-delete-message="${escapeAttr(message.id || "")}" title="Excluir mensagem">Excluir</button>` : ""}
  </article>`;
}

function displayMessageText(message = {}) {
  const text = String(message.text || message.transcricao || "").trim();
  const legacyUnknown = [
    "unknown",
    "Mensagem em formato nao reconhecido",
    "Mensagem recebida em formato nao reconhecido"
  ].includes(text);
  if (message.type === "unsupported" || legacyUnknown) {
    const code = message.metaErrorCode ? ` (erro ${message.metaErrorCode})` : "";
    return `Conteudo nao fornecido pela Meta${code}`;
  }
  return text || labelStatus(message.type);
}

function manualSendFailureText(data = {}) {
  const error = data.message?.statusPayload?.errors?.[0] || data.sendResult?.response?.error || {};
  const code = error.code || data.message?.errorCode || "";
  const message = error.message || error.title || data.message?.errorMessage || data.sendResult?.error;
  const reason = data.message?.status || data.reason;
  if (isUnconfirmed(reason)) return "Envio não confirmado pela Meta. Confira o histórico antes de reenviar.";
  if (reason === "meta_configuration_incomplete") return "Envio indisponível. A configuração da Meta está incompleta.";
  if (reason === "registrada_sem_envio") return "Mensagem apenas registrada. O envio está desativado.";
  if (reason === "envio_real_indisponivel" && !message) return "Envio indisponível. Verifique a conexão com a Meta.";
  return `Falha no WhatsApp${code ? ` (${code})` : ""}: ${message || "motivo não informado."}`;
}

function labelStatus(status = "") {
  if (isUnconfirmed(status)) return "Sem confirmação";
  return {
    meta_error: "Falha no envio",
    meta_configuration_incomplete: "Não enviada",
    sending: "Enviando",
    sent: "Enviada",
    delivered: "Entregue",
    read: "Lida",
    failed: "Falha na entrega",
    send_failed: "Falha no envio",
    meta_send_failed: "Falha no envio",
    registrada_sem_envio: "Não enviada",
    envio_real_indisponivel: "Não enviada",
    nova: "Nova",
    lida: "Lida",
    aguardando_equipe: "Aguardando equipe",
    humano: "Humano",
    em_atendimento: "Em atendimento",
    aguardando_cliente: "Aguardando cliente",
    finalizada: "Finalizada",
    resolvido: "Finalizada",
    arquivada: "Arquivada",
    audio: "Audio recebido",
    image: "Imagem recebida",
    video: "Video recebido",
    document: "Documento recebido",
    contacts: "Contato recebido",
    location: "Localizacao recebida",
    reaction: "Reacao recebida",
    sticker: "Figurinha recebida",
    system: "Aviso do WhatsApp recebido",
    unsupported: "Conteudo nao fornecido pela Meta",
    unknown: "Mensagem recebida sem conteudo compativel"
  }[status] || status || "Aguardando equipe";
}

async function resetInitialQueue() {
  if (!window.confirm("Arquivar todas as conversas atuais e deixar a fila vazia? O histórico será preservado.")) return;
  resetQueueButton.disabled = true;
  try {
    const response = await authFetch("/api/conversas/maintenance/reset-queue", { method: "POST" });
    const data = await response.json();
    if (!data.ok) return window.alert(data.error || "Não foi possível limpar a fila.");

    const archived = Number(data.archived || 0);
    window.alert(archived > 0
      ? `${archived} conversas foram movidas para o Histórico.`
      : "A fila já está vazia.");

    state.selectedId = "";
    state.selectedConversation = null;
    state.items = state.items.map((item) => ["finalizada", "resolvido", "arquivada"].includes(item.status)
      ? item
      : { ...item, status: "arquivada", unread: false });
    state.summary = {
      ...state.summary,
      queue: 0,
      unread: 0,
      human: 0,
      inProgress: 0,
      history: Number(state.summary.history || 0) + archived
    };
    updateCounters();
    renderList();
    chatEl.innerHTML = `
      <div class="empty-state">
        <strong>Fila operacional vazia</strong>
        <span>As conversas foram preservadas no Histórico.</span>
      </div>
    `;
    await refreshInbox({ initial: false });
  } catch (error) {
    if (!error.sessionRedirect) window.alert("Não foi possível limpar a fila.");
  } finally {
    resetQueueButton.disabled = false;
  }
}

function initialsFor(value = "") {
  return String(value).trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] || "").join("").toUpperCase() || "WA";
}

function formatTime(value = "") {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function normalizeText(value = "") {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function deviceId() {
  const key = "sambah:push:deviceId";
  let value = localStorage.getItem(key);
  if (!value) {
    value = `device:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(key, value);
  }
  return value;
}

function urlBase64ToUint8Array(value) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  return Uint8Array.from([...rawData].map((char) => char.charCodeAt(0)));
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[char]));
}

function escapeAttr(value = "") {
  return escapeHtml(value);
}
