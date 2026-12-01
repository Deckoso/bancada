'use strict';
// Gesto do 🎤 (v0.9, E2): travar = ≥ 60 px para cima; cancelar = ≥ 100 px para a esquerda soltando armado, com histerese;
// toque = trava; teclado (↑ trava, Esc cancela); tetos 60 s segurando / 5 min travado com aviso aos 4:30.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../../app/renderer/voice-gesture');

const held = () => { const g = G.create(); assert.equal(g.press(500, 400), true); return g; };

test('constantes do desenho: 60 px trava, 100 px cancela, teto 60 s / 5 min, aviso 4:30', () => {
  assert.deepEqual([G.LOCK_PX, G.CANCEL_PX, G.HOLD_MAX_S, G.LOCK_MAX_S, G.WARN_S], [60, 100, 60, 300, 270]);
  assert.ok(G.HYST_PX > 0 && G.HYST_PX < G.CANCEL_PX);
});

test('segurar e soltar depois de um tempo envia (sem mexer o ponteiro)', () => {
  const g = held(); assert.equal(g.state, 'holding');
  assert.equal(g.move(502, 399), null);
  assert.equal(g.release(1200), 'send'); assert.equal(g.state, 'sending');
  assert.equal(g.release(10), null, 'soltar de novo não faz nada');
});

test('travar: abaixo de 60 px não trava; em 60 px trava na hora e soltar depois NÃO envia', () => {
  const g = held();
  assert.equal(g.move(500, 341), null); assert.equal(g.state, 'holding');           // 59 px
  assert.ok(g.progress().lock > 0.98 && g.progress().lock < 1);
  assert.equal(g.move(500, 340), 'lock'); assert.equal(g.state, 'locked');           // 60 px
  assert.equal(g.release(3000), null); assert.equal(g.state, 'locked');
  assert.equal(g.progress().lock, 1);
  assert.equal(g.move(0, 0), null, 'travado: o ponteiro não faz mais nada');
});

test('cancelar: 100 px para a esquerda arma; soltar armado cancela', () => {
  const g = held();
  assert.equal(g.move(401, 400), null); assert.equal(g.armed, false);                // 99 px
  assert.equal(g.move(400, 400), 'arm'); assert.equal(g.armed, true);                // 100 px
  assert.equal(g.release(2000), 'cancel'); assert.equal(g.state, 'cancelled');
});

test('histerese: desarmar em 87 px, rearmar em 100; soltar desarmado envia', () => {
  const g = held();
  g.move(400, 400); assert.equal(g.armed, true);
  assert.equal(g.move(412, 400), null, '88 px: ainda armado'); assert.equal(g.armed, true);
  assert.equal(g.move(413, 400), 'disarm', '87 px: desarma'); assert.equal(g.armed, false);
  assert.equal(g.move(450, 400), null); assert.equal(g.move(400, 400), 'arm');
  assert.equal(g.move(450, 400), 'disarm');
  assert.equal(g.release(2000), 'send');
});

test('diagonal: o cadeado vence o cancelar (não perde o áudio); armado + subir 60 px = travado', () => {
  const g = held();
  g.move(380, 400); assert.equal(g.armed, true);
  assert.equal(g.move(380, 340), 'lock'); assert.equal(g.state, 'locked'); assert.equal(g.armed, false);
  const h2 = held(); assert.equal(h2.move(300, 300), 'lock', 'os dois limites no mesmo movimento: cadeado');
});

test('para baixo/direita não conta; arrastar para fora e voltar não trava', () => {
  const g = held();
  assert.equal(g.move(900, 900), null); assert.deepEqual(g.progress(), { lock: 0, cancel: 0, armed: false });
  assert.equal(g.move(500, 350), null); assert.equal(g.move(500, 400), null);
  assert.equal(g.state, 'holding');
});

test('toque (soltar em < 350 ms) trava e grava até o próximo toque; 350 ms exatos já é segurar', () => {
  const g = held(); assert.equal(g.release(349), 'lock'); assert.equal(g.state, 'locked');
  const h2 = held(); assert.equal(h2.release(350), 'send');
  const h3 = held(); h3.move(400, 400); assert.equal(h3.release(100), 'cancel', 'cancelar armado vale mesmo num toque rápido');
});

test('soltar com o microfone ainda abrindo (canSend=false) vira travado; cancelar armado continua cancelando', () => {
  const g = held(); assert.equal(g.release(2000, false), 'lock'); assert.equal(g.state, 'locked');
  const h2 = held(); h2.move(400, 400); assert.equal(h2.release(2000, false), 'cancel');
});

test('teclado: sem ponteiro; ↑ trava (soltar a tecla depois não envia); Esc cancela; Enviar/Descartar do travado', () => {
  const g = G.create(); g.press(0, 0, 'key');
  assert.equal(g.move(-500, -500), null, 'o ponteiro não age no gesto de teclado'); assert.equal(g.state, 'holding');
  assert.equal(g.lock(), true); assert.equal(g.state, 'locked'); assert.equal(g.release(5000), null);
  assert.equal(g.send(), true); assert.equal(g.state, 'sending');
  const e = G.create(); e.press(0, 0, 'key'); assert.equal(e.cancel(), true); assert.equal(e.state, 'cancelled');
  const l = held(); l.lock(); assert.equal(l.cancel(), true, 'Descartar (travado)'); assert.equal(l.state, 'cancelled');
  const i = G.create(); assert.equal(i.lock(), false); assert.equal(i.cancel(), false); assert.equal(i.send(), false);
});

test('uma gravação por vez: apertar de novo enquanto não voltou ao idle é recusado; reset volta', () => {
  const g = held(); assert.equal(g.press(1, 1), false);
  g.release(2000); assert.equal(g.press(1, 1), false, 'enviando');
  g.reset(); assert.equal(g.state, 'idle'); assert.equal(g.press(1, 1), true);
});

test('entrada ruim (NaN, undefined) é ignorada', () => {
  const g = G.create(); assert.equal(g.press(NaN, undefined), true);
  assert.equal(g.move(NaN, 0), null); assert.equal(g.move('a', 0), null); assert.equal(g.state, 'holding');
  assert.equal(g.release(undefined), 'send');
});

test('tetos: 60 s segurando; 5 min travado, aviso a partir de 4:30', () => {
  assert.deepEqual(G.limits('holding', 59.9), { max: 60, warn: false, expired: false });
  assert.equal(G.limits('holding', 60).expired, true);
  assert.equal(G.limits('locked', 269.9).warn, false); assert.equal(G.limits('locked', 270).warn, true);
  assert.deepEqual(G.limits('locked', 299.9), { max: 300, warn: true, expired: false });
  assert.deepEqual(G.limits('locked', 300), { max: 300, warn: false, expired: true });
  assert.equal(G.limits('idle', 999).expired, false);
});
