'use strict';
// v0.9 atenção (E8): ordem da fila "Quem precisa de mim", motivo, teto, resumo, "agentes demais" e "esfriando" (funções puras, com datas fixas).
const test = require('node:test');
const assert = require('node:assert');
const { buildQueue, buildSummary, coolingProjects, crowdCheck, MAX_QUEUE } = require('../../app/main/attention');

const NOW = Date.UTC(2026, 10, 30, 15, 0, 0);
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const snap = (o = {}) => ({ at: NOW, permissions: [], asks: [], waiting: [], errors: [], unseen: [], ...o });
const perm = (id, ago) => ({ kind: 'permission', id, term: 't' + id, project: 'p1', at: NOW - ago, tool: 'Bash', text: 'rm -rf x' });
const ask = (id, ago, kind, options = 0) => ({ kind, id, term: 't' + id, project: 'p1', at: NOW - ago, title: 'Pergunta ' + id, options });

test('ordem: permissão → pergunta com opções → lista → pergunta aberta → plano → erro/limite → terminou', () => {
  const q = buildQueue(snap({
    unseen: [{ kind: 'done', term: 'tD', project: 'p1', since: NOW - 5 * MIN }],
    errors: [{ kind: 'limit', term: 'tL', project: 'p1', since: NOW - 3 * MIN, message: 'limite', reset: '17:00' }],
    waiting: [{ kind: 'waiting', term: 'tP', project: 'p1', since: NOW - 4 * MIN, reason: 'plan', message: 'plano', hasCard: false }],
    asks: [ask('open', MIN, 'question', 0), ask('lista', MIN, 'list'), ask('opts', MIN, 'question', 3)],
    permissions: [perm('x', MIN)],
  }), { now: NOW });
  assert.deepEqual(q.items.map(i => i.kind), ['permission', 'question', 'list', 'question', 'waiting', 'limit', 'done']);
  assert.deepEqual(q.items.map(i => i.rank), [0, 1, 2, 3, 4, 5, 6]);
});

test('dentro do grupo, o mais antigo primeiro; empate estável', () => {
  const q = buildQueue(snap({ permissions: [perm('b', 2 * MIN), perm('a', 30 * MIN), perm('c', 10 * MIN)] }), { now: NOW });
  assert.deepEqual(q.items.map(i => i.key), ['permission:a', 'permission:c', 'permission:b']);
});

test('motivo: "toque único" para permissão, "esperando há N min" para o resto, sem palavra de atraso', () => {
  const q = buildQueue(snap({ permissions: [perm('x', MIN)], asks: [ask('q', 12 * MIN, 'question', 2)] }), { now: NOW });
  assert.equal(q.items[0].reason, 'toque único');
  assert.equal(q.items[1].reason, 'esperando há 12 min');
  for (const i of q.items) assert.doesNotMatch(i.reason + (i.coolText || ''), /atras|urgente|!/i);
});

test('espera sem cartão entra; com cartão não repete (permissão/pergunta já têm o cartão)', () => {
  const q = buildQueue(snap({ waiting: [
    { kind: 'waiting', term: 'a', project: 'p1', since: NOW - MIN, reason: 'question', message: 'm', hasCard: true },
    { kind: 'waiting', term: 'b', project: 'p1', since: NOW - MIN, reason: 'other', message: 'm', hasCard: false },
    { kind: 'waiting', term: 'c', project: 'p1', since: NOW - MIN, reason: 'permission', message: 'm', hasCard: false },
  ] }), { now: NOW });
  assert.deepEqual(q.items.map(i => [i.term, i.rank]), [['c', 0], ['b', 3]]);
});

test('limite mostra a hora em que zera; teto de 50 com total real', () => {
  const q = buildQueue(snap({ errors: [{ kind: 'limit', term: 'a', project: 'p', since: NOW, message: 'x', reset: '17:40' }] }), { now: NOW });
  assert.match(q.items[0].reason, /zera às 17:40/);
  const many = Array.from({ length: 80 }, (_, i) => perm('n' + i, i * MIN));
  const big = buildQueue(snap({ permissions: many }), { now: NOW });
  assert.equal(big.items.length, MAX_QUEUE); assert.equal(big.total, 80);
  assert.equal(big.items[0].key, 'permission:n79', 'o mais antigo na frente');
});

