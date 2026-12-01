'use strict';
// v0.9: ícone escolhido nos Ajustes (lista branca, kv, Dock/janelas), menu "Buscar atualizações…" e textos do cartão de atualização.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const { AppIcon, ESTILOS, PADRAO } = require('../../app/main/app-icon');
const { buildTemplate } = require('../../app/main/app-menu');

const DIR = path.join(__dirname, '../../app/renderer/assets/icones');
const kvMem = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v), m }; };
const fakeNI = { createFromPath: (p) => ({ p, isEmpty: () => !fs.existsSync(p) }) };

test('os 6 estilos existem como PNG 1024×1024 com transparência, e os ids são os da lista branca', () => {
  assert.deepEqual(ESTILOS.map(e => e.id), ['preto-quadrado', 'preto-circulo', 'branco-quadrado', 'branco-circulo', 'transparente', 'transparente-contorno']);
  const sizes = new Set();
  for (const { id } of ESTILOS) {
    const b = fs.readFileSync(path.join(DIR, `${id}.png`));
    assert.equal(b.subarray(1, 4).toString(), 'PNG', id);
    assert.equal(b.readUInt32BE(16), 1024, `${id} largura`); assert.equal(b.readUInt32BE(20), 1024, `${id} altura`);
    assert.equal(b[25], 6, `${id}: RGBA (cor com alfa)`);
    sizes.add(b.length);
  }
  assert.equal(sizes.size, 6, 'seis imagens diferentes');
});

test('AppIcon: escolher guarda no kv e aplica no Dock; padrão devolve o ícone do pacote (null); id fora da lista é recusado', () => {
  const calls = []; const kv = kvMem();
  const ic = new AppIcon({ dir: DIR, defaultWin: '/x/padrao.png', kv, nativeImage: fakeNI, dock: { setIcon: (i) => calls.push(i) } });
  assert.equal(ic.current(), PADRAO);
  assert.equal(ic.set('branco-circulo'), 'branco-circulo');
  assert.equal(kv.get('app_icon'), 'branco-circulo'); assert.equal(calls.at(-1).p, path.join(DIR, 'branco-circulo.png'));
  assert.equal(ic.set(PADRAO), PADRAO); assert.equal(calls.at(-1), null);
  for (const ruim of ['../../etc/passwd', '/etc/passwd', 'preto-quadrado.png', '', null, undefined, 42, {}, 'padrao ']) assert.throws(() => ic.set(ruim), /desconhecido/, String(ruim));
  assert.equal(kv.get('app_icon'), PADRAO, 'recusado não grava');
  assert.equal(ic.pathOf('../x'), null);
});

test('AppIcon: valor estranho no kv vira padrão; reabrir reaplica a escolha; imagem vazia não derruba', () => {
  const calls = []; const warns = [];
  const mk = (kv, ni = fakeNI) => new AppIcon({ dir: DIR, defaultWin: '/x/p.png', kv, nativeImage: ni, dock: { setIcon: (i) => calls.push(i) }, log: { warn: (a, m) => warns.push(m) } });
  assert.equal(mk(kvMem({ app_icon: '../../x' })).current(), PADRAO);
  mk(kvMem({ app_icon: 'transparente' })).apply();
  assert.equal(calls.at(-1).p, path.join(DIR, 'transparente.png'));
  const n = calls.length;
  mk(kvMem({ app_icon: 'transparente' }), { createFromPath: () => ({ isEmpty: () => true }) }).apply();
  assert.equal(calls.length, n); assert.ok(warns.length === 1);
});

test('AppIcon Windows: aplica em todas as janelas vivas; janela nova nasce com o ícone escolhido; sem Dock', () => {
  const set = []; const wins = [{ isDestroyed: () => false, setIcon: (p) => set.push(p) }, { isDestroyed: () => true, setIcon: () => { throw new Error('destruída'); } }];
  const ic = new AppIcon({ dir: DIR, defaultWin: '/x/padrao.png', kv: kvMem(), nativeImage: fakeNI, dock: null, windows: () => wins, isWin: true });
  assert.equal(ic.windowIcon(), '/x/padrao.png');
  ic.set('preto-circulo');
  assert.deepEqual(set, [path.join(DIR, 'preto-circulo.png')]); assert.equal(ic.windowIcon(), path.join(DIR, 'preto-circulo.png'));
  ic.set(PADRAO); assert.equal(set.at(-1), '/x/padrao.png');
});

