'use strict';
// v1.0 retomar (E7): decisões (D-1), DECISOES.md, "onde parei", lembretes com hora (um temporizador) e os cartões do MCP de verdade.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawn } = require('child_process');
const { open } = require('../../app/main/db');
const { AskBroker } = require('../../app/main/asks');
const { Retomar, propor, aprovar, descartar, ondeLines, approvedDecisions, aiApproval, appendDecisionFile } = require('../../app/main/retomar');
const { buildOpeningText, prepareForTerminal, configure } = require('../../app/main/opening-context');
const A = require('../../app/main/attention');
const { AttentionSources } = require('../../app/main/attention-sources');

function mk(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ret dir-'));
  const store = open(path.join(dir, 'b.db'));
  const proj = path.join(dir, 'proj'); fs.mkdirSync(proj);
  const p = store.createProject({ name: 'Loja', paths: [proj] });
  const clock = { t: new Date(2025, 11, 2, 14, 30, 0).getTime() };
  const timers = []; const notes = []; const sent = [];
  const r = new Retomar({ store, now: () => clock.t, notify: (t, b, pl) => notes.push({ t, b, pl }), send: (c, d) => sent.push([c, d]),
    setT: (fn, ms) => { const h = { ms, cleared: false, unref() {} }; h.fn = () => { h.cleared = true; fn(); }; timers.push(h); return h; }, clearT: (h) => { if (h) h.cleared = true; }, ...extra });
  return { dir, store, proj, p, r, clock, timers, notes, sent };
}
const live = (timers) => timers.filter(t => !t.cleared);

