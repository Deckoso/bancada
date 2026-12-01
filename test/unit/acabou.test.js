'use strict';
// v1.0 cel (E10/T10.4): "O que acabou de acontecer?" — cada estado vira uma explicação curta e uma ação.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { explain } = require(path.join(__dirname, '../../app/renderer/acabou-ui.js'));

test('todo estado conhecido tem título, explicação e o que fazer', () => {
  for (const state of ['working', 'waiting', 'done', 'background', 'limit', 'auth', 'error', 'ended', 'unknown', 'idle', 'off']) {
    const e = explain({ s: { state } });
    assert.ok(e.titulo && e.texto && e.fazer, state);
  }
  const none = explain({ s: null }); assert.match(none.titulo, /Sem o que explicar/);
});

test('pedido de permissão e pergunta aberta têm prioridade sobre o estado', () => {
  const p = explain({ s: { state: 'waiting' }, perm: { tool: 'Bash' } });
  assert.match(p.titulo, /permissão/); assert.match(p.texto, /"Bash"/); assert.match(p.fazer, /Permitir ou Negar/);
  assert.match(explain({ s: { state: 'waiting' }, ask: { id: 'a' } }).titulo, /pergunta/);
});

test('limite diz a hora quando sabe; erro mostra a mensagem curta; compactando é explicado', () => {
  assert.match(explain({ s: { state: 'limit', resetsAt: 1 }, hhmm: () => '17:40' }).texto, /17:40/);
  assert.match(explain({ s: { state: 'limit', reset: '18:00' } }).texto, /18:00/);
  assert.match(explain({ s: { state: 'error', message: 'erro na resposta (overloaded)' } }).texto, /overloaded/);
  assert.match(explain({ s: { state: 'working', compacting: true } }).texto, /resumindo/);
  assert.ok(explain({ s: { state: 'error', message: 'x'.repeat(500) } }).texto.length < 400);
});

test('textos sem jargão de sistema (nada de Mac/⌘/Finder soltos)', () => {
  const src = require('fs').readFileSync(path.join(__dirname, '../../app/renderer/acabou-ui.js'), 'utf8');
  assert.ok(!/Finder|⌘|\bMac\b/.test(src));
});
