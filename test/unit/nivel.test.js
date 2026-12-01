'use strict';
// v0.9 nível: migração (quem já usa vira intermediário e responde uma vez), validação do setting e o banco de verdade.
const test = require('node:test');
const assert = require('node:assert');
const { levelState, LEVELS } = require('../../app/main/level');
const v = require('../../app/main/validate');

const kv = (o) => (k, d = null) => (k in o ? o[k] : d);

test('instalação nova: sem nível até a boas-vindas; ninguém é perguntado', () => {
  const s = levelState(kv({}));
  assert.equal(s.level, null); assert.equal(s.level_ask, false);
  assert.deepEqual(s.seen_tips, []); assert.equal(s.tips_off, false);
});

test('quem já usava (onboarded, sem nível) entra como intermediário e vê o cartão uma vez', () => {
  const s = levelState(kv({ onboarded: true }));
  assert.equal(s.level, 'intermediario'); assert.equal(s.level_ask, true);
});

test('depois de responder (level_chosen) o cartão não volta, e o nível escolhido vale', () => {
  const s = levelState(kv({ onboarded: true, level: 'iniciante', level_chosen: true }));
  assert.equal(s.level, 'iniciante'); assert.equal(s.level_ask, false);
});

test('onboarded + iniciante escolhido na boas-vindas (antes de terminar) não pergunta de novo', () => {
  assert.equal(levelState(kv({ onboarded: true, level: 'intermediario', level_chosen: true })).level_ask, false);
});

test('valor gravado inválido cai no padrão; dicas lixo são descartadas', () => {
  const s = levelState(kv({ onboarded: true, level: 'mestre', seen_tips: ['camera', 'Ruim Demais', 42, 'x'.repeat(31), 'terminal'], tips_off: 1 }));
  assert.equal(s.level, 'intermediario'); assert.deepEqual(s.seen_tips, ['camera', 'terminal']); assert.equal(s.tips_off, true);
  assert.equal(levelState(kv({ seen_tips: 'nao-lista' })).seen_tips.length, 0);
});

test('validate.settings: nível, seen_tips e tips_off', () => {
  assert.deepEqual(LEVELS, ['iniciante', 'intermediario']);
  assert.deepEqual(v.settings({ level: 'iniciante' }), { level: 'iniciante' });
  assert.throws(() => v.settings({ level: 'Iniciante' }), /nível/);
  assert.throws(() => v.settings({ level: null }), /nível/);
  assert.deepEqual(v.settings({ seen_tips: ['camera', 'camera', 'nuvem'], tips_off: 1 }), { seen_tips: ['camera', 'nuvem'], tips_off: true });
  assert.throws(() => v.settings({ seen_tips: 'camera' }), /dicas/);
  assert.throws(() => v.settings({ seen_tips: ['../x'] }), /dicas/);
  assert.throws(() => v.settings({ seen_tips: Array.from({ length: 31 }, (_, i) => `t${i}`) }), /dicas/);
  assert.deepEqual(v.settings({ seen_tips: [] }), { seen_tips: [] });
});

test('com o banco de verdade: migração de ponta a ponta', () => {
  const store = require('../../app/main/db').open(':memory:');
  store.kvSet('onboarded', true);                                      // usuário da 0.8
  let s = levelState((k, d) => store.kvGet(k, d));
  assert.equal(s.level, 'intermediario'); assert.equal(s.level_ask, true);
  store.kvSet('level', 'iniciante'); store.kvSet('level_chosen', true); store.kvSet('seen_tips', ['camera']);
  s = levelState((k, d) => store.kvGet(k, d));
  assert.deepEqual([s.level, s.level_ask, s.seen_tips], ['iniciante', false, ['camera']]);
});
