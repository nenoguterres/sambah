import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { JSDOM } from "jsdom";

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

function jsonResponse(body, ok = true, status = ok ? 200 : 400) {
  return { ok, status, async json() { return body; } };
}

async function browserFixture(fixtureOptions = {}) {
  const [html, controller] = await Promise.all([
    readFile("public/conversas.html", "utf8"),
    readFile("public/conversas.js", "utf8")
  ]);
  const dom = new JSDOM(html, {
    url: "https://api.insanofoodtruck.com.br/conversas",
    runScripts: "outside-only",
    pretendToBeVisual: true
  });
  const { window } = dom;
  const calls = [];
  const registrations = [];
  const redirects = [];
  const conversation = {
    id: "wa_1",
    nome: "Cliente Teste",
    telefone: "5551999999999",
    status: fixtureOptions.status || "humano",
    unread: fixtureOptions.unread === true,
    version: 3,
    canDelete: fixtureOptions.canDelete === true,
    deleteReason: fixtureOptions.canDelete === true ? "sem_vinculo_operacional" : "conversa_ativa",
    ultimaMensagem: "Preciso de atendimento",
    ultimaInteracao: "2026-07-23T12:00:00.000Z",
    mensagens: [{ id: "in_1", direction: "in", text: "Preciso de atendimento", createdAt: "2026-07-23T12:00:00.000Z" }]
  };
  let deferRefresh = null;
  const badgeCalls = [];
  window.setInterval = () => 0;
  Object.defineProperty(window.navigator, "setAppBadge", {
    configurable: true,
    value: async (value) => { badgeCalls.push(["set", value]); }
  });
  Object.defineProperty(window.navigator, "clearAppBadge", {
    configurable: true,
    value: async () => { badgeCalls.push(["clear"]); }
  });
  Object.defineProperty(window.navigator, "serviceWorker", {
    configurable: true,
    value: {
      async register(url) {
        registrations.push(url);
        return {};
      }
    }
  });
  window.scrollTo = () => {};
  window.confirm = typeof fixtureOptions.confirm === "function" ? fixtureOptions.confirm : () => fixtureOptions.confirm !== false;
  window.alert = () => {};
  window.__sambahNavigateToLogin = (url) => redirects.push(url);
  window.fetch = async (url, requestOptions = {}) => {
    const path = String(url);
    calls.push({ path, options: requestOptions });
    if (path === "/api/auth/me") {
      if (fixtureOptions.auth401) return jsonResponse({ ok: false, error: "auth_required" }, false, 401);
      return jsonResponse({ user: { role: fixtureOptions.role || "ADMIN", username: "neno" } });
    }
    if (path === "/admin/whatsapp/status") return jsonResponse({ configured: true, sendEnabled: true, receivingActive: true });
    if (path === "/api/conversas") {
      if (deferRefresh) return deferRefresh.promise;
      return jsonResponse({
        ok: true,
        count: 1,
        summary: { all: 1, unread: 0, human: 1, inProgress: 0, resolved: 0 },
        items: [conversation]
      });
    }
    if (path === "/api/conversas/wa_1") return jsonResponse({ ok: true, conversa: conversation });
    if (path === "/api/conversas/wa_1/mensagens/in_1" && requestOptions.method === "DELETE") {
      if (fixtureOptions.deleteDeferred) return fixtureOptions.deleteDeferred.promise;
      const response = fixtureOptions.deleteResponse || jsonResponse({ ok: true });
      if (response.ok) conversation.mensagens = [];
      return response;
    }
    if (path === "/api/conversas/wa_1/responder") {
      return fixtureOptions.reply?.() ?? jsonResponse({ ok: true, enviado: true });
    }
    if (path === "/api/call-center/alerts?unreadOnly=true") return jsonResponse({ alerts: [] });
    return jsonResponse({ ok: true });
  };
  window.eval(controller);
  await tick();
  return {
    dom,
    window,
    calls,
    registrations,
    redirects,
    badgeCalls,
    conversation,
    deferNextRefresh() {
      let resolve;
      const promise = new Promise((done) => { resolve = done; });
      deferRefresh = { promise, resolve };
      return () => {
        deferRefresh = null;
        resolve(jsonResponse({
          ok: true,
          count: 1,
          summary: { all: 1, unread: 0, human: 1, inProgress: 0, resolved: 0 },
          items: [conversation]
        }));
      };
    }
  };
}

