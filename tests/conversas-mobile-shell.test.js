import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

async function loadController() {
  return readFile("public/sambah-shell-responsive.js", "utf8");
}

function executeController(source, { width = 1280, matches, withMatchMedia = true } = {}) {
  const calls = [];
  const window = {
    innerWidth: width,
    renderSambahShell(section) {
      calls.push(section);
    }
  };

  if (withMatchMedia) {
    window.matchMedia = (query) => ({
      matches: matches ?? width <= 820,
      media: query
    });
  }

  vm.runInNewContext(source, { window });
  return calls;
}

test("conversas não monta o menu geral no celular", async () => {
  const source = await loadController();
  assert.deepEqual(executeController(source, { width: 720, matches: true }), []);
});

test("conversas preserva o menu geral no desktop", async () => {
  const source = await loadController();
  assert.deepEqual(executeController(source, { width: 1366, matches: false }), ["atendimento"]);
});

test("fallback sem matchMedia também protege a largura móvel", async () => {
  const source = await loadController();
  assert.deepEqual(executeController(source, { width: 720, withMatchMedia: false }), []);
});

test("redimensionar remove a barra no celular e restaura no desktop", async () => {
  const source = await loadController();
  let resize;
  let mounted = false;
  const classes = new Set();
  const window = {
    matchMedia: () => ({ matches: false, addEventListener: (_, handler) => { resize = handler; } }),
    renderSambahShell() {
      mounted = true;
      classes.add("sambah-shell-mounted");
      classes.add("sambah-shell-collapsed");
    }
  };
  const document = {
    querySelector: selector => selector === ".sambah-shell" && { remove() { mounted = false; } },
    body: { classList: { remove: (...names) => names.forEach(name => classes.delete(name)) } }
  };
  vm.runInNewContext(source, { window, document });
  assert.equal(mounted, true);
  resize({ matches: true });
  assert.equal(mounted, false);
  assert.equal(classes.size, 0);
  resize({ matches: false });
  assert.equal(mounted, true);
});

test("HTML carrega o controlador responsivo depois do shell", async () => {
  const html = await readFile("public/conversas.html", "utf8");
  const shellIndex = html.indexOf('src="/admin/assets/sambah-shell.js"');
  const controllerIndex = html.search(/src="\/sambah-shell-responsive\.js(?:\?[^"]*)?"/);

  assert.ok(shellIndex >= 0);
  assert.ok(controllerIndex > shellIndex);
  assert.doesNotMatch(html, /renderSambahShell\("atendimento"\)/);
});