test('nomes entram pelo label; cartão sem resposta há 24 h esfria, "terminou" nunca esfria', () => {
  const q = buildQueue(snap({ asks: [ask('old', 2 * DAY + HOUR, 'question', 2), ask('new', 23 * HOUR, 'question', 2), ask('d', 25 * HOUR, 'question', 2)],
    unseen: [{ kind: 'done', term: 'tz', project: 'p1', since: NOW - 3 * DAY }] }),
  { now: NOW, label: (o) => ({ projectName: 'Proj', termName: 'T-' + o.term }) });
  const by = Object.fromEntries(q.items.map(i => [i.key, i]));
  assert.equal(by['question:old'].coolText, 'esfriando há 2 dias');
  assert.equal(by['question:d'].coolText, 'esfriando há 1 dia');
  assert.equal(by['question:new'].cooling, false);
  assert.equal(by['done:tz'].cooling, false);
  assert.equal(by['question:old'].projectName, 'Proj');
});

test('projetos em foco: esfriando só com 48 h sem visita; estante/inbox nunca; sem dado nunca inventa', () => {
  const projs = [
    { id: 'a', name: 'A', status: 'focus', last_touched_at: NOW - 3 * DAY },
    { id: 'b', name: 'B', status: 'focus', last_touched_at: NOW - 3 * DAY },
    { id: 'c', name: 'C', status: 'focus', last_touched_at: NOW - 47 * HOUR },
    { id: 'd', name: 'D', status: 'shelf', last_touched_at: NOW - 9 * DAY },
    { id: 'e', name: 'E', status: 'focus' },
  ];
  const r = coolingProjects(projs, { visits: { b: NOW - HOUR }, since: NOW - 10 * DAY, now: NOW });
  assert.deepEqual(r.map(x => x.project), ['e', 'a'], 'o que esfriou há mais tempo primeiro (e = só a data da 1ª anotação)');
  assert.equal(r.find(x => x.project === 'a').text, 'esfriando há 3 dias');
  assert.ok(!r.some(x => ['b', 'c', 'd'].includes(x.project)));
  // começou a anotar visitas agora: nada nasce esfriando
  assert.deepEqual(coolingProjects(projs, { since: NOW, now: NOW }), []);
  // "sem dado nenhum" e sem baseline: não inventa
  assert.deepEqual(coolingProjects([{ id: 'z', status: 'focus' }], { now: NOW }), []);
});

test('resumo: conta terminou / esperam / erro / limite / esfriando; vazio não avisa', () => {
  const q = buildQueue(snap({ permissions: [perm('x', MIN)], asks: [ask('q', MIN, 'question', 2)],
    unseen: [{ kind: 'done', term: 'a', project: 'p', since: NOW }, { kind: 'done', term: 'b', project: 'p', since: NOW }],
    errors: [{ kind: 'limit', term: 'c', project: 'p', since: NOW, message: 'x' }, { kind: 'error', term: 'd', project: 'p', since: NOW, message: 'y' }] }), { now: NOW });
  const s = buildSummary(q, [{ project: 'p', name: 'P', text: 'esfriando há 2 dias' }]);
  assert.deepEqual(s.counts, { done: 2, waiting: 2, errors: 2, limit: 1, cooling: 1 });
  assert.match(s.body, /terminou 2/); assert.match(s.body, /2 esperam você/); assert.match(s.body, /limite de uso em 1/); assert.match(s.body, /1 esfriando/);
  assert.equal(s.empty, false);
  assert.equal(buildSummary(buildQueue(snap(), { now: NOW })).empty, true);
});

test('agentes demais: só acima do limite, 1× por hora, limite editável', () => {
  assert.equal(crowdCheck({ working: 5, now: NOW }).show, false);
  const c = crowdCheck({ working: 6, now: NOW });
  assert.equal(c.show, true); assert.match(c.text, /^6 agentes ao mesmo tempo — a pesquisa mostra queda de qualidade acima de ~5$/);
  assert.equal(crowdCheck({ working: 9, lastAt: NOW - 59 * MIN, now: NOW }).show, false);
  assert.equal(crowdCheck({ working: 9, lastAt: NOW - 61 * MIN, now: NOW }).show, true);
  assert.equal(crowdCheck({ working: 4, max: 3, now: NOW }).show, true);
});
