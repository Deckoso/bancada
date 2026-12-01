'use strict';
// v0.9 atenção (E8): Modo foco — o aviso do sistema espera a pausa (3 min sem digitar ou troca de terminal), com exceção de 15 min e teto 200.
const test = require('node:test');
const assert = require('node:assert');
const { NotifyGate, MAX_QUEUE } = require('../../app/main/notify-gate');

const MIN = 60000;
function mk({ focus = true, valid = () => true } = {}) {
  const c = { t: 1_000_000_000_000 }; const shown = []; const st = { focus };
  const g = new NotifyGate({ focus: () => st.focus, show: (e, o) => shown.push({ key: e.key, silent: o.silent, group: !!e.group, body: e.body }), valid, now: () => c.t });
  return { g, c, shown, st, adv: (ms) => { c.t += ms; g.tick(); } };
}
const e = (key, c, extra = {}) => ({ key, title: 'T', body: 'B', since: c.t, blocking: false, payload: { id: key }, ...extra });

test('foco desligado: avisa na hora, como sempre', () => {
  const { g, c, shown } = mk({ focus: false });
  assert.equal(g.submit(e('a', c)), 'shown'); assert.equal(shown.length, 1); assert.equal(g.size, 0);
});

test('foco ligado: guarda; digitando não sai; 3 min sem digitar → sai UM, em silêncio', () => {
  const { g, c, shown, adv } = mk();
  g.submit(e('a', c, { blocking: true })); g.submit(e('b', c)); assert.equal(g.size, 2); assert.equal(shown.length, 0);
  for (let i = 0; i < 5; i++) { adv(MIN); g.signal('type'); }        // digitando a cada minuto: nunca há pausa
  assert.equal(shown.length, 0);
  adv(2 * MIN + 59000); assert.equal(shown.length, 0, 'ainda faltam segundos para os 3 min');
  adv(2000);
  assert.equal(shown.length, 1); assert.equal(shown[0].group, true); assert.equal(shown[0].silent, true); assert.equal(g.size, 0);
  assert.match(shown[0].body, /2 avisos/);
});

test('um aviso só sai com o próprio texto, em silêncio', () => {
  const { g, c, shown, adv } = mk();
  g.submit(e('a', c)); adv(4 * MIN);
  assert.deepEqual(shown.map(s => [s.key, s.silent, s.group]), [['a', true, false]]);
});

test('trocar de projeto/terminal é pausa: libera na hora', () => {
  const { g, c, shown } = mk();
  g.signal('type'); g.submit(e('a', c)); g.submit(e('b', c)); g.signal('switch');
  assert.equal(shown.length, 1); assert.equal(g.size, 0);
});

test('exceção: bloqueado há mais de 15 min avisa mesmo digitando, com som; o que não bloqueia continua esperando', () => {
  const { g, c, shown, adv } = mk();
  g.submit(e('bloq', c, { blocking: true })); g.submit(e('fim', c));
  for (let i = 0; i < 14; i++) { adv(MIN); g.signal('type'); }
  assert.equal(shown.length, 0, '14 min: ainda segura');
  adv(2 * MIN); g.signal('type');
  assert.deepEqual(shown.map(s => [s.key, s.silent]), [['bloq', false]]);
  assert.equal(g.size, 1, 'o "terminou" segue na fila');
});

test('já chegou bloqueado há mais de 15 min: avisa direto', () => {
  const { g, c, shown } = mk();
  assert.equal(g.submit(e('x', c, { blocking: true, since: c.t - 16 * MIN })), 'shown'); assert.equal(shown.length, 1);
});

test('mesma chave troca a antiga; aviso que perdeu o sentido não sai (valid)', () => {
  let ok = true; const { g, c, shown, adv } = mk({ valid: (q) => ok || q.key !== 'a' });
  g.submit(e('a', c)); g.submit(e('a', c)); assert.equal(g.size, 1);
  ok = false; adv(4 * MIN); assert.equal(shown.length, 0, 'o usuário já resolveu: não avisa');
});

test('teto de 200: descarta os mais velhos', () => {
  const { g, c } = mk();
  for (let i = 0; i < MAX_QUEUE + 30; i++) g.submit(e('k' + i, c));
  assert.equal(g.size, MAX_QUEUE); assert.equal(g.queue[0].key, 'k30'); assert.equal(g.queue.at(-1).key, 'k229');
});

test('desligar o foco com fila: o próximo tick solta tudo (nada fica preso)', () => {
  const { g, c, shown, st, adv } = mk();
  g.submit(e('a', c)); st.focus = false; adv(MIN);
  assert.equal(shown.length, 1); assert.equal(g.size, 0);
});