test("DOM carrega um controlador, contadores do servidor e registra service worker", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  const scripts = [...fixture.window.document.querySelectorAll("script[src]")].map((node) => node.getAttribute("src"));
  const paths = scripts.map(src => new URL(src, fixture.window.location.href).pathname);
  assert.deepEqual(paths.filter(path => path.includes("conversas")), ["/conversas.js"]);
  assert.equal(fixture.window.document.querySelector('[data-count="human"]').textContent, "1");
  assert.equal(fixture.window.document.querySelectorAll(".conversation-item").length, 1);
  assert.deepEqual(fixture.registrations.map((url) => url.split("?")[0]), ["/sambah-conversas-sw.js"]);
  assert.equal(fixture.window.document.querySelector('link[rel="manifest"]').getAttribute("href"), "/sambah-conversas.webmanifest");
});

test("controlador renova assinatura push quando a chave VAPID muda", async () => {
  const source = await readFile("public/conversas.js", "utf8");
  assert.match(source, /pushManager\.getSubscription\(\)/);
  assert.match(source, /pushSubscriptionUsesKey\(subscription, expectedKey\)/);
  assert.match(source, /subscription\.unsubscribe\(\)/);
  assert.match(source, /recoverPushSubscription\(\)/);
  assert.match(source, /showLocalHumanNotification\(first\)/);
  assert.match(source, /showNotification\("SamBah: atendimento humano"/);
});

test("estacao permanente atualiza, reconecta e solicita bloqueio de suspensao", async () => {
  const [source, worker, manifest] = await Promise.all([
    readFile("public/conversas.js", "utf8"),
    readFile("public/sambah-conversas-sw.js", "utf8"),
    readFile("public/sambah-conversas.webmanifest", "utf8")
  ]);
  assert.match(source, /setInterval\(refreshInbox, 15000\)/);
  assert.match(source, /addEventListener\("online"/);
  assert.match(source, /navigator\.wakeLock\.request\("screen"\)/);
  assert.match(source, /registration\.update\(\)/);
  assert.match(source, /controllerchange/);
  assert.match(worker, /self\.skipWaiting\(\)/);
  assert.match(worker, /self\.clients\.claim\(\)/);
  assert.equal(JSON.parse(manifest).display, "standalone");
});

test("alerta visual mostra atendimentos pendentes e atualiza badge do app", async (t) => {
  const fixture = await browserFixture({ unread: true });
  t.after(() => fixture.dom.window.close());
  const panel = fixture.window.document.querySelector("#humanAlertPanel");
  assert.match(fixture.window.document.title, /^\(1\) SamBah Central$/);
  assert.match(panel.textContent, /1 atendimento precisa de resposta/);
  assert.match(panel.textContent, /Responder agora/);
  assert.deepEqual(fixture.badgeCalls.at(-1), ["set", 1]);
});

test("atualização preserva lista enquanto a API responde e filtro atua nos itens carregados", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  const release = fixture.deferNextRefresh();
  fixture.window.document.querySelector("#refreshButton").click();
  await tick();
  assert.equal(fixture.window.document.querySelectorAll(".conversation-item").length, 1);
  fixture.window.document.querySelector('[data-filter="history"]').click();
  assert.equal(fixture.window.document.querySelectorAll(".conversation-item").length, 0);
  release();
  await tick();
});

test("rascunho sobrevive à troca de conversa e envio confirmado usa um manualSendId", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  fixture.window.document.querySelector(".conversation-item").click();
  await tick();
  const textarea = fixture.window.document.querySelector("#replyText");
  textarea.value = "Resposta persistente";
  textarea.dispatchEvent(new fixture.window.Event("input", { bubbles: true }));
  assert.equal(fixture.window.localStorage.getItem("sambah:draft:neno:wa_1"), "Resposta persistente");
  textarea.dispatchEvent(new fixture.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await tick();
  const send = fixture.calls.find((call) => call.path.endsWith("/responder"));
  const payload = JSON.parse(send.options.body);
  assert.equal(payload.text, "Resposta persistente");
  assert.match(payload.manualSendId, /^manual:wa_1:/);
  assert.equal(fixture.window.localStorage.getItem("sambah:draft:neno:wa_1"), null);
});

test("abrir conversa não lida usa a API persistente de leitura", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  fixture.conversation.unread = true;
  fixture.window.document.querySelector(".conversation-item").click();
  await tick();
  const read = fixture.calls.find((call) => call.path === "/api/conversas/wa_1/read");
  assert.equal(read.options.method, "POST");
});

