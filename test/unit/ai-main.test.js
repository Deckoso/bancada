'use strict';
// 1.0.5: IA principal — a escolhida se instalada; senão o automático de antes (Claude, senão Codex, senão Google).
const test = require('node:test');
const assert = require('node:assert');
const { pickMain, CHOICES, TOKEN, CHAT_ENGINE } = require('../../app/main/ai-main');
const v = require('../../app/main/validate');

const inst = (...ids) => (id) => ids.includes(id);

test('automático = comportamento de antes', () => {
  assert.equal(pickMain('auto', inst('claude', 'codex')), 'claude');
  assert.equal(pickMain('auto', inst('codex', 'google')), 'codex');
  assert.equal(pickMain('auto', inst('google')), 'google');
  assert.equal(pickMain('auto', inst()), 'claude', 'nada instalado: Claude (o botão leva a instalar)');
  assert.equal(pickMain(undefined, inst('codex')), 'codex');
});

test('escolha instalada vence; não instalada cai no automático', () => {
  assert.equal(pickMain('codex', inst('claude', 'codex')), 'codex');
  assert.equal(pickMain('google', inst('claude', 'google')), 'google');
  assert.equal(pickMain('claude', inst('claude', 'codex')), 'claude');
  assert.equal(pickMain('codex', inst('claude')), 'claude');
  assert.equal(pickMain('google', inst('codex')), 'codex');
  assert.equal(pickMain('qualquer', inst('codex')), 'codex');
});

test('mapas de terminal e de conversa', () => {
  assert.deepEqual(CHOICES, ['auto', 'claude', 'codex', 'google']);
  assert.equal(TOKEN.google, 'bancada:agy'); assert.equal(CHAT_ENGINE.google, 'agy'); assert.equal(CHAT_ENGINE.codex, 'codex');
});

test('ajuste ai_main: só valores conhecidos', () => {
  for (const ok of CHOICES) assert.deepEqual(v.settings({ ai_main: ok }), { ai_main: ok });
  for (const bad of ['gpt', '', null, 1, 'bancada:codex', 'agy']) assert.throws(() => v.settings({ ai_main: bad }));
});
