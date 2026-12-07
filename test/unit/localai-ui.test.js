'use strict';
// IA local (E5): a tela existe só no computador, a faixa tem timer com fim e o Desfazer sempre pede confirmação.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const rd = (f) => fs.readFileSync(path.join(__dirname, '../../app', f), 'utf8');
const src = rd('renderer/localai-ui.js');

test('ponte: todos os canais localai no preload; no celular a ponte é nula e o script nem é servido', () => {
  const bridge = rd('preload/bridge.js');
  for (const c of ['get', 'set', 'test', 'install', 'busy', 'checkpoints', 'undoPreview', 'undo', 'protect']) assert.match(bridge, new RegExp(`call\\('localai:${c}'\\)`), c);
  assert.match(bridge, /onTunnel: on\('localai:tunnel'\)/);
  assert.match(rd('renderer/remote-bridge.js'), /localai: null/);
  assert.match(rd('main/remote.js'), /localai-ui\\\.js/);
  assert.match(rd('renderer/index.html'), /localai-ui\.js/);
});

test('faixa: um único timer de 30 s, só com faixa na tela e janela visível; some quando não há faixa', () => {
  assert.match(src, /const BUSY_MS = 30000;/);
  assert.match(src, /if \(bars\.size && !timer\) timer = setInterval\(pollBusy, BUSY_MS\)/, 'nunca dois timers');
  assert.match(src, /document\.visibilityState !== 'visible'/);
  assert.match(src, /if \(!bars\.size\) stopTimer\(\)/);
  assert.match(src, /clearInterval\(timer\)/);
});

test('Desfazer: mostra a lista antes (undoPreview), só desfaz no botão e não age duas vezes; Proteger com git só no clique', () => {
  assert.ok(src.indexOf('undoPreview(id, null)') < src.indexOf('B.localai.undo(id'));
  assert.match(src, /if \(go\.disabled\) return; go\.disabled = true;/);
  assert.match(src, /if \(protect\.disabled\) return;/);
  assert.match(src, /Esta pasta não tem git: o Desfazer não funciona\./);
});

test('novo terminal: startup bancada:local no catálogo e botão só com IA local pronta; Conversa Simples fica fora', () => {
  const app = rd('renderer/app.js');
  assert.match(app, /\['bancada:local', 'IA local \(servidor da sua rede\), na pasta do projeto'\]/);
  assert.match(app, /canLocal\(p\) \? h\('button'/);
  assert.doesNotMatch(rd('renderer/orq-ui.js') + rd('renderer/chat-ui.js'), /bancada:local/);
});