test("falha posterior da Meta mostra o motivo sem apagar o rascunho em uma repetição", async (t) => {
  const message = {
    id: "out_1", direction: "out", text: "Teste", status: "failed", sent: true,
    statusPayload: { errors: [{ code: 12345, title: "Entrega recusada" }] }
  };
  const fixture = await browserFixture({
    reply: () => jsonResponse({ ok: true, duplicate: true, enviado: true, message })
  });
  t.after(() => fixture.dom.window.close());
  const { document } = fixture.window;
  fixture.conversation.mensagens.push(message);
  fixture.conversation.nome = "\u{1F600}";
  document.querySelector(".conversation-item").click();
  await tick();
  assert.equal(document.querySelector(".chat-header .avatar").textContent, fixture.conversation.nome);
  assert.match(document.querySelector(".message-error").textContent, /12345.*Entrega recusada/);
  const editor = document.querySelector("#replyText");
  editor.value = "Teste";
  editor.dispatchEvent(new fixture.window.Event("input"));
  document.querySelector("#sendReply").click();
  await tick();
  assert.equal(editor.value, "Teste");
  assert.match(document.querySelector("#replyStatus").textContent, /Entrega recusada/);
  document.querySelector("#sendReply").click();
  await tick();
  const ids = fixture.calls.filter(c => c.path.endsWith("/responder")).map(c => JSON.parse(c.options.body).manualSendId);
  assert.equal(new Set(ids).size, 2);
});

test("envio incerto reutiliza a chave apenas para o mesmo texto e preserva o próximo rascunho", async (t) => {
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  let attempts = 0;
  const fixture = await browserFixture({ reply: () => {
    if (++attempts <= 2) throw new Error("offline");
    return response;
  } });
  t.after(() => fixture.dom.window.close());
  const { document } = fixture.window;
  document.querySelector(".conversation-item").click();
  await tick();
  const editor = document.querySelector("#replyText");
  const type = text => {
    editor.value = text;
    editor.dispatchEvent(new fixture.window.Event("input"));
  };
  const button = document.querySelector("#sendReply");
  type("Teste");
  button.click();
  await tick();
  button.click();
  await tick();
  type("Novo texto");
  button.click();
  assert.equal(button.disabled, true);
  type("Próxima resposta");
  finish(jsonResponse({ ok: true, enviado: true, message: { status: "sent" } }));
  await tick();
  const ids = fixture.calls.filter(c => c.path.endsWith("/responder")).map(c => JSON.parse(c.options.body).manualSendId);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[1], ids[2]);
  assert.equal(editor.value, "Próxima resposta");
  assert.equal(button.disabled, false);
});