// ---------- D-1: proposto → aprovado ----------
test('D-1: decisão nasce proposta, só vale depois de aprovada; DECISOES.md só depois', () => {
  const { store, p, proj, r } = mk();
  const prop = propor(store, 'decisao', 'Usar SQLite', p.id, { porque: 'Zero servidor' });
  assert.equal(prop.estado, 'proposto');
  assert.equal(store.db.prepare('SELECT estado FROM decisions WHERE id=?').get(prop.id).estado, 'proposto');
  assert.equal(approvedDecisions(store, p.id).length, 0);
  assert.equal(fs.existsSync(path.join(proj, 'DECISOES.md')), false);
  const row = aprovar(store, 'decisao', prop.id);
  const f = r.writeFile(row);
  assert.equal(f.ok, true);
  const md = fs.readFileSync(path.join(proj, 'DECISOES.md'), 'utf8');
  assert.match(md, /^# Decisões/);
  assert.match(md, /## \d{4}-\d{2}-\d{2} · Usar SQLite\n\n\*\*Porquê:\*\* Zero servidor\n/);
  assert.equal(approvedDecisions(store, p.id).length, 1);
  assert.throws(() => aprovar(store, 'decisao', prop.id), /já foi respondido/);   // não aprova duas vezes
});
test('descartar: proposta vira descartada e não entra em lugar nenhum', () => {
  const { store, p } = mk();
  const prop = propor(store, 'decisao', 'X', p.id, {});
  assert.equal(descartar(store, 'decisao', prop.id), true);
  assert.equal(approvedDecisions(store, p.id).length, 0);
  assert.throws(() => aprovar(store, 'decisao', prop.id), /já foi respondido/);
});
test('DECISOES.md: título de uma linha (sem injetar cabeçalho), acrescenta sem apagar, não segue link simbólico', () => {
  const { store, p, proj, r } = mk();
  const a = aprovar(store, 'decisao', propor(store, 'decisao', '# Título\n## injetado', p.id, { porque: 'a\nb' }).id);
  assert.equal(a.text.includes('\n'), false);
  r.writeFile(a);
  r.writeFile(aprovar(store, 'decisao', propor(store, 'decisao', 'Segunda', p.id, {}).id));
  const md = fs.readFileSync(path.join(proj, 'DECISOES.md'), 'utf8');
  assert.equal((md.match(/^## /gm) || []).length, 2);
  assert.match(md, /Segunda/); assert.match(md, /\(não informado\)/);
  // link simbólico para fora: recusa
  const alvo = path.join(os.tmpdir(), `alvo-${process.pid}.txt`); fs.writeFileSync(alvo, 'intacto');
  const proj2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ret2-')); fs.symlinkSync(alvo, path.join(proj2, 'DECISOES.md'));
  const res = appendDecisionFile(proj2, { text: 'x', why: '', decided_at: Date.now() });
  assert.equal(res.ok, false); assert.equal(fs.readFileSync(alvo, 'utf8'), 'intacto');
  assert.equal(appendDecisionFile(path.join(proj2, 'nao-existe'), { text: 'x', why: '' }).ok, false);
});
test('contexto de abertura: só decisões APROVADAS; "onde parei" escrito por IA só depois de aprovado', () => {
  const { store, p, dir } = mk();
  store.db.prepare("UPDATE projects SET where_stopped='Terminei o login', where_stopped_src='ai', where_stopped_at=1, next_step='Fazer o carrinho', next_step_src='ai' WHERE id=?").run(p.id);
  aprovar(store, 'decisao', propor(store, 'decisao', 'Usar SQLite', p.id, { porque: 'simples' }).id);
  propor(store, 'decisao', 'PROPOSTA-NAO-APROVADA', p.id, {});
  configure(path.join(dir, 'hooks'));
  const proj = store.getProject(p.id);
  const txt = prepareForTerminal(store, proj, 'tCtx1');
  assert.match(txt, /Decisões já tomadas/); assert.match(txt, /Usar SQLite/);
  assert.doesNotMatch(txt, /PROPOSTA-NAO-APROVADA/);
  assert.doesNotMatch(txt, /Terminei o login/); assert.doesNotMatch(txt, /carrinho/);   // escrito por IA, sem aprovação
  const r = new Retomar({ store });
  r.ondeAprovar(p.id);
  const txt2 = prepareForTerminal(store, store.getProject(p.id), 'tCtx2');
  assert.match(txt2, /Onde parou: Terminei o login/); assert.match(txt2, /Fazer o carrinho/);
  // a IA reescreve o resumo depois: volta a exigir aprovação
  store.db.prepare("UPDATE projects SET where_stopped='Outra coisa' WHERE id=?").run(p.id);
  assert.equal(aiApproval(store, store.getProject(p.id)).whereOk, false);
  // texto escrito pelo usuário ou heurístico nunca é barrado
  store.db.prepare("UPDATE projects SET where_stopped_src='user' WHERE id=?").run(p.id);
  assert.equal(aiApproval(store, store.getProject(p.id)).whereOk, true);
  assert.match(buildOpeningText({ name: 'X', where_stopped: 'a' }, [], { decisoes: [{ text: 'd1' }] }), /d1/);
});

// ---------- onde parei ----------
test('onde parei: 3 linhas com resumo + pendências + último commit; vazio quando não há nada; fecha por hoje', () => {
  const { store, p, r, clock } = mk();
  assert.equal(r.onde(p.id).vazio, true);
  store.db.prepare("UPDATE projects SET where_stopped='Login pronto', where_stopped_src='user', next_step='Fazer o carrinho' WHERE id=?").run(p.id);
  store.createItem({ project_id: p.id, text: 'Testar no celular', type: 'pending' });
  store.createItem({ project_id: p.id, text: 'Ajustar o logo', type: 'pending' });
  store.createItem({ project_id: p.id, text: 'Revisar textos', type: 'pending' });
  const o = r.onde(p.id, { subject: 'feat: login', at: 1 });
  assert.equal(o.linhas.length, 3); assert.equal(o.vazio, false);
  assert.match(o.linhas[0].texto, /Login pronto — último commit: feat: login/);
  assert.match(o.linhas[1].texto, /3 pendências: Testar no celular · Ajustar o logo · e mais 1/);
  assert.match(o.linhas[2].texto, /Fazer o carrinho/);
  assert.equal(o.fechado, false); assert.equal(o.precisaAprovar, false);
  r.ondeFechar(p.id);
  assert.equal(r.onde(p.id).fechado, true);                              // não reaparece no mesmo dia
  clock.t += 24 * 3600 * 1000;
  assert.equal(r.onde(p.id).fechado, false);                             // no dia seguinte volta
  assert.equal(ondeLines({ project: {}, pendings: [{ text: 'a' }] }).lines[2].texto, 'a');   // sem próximo passo: a 1ª pendência
  assert.equal(r.onde('inbox'), null);
});

// ---------- lembretes ----------
test('lembretes: UM temporizador no próximo vencimento; dispara, avisa e rearma', () => {
  const { r, p, clock, timers, notes, sent } = mk();
  const t1 = clock.t + 3 * 3600000, t2 = clock.t + 3600000;
  r.criarLembrete({ texto: 'depois', projeto: p.id, at: t1 });
  assert.equal(live(timers).length, 1);
  r.criarLembrete({ texto: 'antes', projeto: p.id, at: t2 });
  assert.equal(live(timers).length, 1);                                   // continua um só
  assert.ok(Math.abs(live(timers)[0].ms - 3600050) < 10);                 // o do que vence primeiro
  clock.t = t2 + 5000;
  live(timers)[0].fn();
  assert.equal(notes.length, 1); assert.match(notes[0].b, /antes/); assert.equal(notes[0].t, 'Lembrete');
  assert.equal(live(timers).length, 1); assert.ok(Math.abs(live(timers)[0].ms - (t1 - clock.t + 50)) < 10);
  assert.deepEqual(r.atencao().map(x => x.title), ['antes']);             // espera a pessoa na fila de atenção
  assert.ok(sent.some(([c]) => c === 'lembretes:disparou'));
  assert.equal(r.lembreteFeito(r.atencao()[0].id), true);
  assert.equal(r.atencao().length, 0);
});
test('lembrete vencido com a Bancada fechada avisa ao abrir (start), marcado como perdido', () => {
  const { r, p, clock, notes, store } = mk();
  r.criarLembrete({ texto: 'Ligar para o cliente', projeto: p.id, at: clock.t + 3600000 });
  clock.t += 5 * 3600000;                                                  // "app fechado" por 5 h
  const r2 = new Retomar({ store, now: () => clock.t, notify: (t, b) => notes.push({ t, b }), setT: () => ({ unref() {} }), clearT: () => {} });
  r2.start();
  assert.equal(notes.length, 1); assert.match(notes[0].t, /Lembrete perdido \(era 15:30\)/); assert.match(notes[0].b, /Ligar para o cliente/);
  assert.equal(r2.atencao()[0].late, true);
});
test('muitos vencidos de uma vez viram UM aviso', () => {
  const { r, p, clock, notes, store } = mk();
  for (let i = 0; i < 5; i++) r.criarLembrete({ texto: `l${i}`, projeto: p.id, at: clock.t + 60000 * (i + 1) });
  clock.t += 3600000; r.tick();
  assert.equal(notes.length, 1); assert.match(notes[0].b, /5 lembretes venceram/);
});
test('adiar, apagar, recusar passado e teto', () => {
  const { r, p, clock, timers } = mk();
  assert.throws(() => r.criarLembrete({ texto: 'x', projeto: p.id, at: clock.t - 1000 }), /já passou/);
  assert.throws(() => r.criarLembrete({ texto: '', projeto: p.id, at: clock.t + 1000 }), /do que lembrar/);
  const l = r.criarLembrete({ texto: 'x', projeto: p.id, at: clock.t + 60000 });
  clock.t += 120000; r.tick();
  const ad = r.lembreteAdiar(l.id, '1h');
  assert.equal(ad.estado, 'ativo'); assert.equal(ad.quando, clock.t + 3600000);
  assert.equal(r.atencao().length, 0);
  assert.throws(() => r.lembreteAdiar(l.id, 'zzz'), /adiar/);
  assert.equal(r.lembreteApagar(l.id), true); assert.equal(r.listLembretes().length, 0);
  assert.equal(live(timers).length, 0);                                    // sem lembrete ativo, sem temporizador
  for (let i = 0; i < 200; i++) r.db.prepare("INSERT INTO reminders (id,project_id,text,due_at,estado,created_at) VALUES (?, 'inbox','x',?, 'ativo', 1)").run('id' + i, clock.t + 1e6 + i);
  assert.throws(() => r.criarLembrete({ texto: 'mais um', projeto: p.id, at: clock.t + 1e7 }), /demais/);
});
test('temporizador nunca passa do limite do setTimeout (lembrete daqui a meses)', () => {
  const { r, p, clock, timers } = mk();
  r.criarLembrete({ texto: 'longe', projeto: p.id, at: clock.t + 90 * 86400000 });
  assert.ok(live(timers)[0].ms <= 2 ** 31 - 1);
});
test('fila de atenção: lembrete vencido aparece como item do projeto', () => {
  const { r, p, clock, store } = mk();
  r.criarLembrete({ texto: 'Testar o login', projeto: p.id, at: clock.t + 60000 });
  clock.t += 3600000; r.tick();
  const src = new AttentionSources({ store, now: () => clock.t, lembretes: () => r.atencao() });
  const q = A.buildQueue(src.snapshot(), { now: clock.t });
  const it = q.items.find(i => i.kind === 'reminder');
  assert.ok(it); assert.equal(it.project, p.id); assert.equal(it.title, 'Testar o login'); assert.doesNotMatch(it.reason, /atrasad/);
});

// ---------- MCP de verdade: decisao e lembrete ----------
function server(broker, termId, projectId) {
  const cfg = JSON.parse(fs.readFileSync(broker.configFor(termId, projectId), 'utf8')).mcpServers.bancada;
  const proc = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = ''; const waiting = new Map(); let n = 0;
  proc.stdout.on('data', (c) => { buf += c; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  return { proc, rpc, notify: (method, params) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n'), lastId: () => n };
}
const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 50)); } throw new Error('tempo esgotado'); };

function mkAsk() {
  const m = mk();
  m.store.saveTerminal({ id: 'tR1', project_id: m.p.id, name: 'Claude', startup: 'bancada:claude' });
  m.pasted = [];
  m.retomar = new Retomar({ store: m.store, notify: () => {}, send: () => {}, setT: () => ({ unref() {} }), clearT: () => {} });
  m.broker = new AskBroker({ dir: path.join(m.dir, 'ask'), store: m.store, retomar: m.retomar, onChange: () => {}, paste: () => true }).setup();
  return m;
}

test('MCP real: decisao → cartão → aprovado → DECISOES.md e banco; recusar não grava', async () => {
  const { broker, store, p, proj } = mkAsk();
  const s = server(broker, 'tR1', p.id);
  try {
    await s.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't' } });
    const call = s.rpc('tools/call', { name: 'decisao', arguments: { decisao: 'Usar SQLite em vez de Postgres', porque: 'Sem servidor para manter' } });
    const ask = await until(() => { broker.scan(); return broker.list()[0]; });
    assert.equal(ask.kind, 'acao'); assert.equal(ask.acao, 'decisao'); assert.equal(ask.args.texto, 'Usar SQLite em vez de Postgres');
    assert.equal(store.db.prepare("SELECT estado FROM decisions").get().estado, 'proposto');
    assert.equal(fs.existsSync(path.join(proj, 'DECISOES.md')), false);                 // nada escrito antes do clique
    await broker.answer(ask.id, { acao: 'confirmar', texto: 'Usar SQLite', porque: 'Sem servidor' }, { remote: true });   // celular também aprova
    const res = await call;
    assert.match(res.result.content[0].text, /Decisão aprovada e guardada em DECISOES\.md do projeto "Loja": Usar SQLite/);
    assert.equal(store.db.prepare("SELECT estado, text FROM decisions").get().estado, 'aprovado');
    assert.match(fs.readFileSync(path.join(proj, 'DECISOES.md'), 'utf8'), /Usar SQLite\n\n\*\*Porquê:\*\* Sem servidor/);

    const call2 = s.rpc('tools/call', { name: 'decisao', arguments: { decisao: 'Outra', porque: 'x' } });
    const ask2 = await until(() => { broker.scan(); return broker.list()[0]; });
    await broker.answer(ask2.id, { acao: 'recusar' });
    assert.match((await call2).result.content[0].text, /NÃO aprovou/);
    assert.equal(store.db.prepare("SELECT COUNT(*) c FROM decisions WHERE estado='aprovado'").get().c, 1);
    assert.equal(store.db.prepare("SELECT COUNT(*) c FROM decisions WHERE estado='descartado'").get().c, 1);

    // Esc no Claude (pedido cancelado): a proposta morre
    const call3 = s.rpc('tools/call', { name: 'decisao', arguments: { decisao: 'Cancelada', porque: 'x' } }); void call3;
    const ask3 = await until(() => { broker.scan(); return broker.list()[0]; });
    s.notify('notifications/cancelled', { requestId: s.lastId() });
    await until(() => { broker.scan(); return broker.list().length === 0; });
    assert.equal(store.db.prepare("SELECT estado FROM decisions WHERE text='Cancelada'").get().estado, 'descartado');
    assert.ok(ask3);
  } finally { s.proc.kill(); }
});

test('MCP real: lembrete → cartão mostra a data entendida → aprovado agenda; hora inválida vira erro para o Claude', async () => {
  const { broker, store, p, retomar } = mkAsk();
  const s = server(broker, 'tR1', p.id);
  broker.start();                                                                        // vigia a pasta, como no app (o erro volta sem cartão)
  try {
    await s.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't' } });
    const bad = await s.rpc('tools/call', { name: 'lembrete', arguments: { texto: 'x', quando: 'qualquer hora' } });
    assert.equal(bad.result.isError, true); assert.match(bad.result.content[0].text, /Não entendi o "quando"/);
    const call = s.rpc('tools/call', { name: 'lembrete', arguments: { texto: 'Testar o login', quando: 'amanhã às 10h' } });
    const ask = await until(() => { broker.scan(); return broker.list()[0]; });
    assert.equal(ask.acao, 'lembrete'); assert.match(ask.args.entendido, /às 10:00/); assert.equal(ask.args.ambiguo, false);
    assert.equal(store.db.prepare("SELECT estado FROM reminders").get().estado, 'proposto');
    assert.equal(retomar.listLembretes().length, 0);                                    // proposto não é lembrete ainda
    await broker.answer(ask.id, { acao: 'confirmar', texto: 'Testar o login', quando: 'amanhã às 10h' });
    const res = await call;
    assert.match(res.result.content[0].text, /Lembrete criado para .* às 10:00: Testar o login/);
    const l = retomar.listLembretes();
    assert.equal(l.length, 1); assert.equal(l[0].estado, 'ativo'); assert.equal(new Date(l[0].quando).getHours(), 10);
    // corrigir a hora no cartão: hora que não entende devolve erro e o cartão continua
    const call2 = s.rpc('tools/call', { name: 'lembrete', arguments: { texto: 'Outro', quando: 'daqui 2 horas' } }); void call2;
    const ask2 = await until(() => { broker.scan(); return broker.list()[0]; });
    await assert.rejects(() => broker.answer(ask2.id, { acao: 'confirmar', quando: 'blablabla' }), /Não entendi essa hora/);
    assert.equal(broker.list().length, 1);
    await broker.answer(ask2.id, { acao: 'confirmar', quando: 'sexta 15h' });
    assert.equal(retomar.listLembretes().length, 2);
  } finally { broker.stop(); s.proc.kill(); }
});

test('decisao sem projeto (terminal da Conversa Simples) é recusada com texto claro', () => {
  const { r } = mk();
  assert.throws(() => r.card('decisao', { decisao: 'x', porque: 'y' }, { project: null }), /não pertence a um projeto/);
  assert.throws(() => r.card('decisao', { decisao: '', porque: 'y' }, { project: 'inbox' }), /não pertence a um projeto|Diga a decisão/);
});