test('index.js: icon:set recebe só o id (validado), o canal é BLOCKED e o botão tem ajuda', () => {
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /handle\('icon:set', \(id\) => \(\{ current: appIcon\.set\(v\.text\(id, 40\)\) \}\)\)/);
  const ui = fs.readFileSync(path.join(__dirname, '../../app/renderer/icon-ui.js'), 'utf8');
  assert.match(ui, /data-help': 'icone-escolher'/);
  assert.doesNotMatch(ui, /B\.icon\.set\([^)]*(path|file)/i, 'a tela nunca manda caminho');
});

test('menu do Mac: "Buscar atualizações…" no menu Bancada e na Ajuda; Windows continua sem barra de menu', () => {
  let n = 0;
  const t = buildTemplate({ isMac: true, onCheckUpdates: () => n++ });
  const achar = (sub) => sub.find(i => i.label === 'Buscar atualizações…');
  assert.ok(achar(t[0].submenu), 'menu Bancada'); assert.ok(achar(t.find(m => m.role === 'help').submenu), 'menu Ajuda');
  assert.ok(t.some(m => m.role === 'editMenu'), 'Editar continua (⌘C/⌘V nos campos)');
  achar(t[0].submenu).click(); assert.equal(n, 1);
  assert.ok(t[0].submenu.some(i => i.role === 'quit'));
  assert.equal(buildTemplate({ isMac: false, onCheckUpdates: () => {} }), null);
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /label: 'Buscar atualizações…', click: openUpdateDialog/, 'item na bandeja (Windows)');
});

// carrega update-ui.js numa janela falsa para conferir os textos de cada estado
function carregaUpdateUI() {
  const ctx = { window: { UI: { h: () => ({}), toast() {}, modal() {}, T: { win: false } }, bancada: { update: {} } }, document: {}, confirm: () => true, console };
  vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '../../app/renderer/update-ui.js'), 'utf8'), ctx);
  return ctx.window.UpdateUI;
}
test('cartão de atualização: cada estado em linguagem de leigo, com o que fazer', () => {
  const U = carregaUpdateUI(); const d = (st) => U.describe({ current: '0.8.0', ...st });
  assert.match(d({ state: 'checking' }).text, /Procurando/);
  assert.equal(d({ state: 'none' }).text, 'Você já tem a versão mais nova (0.8.0).');
  const baixando = d({ state: 'downloading', version: '0.9.0', pct: 37 });
  assert.equal(baixando.text, 'Versão nova 0.9.0 encontrada — baixando 37%'); assert.equal(baixando.pct, 37); assert.equal(baixando.busy, true);
  const pronta = d({ state: 'ready', version: '0.9.0' });
  assert.match(pronta.text, /^Pronta!/); assert.equal(pronta.action, 'install');
  assert.match(d({ state: 'error', kind: 'offline' }).text, /Sem internet/);
  assert.match(d({ state: 'error', kind: 'github' }).text, /GitHub/); assert.equal(d({ state: 'error', kind: 'github' }).action, null, 'M-1: GitHub fora → só tentar de novo, nunca "baixe à mão"');
  const seg = d({ state: 'error', kind: 'seguranca' }); assert.match(seg.text, /não é seguro instalar/); assert.match(seg.text, /suporte/); assert.equal(seg.action, null, 'nunca oferece instalar');
  const man = d({ state: 'manual', error: 'x' }); assert.equal(man.action, 'releases'); assert.match(man.text, /página oficial/);
  for (const st of ['idle', 'checking', 'none', 'ready', 'manual', 'error', 'dev']) assert.doesNotMatch(d({ state: st, version: '1', kind: 'outro' }).text, /undefined|\[object/, st);
});