test("atualização silenciosa não reabre o chat após voltar à lista pelo celular", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  const { window } = fixture;
  window.innerWidth = 390;
  window.eval(await readFile("public/mobile-inbox.js", "utf8"));
  const { document } = window;
  document.querySelector(".conversation-item").click();
  await tick();
  assert.ok(document.body.classList.contains("conversation-mobile-chat-open"));
  document.querySelector("[data-mobile-back]").click();
  document.querySelector("#refreshButton").click();
  await tick();
  assert.equal(document.body.classList.contains("conversation-mobile-chat-open"), false);
});

test("exclusão individual respeita permissão, cancelamento e usa somente a rota da mensagem", async (t) => {
  const cancelled = await browserFixture({ confirm: false });
  t.after(() => cancelled.dom.window.close());
  cancelled.window.document.querySelector(".conversation-item").click();
  await tick();
  assert.ok(cancelled.window.document.querySelector("[data-delete-message]"));
  cancelled.window.document.querySelector("[data-delete-message]").click();
  await tick();
  assert.equal(cancelled.calls.filter((call) => call.options.method === "DELETE").length, 0);

  const operator = await browserFixture({ role: "OPERADOR" });
  t.after(() => operator.dom.window.close());
  operator.window.document.querySelector(".conversation-item").click();
  await tick();
  assert.equal(operator.window.document.querySelector("[data-delete-message]"), null);

  const confirmed = await browserFixture();
  t.after(() => confirmed.dom.window.close());
  confirmed.window.document.querySelector(".conversation-item").click();
  await tick();
  confirmed.window.document.querySelector("[data-delete-message]").click();
  await tick();
  const deletes = confirmed.calls.filter((call) => call.options.method === "DELETE");
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].path, "/api/conversas/wa_1/mensagens/in_1");
  assert.equal(confirmed.window.document.querySelector("[data-delete-message]"), null);
});

test("clique duplo na exclusão individual gera uma única requisição", async (t) => {
  let releaseDelete;
  const deleteDeferred = {
    promise: new Promise((resolve) => { releaseDelete = resolve; })
  };
  const fixture = await browserFixture({ deleteDeferred });
  t.after(() => fixture.dom.window.close());
  fixture.window.document.querySelector(".conversation-item").click();
  await tick();
  const button = fixture.window.document.querySelector("[data-delete-message]");
  button.click();
  button.click();
  await tick();
  assert.equal(fixture.calls.filter((call) => call.options.method === "DELETE").length, 1);
  assert.equal(button.disabled, true);
  fixture.conversation.mensagens = [];
  releaseDelete(jsonResponse({ ok: true }));
  await tick();
});

for (const [status, error, expected] of [
  [403, "admin_required", "Somente administrador pode excluir mensagens"],
  [404, "message_not_found", "Mensagem não encontrada"],
  [409, "conversation_version_conflict", "A mensagem foi alterada por outro atendimento"],
  [500, "internal_error", "Não foi possível excluir a mensagem"]
]) {
  test(`erro ${status} mantém o balão e apresenta mensagem funcional`, async (t) => {
    const fixture = await browserFixture({
      deleteResponse: jsonResponse({ ok: false, error }, false, status)
    });
    t.after(() => fixture.dom.window.close());
    fixture.window.document.querySelector(".conversation-item").click();
    await tick();
    fixture.window.document.querySelector("[data-delete-message]").click();
    await tick();
    assert.ok(fixture.window.document.querySelector("[data-delete-message]"));
    assert.match(fixture.window.document.querySelector("#replyStatus").textContent, new RegExp(expected));
  });
}

