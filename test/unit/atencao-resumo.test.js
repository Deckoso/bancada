'use strict';
// v0.9 atenção (E8): resumo em lote 3×/dia (sem duplicar ao reabrir), "agentes demais" com 1×/h e visitas/"esfriando" no hub.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { open } = require('../../app/main/db');
const { Morning } = require('../../app/main/morning');
const { AttentionHub } = require('../../app/main/attention-hub');
const V = require('../../app/main/validate');

const MIN = 60000, DAY = 86400000;
function mk(start = new Date(2026, 10, 30, 8, 59)) {
  const store = open(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-at-')), 'b.db'));
  const c = { t: start.getTime() };
  const st = { snap: { at: 0, permissions: [], asks: [], waiting: [], errors: [], unseen: [] }, hooks: [] };
  const attn = { snapshot: () => ({ ...st.snap, at: c.t }) };
  const sent = [];
  const mkHub = () => new AttentionHub({ attn, store, hooks: { list: () => st.hooks }, now: () => c.t, send: (ch, p) => sent.push([ch, p]) });
  const notes = [];
  const mkMorning = (hub) => new Morning({ store, notify: (t, b) => notes.push([t, b]), now: () => new Date(c.t), onSummary: (s) => hub.summarize(s), claim: (k) => hub.claimSlot(k) });
  return { store, c, st, sent, notes, mkHub, mkMorning };
}
const done = (term, ago, c) => ({ kind: 'done', term, project: 'inbox', since: c.t - ago });

test('3 horários: 09:00 (morning_time) + 13:00 e 17:30 editáveis; inválido e repetido saem', () => {
  const { store, mkHub, mkMorning } = mk();
  const m = mkMorning(mkHub());
  assert.deepEqual(m.times(), ['09:00', '13:00', '17:30']);
  store.kvSet('morning_time', '08:15'); store.kvSet('summary_extra', ['12:00', '12:00']);
  assert.deepEqual(m.times(), ['08:15', '12:00']);
  store.kvSet('summary_extra', []);
  assert.deepEqual(m.times(), ['08:15'], 'dá para desligar os extras');
});

test('13:00: uma notificação + um cartão com terminou/espera/erro/limite; sem nada a dizer, não avisa', () => {
  const { c, st, sent, notes, mkHub, mkMorning } = mk(new Date(2026, 10, 30, 13, 0));
  const m = mkMorning(mkHub());
  m.fireSlot('13:00');
  assert.equal(notes.length, 0, 'nada a dizer: silêncio'); assert.equal(sent.length, 0);
  st.snap.unseen = [done('a', 5 * MIN, c)];
  st.snap.errors = [{ kind: 'limit', term: 'b', project: 'inbox', since: c.t - MIN, message: 'x' }];
  st.snap.asks = [{ kind: 'question', id: 'q', term: 'c', project: 'inbox', at: c.t - 12 * MIN, title: 'Qual?', options: 2 }];
  c.t += DAY; m.fireSlot('13:00');
  assert.equal(notes.length, 1); assert.equal(notes[0][0], 'Bancada — resumo');
  assert.match(notes[0][1], /terminou 1/); assert.match(notes[0][1], /1 espera você/); assert.match(notes[0][1], /limite de uso em 1/);
  assert.equal(sent.length, 1); assert.equal(sent[0][0], 'attention:summary'); assert.equal(sent[0][1].sections.length, 3);
});

test('09:00 mantém o "hoje" e acrescenta o resumo na MESMA notificação', () => {
  const { c, st, notes, mkHub, mkMorning } = mk(new Date(2026, 10, 30, 9, 0));
  st.snap.unseen = [done('a', MIN, c)];
  mkMorning(mkHub()).fireSlot('09:00');
  assert.equal(notes.length, 1); assert.equal(notes[0][0], 'Bancada — hoje'); assert.match(notes[0][1], /terminou 1/);
});

test('não duplica: mesmo horário no mesmo dia dispara 1×, inclusive depois de fechar e reabrir o app', () => {
  const { c, st, notes, mkHub, mkMorning } = mk(new Date(2026, 10, 30, 17, 30));
  st.snap.unseen = [done('a', MIN, c)];
  mkMorning(mkHub()).fireSlot('17:30');
  mkMorning(mkHub()).fireSlot('17:30');                  // "reabriu": hub e agendador novos, mesmo banco
  assert.equal(notes.length, 1);
  c.t += DAY; mkMorning(mkHub()).fireSlot('17:30');      // outro dia: volta a valer
  assert.equal(notes.length, 2);
});

test('nunca de hora em hora: o agendador só tem os horários do resumo', () => {
  const { store, mkHub, mkMorning } = mk();
  const m = mkMorning(mkHub());
  assert.ok(m.times().length <= 3);
  assert.equal(store.kvGet('summary_fired', []).length, 0);
});

test('agentes demais: 6 trabalhando avisa; de novo só depois de 1 h; limite editável', () => {
  const { c, st, store, sent, mkHub } = mk();
  const hub = mkHub();
  st.hooks = Array.from({ length: 5 }, (_, i) => ({ id: 't' + i, state: 'working' }));
  assert.equal(hub.checkCrowd(), null);
  st.hooks.push({ id: 't6', state: 'working' });
  assert.match(hub.checkCrowd().text, /^6 agentes ao mesmo tempo/);
  assert.equal(sent.filter(s => s[0] === 'attention:crowd').length, 1);
  c.t += 30 * MIN; assert.equal(hub.checkCrowd(), null, 'meia hora depois: calado');
  c.t += 31 * MIN; assert.ok(hub.checkCrowd(), '1 h depois: pode de novo');
  c.t += 2 * 60 * MIN; store.kvSet('agents_max', 8); assert.equal(hub.checkCrowd(), null, 'limite subiu para 8');
});

test('esfriando no hub: visita grava (≤1× a cada 5 min), tira o projeto da lista; antes das 48 h não aparece', () => {
  const { c, store, mkHub } = mk();
  const p = store.createProject({ name: 'Foco', kind: 'software', status: 'focus' });
  const hub = mkHub();                                   // anota o começo das visitas
  assert.deepEqual(hub.cooling().map(x => x.project), []);
  c.t += 47 * 3600000; assert.equal(hub.cooling().length, 0);
  c.t += 2 * 3600000; assert.deepEqual(hub.cooling().map(x => x.project), [p.id]);
  assert.match(hub.cooling()[0].text, /^esfriando há 2 dias$/);
  hub.recordVisit(p.id); assert.equal(hub.cooling().length, 0, 'visitou: esfria de novo só daqui a 48 h');
  const before = JSON.stringify(store.kvGet('proj_visits')); c.t += MIN; hub.recordVisit(p.id);
  assert.equal(JSON.stringify(store.kvGet('proj_visits')), before, 'não regrava dentro de 5 min');
});

test('ajustes novos validados: foco, limite de agentes (2–20) e horários do resumo', () => {
  assert.deepEqual(V.settings({ focus_mode: 1, agents_max: 7, summary_extra: ['12:30'] }), { focus_mode: true, agents_max: 7, summary_extra: ['12:30'] });
  assert.throws(() => V.settings({ agents_max: 1 })); assert.throws(() => V.settings({ agents_max: 99 }));
  assert.throws(() => V.settings({ summary_extra: ['25:00'] })); assert.throws(() => V.settings({ summary_extra: ['10:00', '11:00', '12:00'] }));
  assert.throws(() => V.settings({ summary_extra: 'x' }));
});