test("menu só oferece exclusão da conversa quando o backend autoriza", async (t) => {
  const active = await browserFixture({ canDelete: false });
  t.after(() => active.dom.window.close());
  active.window.document.querySelector(".conversation-item").click();
  await tick();
  assert.equal(active.window.document.querySelector('[data-action="delete-conversation"]'), null);

  const eligible = await browserFixture({ canDelete: true });
  t.after(() => eligible.dom.window.close());
  eligible.window.document.querySelector(".conversation-item").click();
  await tick();
  const deleteConversationButton = eligible.window.document.querySelector('[data-action="delete-conversation"]');
  assert.ok(deleteConversationButton);
  deleteConversationButton.click();
  await tick();
  const deletes = eligible.calls.filter((call) => call.options.method === "DELETE");
  assert.equal(deletes.length, 1);
  assert.equal(deletes[0].path, "/api/conversas/wa_1");
});

test("resposta 401 encaminha ao login sem mostrar auth_required", async (t) => {
  const fixture = await browserFixture({ auth401: true });
  t.after(() => fixture.dom.window.close());
  await tick();
  assert.deepEqual(fixture.redirects, ["/login?next=/conversas"]);
  assert.doesNotMatch(fixture.window.document.body.textContent, /auth_required/i);
});

test("service worker mostra push válido e confirma alerta ao clicar", async () => {
  const source = await readFile("public/sambah-conversas-sw.js", "utf8");
  const listeners = {};
  const notifications = [];
  const requests = [];
  const clients = {
    async matchAll() { return []; },
    async openWindow(url) { requests.push({ openWindow: url }); }
  };
  const context = {
    clients,
    self: {
      addEventListener(type, handler) { listeners[type] = handler; },
      registration: {
        async showNotification(title, options) { notifications.push({ title, options }); }
      },
      clients
    },
    fetch: async (url, options) => { requests.push({ url, options }); }
  };
  vm.runInNewContext(source, context);
  const payload = {
    type: "human_request",
    alertId: "alert_1",
    eventKey: "human_request:wa_1:wamid_1",
    conversationId: "wa_1",
    clientName: "Cliente",
    messagePreview: "Preciso de atendimento",
    url: "/conversas?conversationId=wa_1"
  };
  let pushWork;
  listeners.push({
    data: { json: () => payload },
    waitUntil(promise) { pushWork = promise; }
  });
  await pushWork;
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].options.tag, payload.eventKey);
  let clickWork;
  listeners.notificationclick({
    notification: { data: payload, close() {} },
    waitUntil(promise) { clickWork = promise; }
  });
  await clickWork;
  assert.ok(requests.some((item) => item.url === "/api/call-center/alerts/alert_1/acknowledge"));
  assert.ok(requests.some((item) => item.openWindow === payload.url));
});

test("atualização mantém o mesmo editor, foco, seleção, rascunho e histórico novo", async (t) => {
  const fixture = await browserFixture();
  t.after(() => fixture.dom.window.close());
  const { window, conversation } = fixture;
  window.document.querySelector(".conversation-item").click();
  await tick();
  const editor = window.document.querySelector("#replyText");
  editor.focus();
  editor.value = "Resposta em edição";
  editor.dispatchEvent(new window.Event("input", { bubbles: true }));
  editor.setSelectionRange(3, 8);
  conversation.mensagens.push({ id: "in_2", direction: "in", text: "Mensagem nova", createdAt: "2026-07-23T12:01:00.000Z" });
  window.document.querySelector("#refreshButton").click();
  await tick();
  assert.equal(window.document.querySelector("#replyText"), editor);
  assert.equal(window.document.activeElement, editor);
  assert.equal(editor.value, "Resposta em edição");
  assert.equal(editor.selectionStart, 3);
  assert.equal(editor.selectionEnd, 8);
  assert.match(window.document.querySelector("#messageList").textContent, /Mensagem nova/);
  editor.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
  assert.equal(fixture.calls.filter(call => call.path.endsWith("/responder")).length, 0);
  window.document.querySelector("#sendReply").click();
  await tick();
  assert.equal(fixture.calls.filter(call => call.path.endsWith("/responder")).length, 1);
  assert.equal(window.document.querySelector("#sendReply").disabled, false);
});
