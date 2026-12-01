'use strict';
// v1.0 orq (E6): dividir tarefa entre agentes. Repositório git temporário de verdade (como worktrees.test.js), banco em memória,
// pty/hook simulados. A prova com o Claude de verdade fica em test/e2e/orq-claude.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
process.env.GIT_CONFIG_GLOBAL = os.devNull; process.env.GIT_CONFIG_NOSYSTEM = '1';
const { open } = require('../../app/main/db');
const { Worktrees } = require('../../app/main/worktrees');
const { Orq, OrqError, claudeScreenReady, normPartes, instructionText, resolveText, MAX_ACTIVE } = require('../../app/main/orq');
const { AskBroker } = require('../../app/main/asks');

const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitIn = (dir, file, text) => { fs.writeFileSync(path.join(dir, file), text); sh(dir, 'add', '-A'); sh(dir, '-c', 'user.email=t@t.t', '-c', 'user.name=T', 'commit', '-q', '-m', 'mudou ' + file); };

const P = (n) => Array.from({ length: n }, (_, i) => ({ titulo: `Parte ${i + 1}`, instrucao: `Faça a coisa número ${i + 1} do projeto.`, arquivos: [`src/p${i + 1}.js`] }));

function setup({ level = 'intermediario', commit = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-orq-')));
  const repo = path.join(root, 'repo'); fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main'); sh(repo, 'config', 'user.email', 't@t.t'); sh(repo, 'config', 'user.name', 'T'); sh(repo, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'um\ndois\ntres\n');
  if (commit) { sh(repo, 'add', '-A'); sh(repo, '-c', 'user.email=t@t.t', '-c', 'user.name=T', 'commit', '-q', '-m', 'inicio'); }
  const store = open(':memory:');
  const project = store.createProject({ name: 'Meu App', paths: [repo] });
  store.saveTerminal({ id: 'tCaller', project_id: project.id, name: 'claude', startup: 'bancada:claude' });
  const wt = new Worktrees({ store, dir: path.join(root, 'dados', 'worktrees') });
  const log = { pasted: [], written: [], sent: [], opened: [], closed: [] };
  const hook = new Map(); const alive = new Set(); const screens = new Map(); const shellFg = new Set(); let clock = 1000000;
  const orq = new Orq({ store, worktrees: wt, level: () => level, hookState: (id) => hook.get(id) || null, ptyAlive: (id) => alive.has(id), screen: (id) => screens.get(id) || null,
    paste: (id, t) => { log.pasted.push([id, t]); return alive.has(id); }, write: (id, d) => { log.written.push([id, d]); return true; },
    programOk: (id) => alive.has(id) && !shellFg.has(id),
    send: (c, d) => log.sent.push([c, d]), open: (p) => log.opened.push(p), closeTerm: (id) => { log.closed.push(id); store.removeTerminal(id); },
    now: () => clock, setI: () => ({ unref() {} }), clearI: () => {}, setT: (fn) => { fn(); return { unref() {} }; },
    chatProject: 'chat' });
  const adv = (ms) => { clock += ms; };
  const ready = (id) => { alive.add(id); screens.set(id, { tail: 'Try "fix"  ⏵⏵ auto mode on (shift+tab to cycle)' }); };
  return { root, repo, store, project, wt, orq, log, hook, alive, ready, screens, shellFg, adv, done: () => { orq.stop(); fs.rmSync(root, { recursive: true, force: true }); } };
}
const card = (c, partes = P(3), extra = {}) => c.orq.card('dividir', { titulo: 'Tela nova', partes, ...extra }, { project: c.project.id, term: 'tCaller' });
const approve = (c, cd, payload = {}) => c.orq.confirm(cd, { acao: 'confirmar', partes: cd.args.partes.map(p => ({ idx: p.idx, titulo: p.titulo, instrucao: p.instrucao })), ...payload }, 'tCaller');

// ---------- o parser ----------
test('normPartes: 2 a 5 partes, título e instrução obrigatórios, tetos de tamanho', () => {
  assert.equal(normPartes({ partes: P(2) }).length, 2); assert.equal(normPartes({ partes: P(5) }).length, 5);
  assert.throws(() => normPartes({ partes: P(1) }), e => e.code === 'FEW');
  assert.throws(() => normPartes({ partes: P(6) }), e => e.code === 'MANY');
  assert.throws(() => normPartes({}), e => e.code === 'FEW');
  assert.throws(() => normPartes({ partes: [{ titulo: '', instrucao: 'faça isto aqui direito' }, ...P(1)] }), /sem "titulo"/);
  assert.throws(() => normPartes({ partes: [{ titulo: 'a', instrucao: 'curto' }, ...P(1)] }), /sem "instrucao"/);
  const big = normPartes({ partes: [{ titulo: 'T'.repeat(500), instrucao: 'x'.repeat(5000), arquivos: Array.from({ length: 20 }, (_, i) => 'a'.repeat(400) + i) }, ...P(1)] });
  assert.equal(big[0].titulo.length, 60); assert.equal(big[0].instrucao.length, 2000); assert.equal(big[0].arquivos.length, 8); assert.equal(big[0].arquivos[0].length, 160);
  assert.throws(() => normPartes({ partes: Array.from({ length: 5 }, () => ({ titulo: 't', instrucao: 'y'.repeat(2000), arquivos: Array.from({ length: 8 }, () => 'z'.repeat(160)) })) }), e => e.code === 'BIG');
  assert.throws(() => normPartes({ partes: 'não é lista' }), e => e.code === 'FEW');
});

test('normPartes: controles (inclusive ESC) saem; a instrução mantém quebras de linha', () => {
  const [a] = normPartes({ partes: [{ titulo: 'a\x1b[2Jb\nc', instrucao: 'linha 1\r\nlinha\x1b[201~ 2\x07\x00 ok', arquivos: ['x\x1by'] }, ...P(1)] });
  assert.equal(a.titulo, 'a [2Jb c');
  assert.ok(!/[\x00-\x09\x0b-\x1f\x7f]/.test(a.instrucao)); assert.ok(a.instrucao.includes('\n'));
  assert.ok(!a.arquivos[0].includes('\x1b'));
});

test('texto colado no terminal: tem a parte, a branch e a regra de não fazer merge; sem ESC', () => {
  const t = instructionText({ parte: { titulo: 'Login', instrucao: 'Fazer o login', arquivos: ['a.js'] }, n: 2, total: 3, branch: 'tarefa/login-2', base: 'main', titulo: 'Tela' });
  assert.match(t, /parte 2 de 3/); assert.match(t, /tarefa\/login-2/); assert.match(t, /Fazer o login/); assert.match(t, /Arquivos prováveis: a\.js/); assert.match(t, /Não faça merge, não faça push/);
  assert.ok(!/\x1b/.test(t));
  const r = resolveText({ branch: 'tarefa/x', base: 'ma;in $(x)', files: ['a.txt', 'b\x1b.txt'] });
  assert.match(r, /em mainx houve conflito/); assert.ok(!/[$\x1b]/.test(r), r); assert.match(r, /a\.txt/);
});

test('claudeScreenReady: só depois do diálogo de confiança', () => {
  const dlg = 'Accessingworkspace: Quick safety check: Is this a project you trust? ❯No,exit Yes,Itrustthisfolder Enter to confirm · Esc to cancel';
  const main = '\x1b[2mTry "write a test"\x1b[0m ⏵⏵ auto mode on (shift+tab to cycle)';
  assert.equal(claudeScreenReady(dlg), false);
  assert.equal(claudeScreenReady(dlg + main), true, 'o diálogo ficou para trás na tela');
  assert.equal(claudeScreenReady(main + dlg), false, 'o diálogo apareceu depois');
  assert.equal(claudeScreenReady(''), false); assert.equal(claudeScreenReady(null), false);
  assert.equal(claudeScreenReady('? for shortcuts'), true);
});

// ---------- o cartão ----------
test('cartão: nada é criado antes do clique; mostra partes, IA padrão e o limite', () => {
  const c = setup();
  try {
    const cd = card(c);
    assert.equal(cd.acao, 'dividir'); assert.equal(cd.svc, 'orq'); assert.equal(cd.args.partes.length, 3); assert.equal(cd.args.engine, 'claude'); assert.equal(cd.args.livre, 5);
    assert.equal(c.store.listTasks(c.project.id).length, 0); assert.equal(c.store.db.prepare('SELECT COUNT(*) c FROM splits').get().c, 0);
  } finally { c.done(); }
});

test('cartão: na Conversa Simples exige o projeto; recusa projeto sem pasta, terminal que já é parte e partes demais', () => {
  const c = setup();
  try {
    assert.throws(() => c.orq.card('dividir', { partes: P(2) }, { project: 'chat', term: 'x' }), /dentro de um projeto/);
    const viaNome = c.orq.card('dividir', { projeto: 'meu app', partes: P(2) }, { project: 'chat', term: 'x' });
    assert.equal(viaNome.args.projeto.id, c.project.id);
    assert.throws(() => c.orq.card('dividir', { projeto: 'não existe', partes: P(2) }, { project: 'chat' }), /Não achei/);
    const vazio = c.store.createProject({ name: 'Sem pasta', paths: [] });
    assert.throws(() => c.orq.card('dividir', { partes: P(2) }, { project: vazio.id }), /não tem pasta/);
    assert.throws(() => c.orq.card('desconhecida', {}, {}), /desconhecida/);
  } finally { c.done(); }
});

// ---------- aprovar: tarefas, terminais, entrega ----------
test('aprovar (intermediário): 1 tarefa isolada + 1 terminal por parte; instrução colada COM Enter quando o Claude abre', async () => {
  const c = setup({ level: 'intermediario' });
  try {
    const r = await approve(c, card(c));
    assert.equal(r.ok, true); assert.match(r.text, /Criei 3 tarefa/);
    const tasks = c.store.listTasks(c.project.id); assert.equal(tasks.length, 3);
    const parts = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all(); assert.equal(parts.length, 3);
    parts.forEach((p, i) => {
      const task = c.store.getTask(p.task_id); const term = c.store.getTerminal(p.term_id);
      assert.equal(task.branch.startsWith('tarefa/'), true); assert.ok(fs.existsSync(task.path));
      assert.equal(term.cwd, task.path); assert.equal(term.startup, 'bancada:claude'); assert.match(term.name, new RegExp(`^parte ${i + 1}`));
    });
    assert.equal(c.log.opened.length, 1); assert.equal(c.log.opened[0].termIds.length, 3);
    // ainda ninguém abriu o Claude: nada colado
    c.orq.tick(); assert.equal(c.log.pasted.length, 0);
    // o terminal 1 sobe, mas ainda mostra o diálogo "confiar nesta pasta": nada colado
    const t1 = parts[0].term_id; c.alive.add(t1); c.screens.set(t1, { tail: 'Quick safety check ... Enter to confirm · Esc to cancel', quietMs: 5000 });
    c.orq.tick(); assert.equal(c.log.pasted.length, 0, 'diálogo de confiança na tela');
    c.ready(t1); c.orq.tick(); assert.equal(c.log.pasted.length, 0, 'a caixa de pedido acabou de aparecer: espera ficar estável');
    c.adv(1000); c.orq.tick(); assert.equal(c.log.pasted.length, 0);
    c.adv(1100); c.orq.tick();
    assert.equal(c.log.pasted.length, 1); assert.equal(c.log.pasted[0][0], t1); assert.match(c.log.pasted[0][1], /Parte 1/);
    assert.deepEqual(c.log.written, [[t1, '\r']]);
    // as outras só quando abrirem
    c.orq.tick(); assert.equal(c.log.pasted.length, 1);
  } finally { c.done(); }
});

test('aprovar (iniciante): instrução colada SEM Enter', async () => {
  const c = setup({ level: 'iniciante' });
  try {
    await approve(c, card(c, P(2)));
    const [p1] = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
    c.ready(p1.term_id); c.orq.tick(); c.adv(2100); c.orq.tick();
    assert.equal(c.log.pasted.length, 1); assert.deepEqual(c.log.written, []);
    const v = c.orq.list()[0].partes[0]; assert.equal(v.estado, 'esperando'); assert.match(v.nota, /aperte Enter/);
  } finally { c.done(); }
});

test('aprovar: o que a pessoa editou vale; parte removida não é criada; título/instrução vêm do cartão, não de campo inventado', async () => {
  const c = setup();
  try {
    const cd = card(c, P(3));
    const r = await c.orq.confirm(cd, { acao: 'confirmar', engine: 'claude', partes: [
      { idx: 0, titulo: 'Login novo', instrucao: 'Troque o login pelo novo fluxo, por favor.' },
      { idx: 2, titulo: 'Relatórios' }, { idx: 9, titulo: 'fantasma', instrucao: 'não existe no cartão' }, { idx: 2, titulo: 'duplicada' }] }, 'tCaller');
    assert.equal(r.ok, true);
    const rows = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all(); assert.equal(rows.length, 2);
    assert.equal(rows[0].title, 'Login novo'); assert.match(rows[0].instruction, /novo fluxo/);
    assert.equal(rows[1].title, 'Relatórios'); assert.match(rows[1].instruction, /número 3/, 'instrução vazia cai na do cartão');
    const r0 = await c.orq.confirm(card(c, P(2)), { acao: 'confirmar', partes: [] }, 'tCaller');
    assert.equal(r0.ok, true); assert.match(r0.text, /removeu todas/); assert.equal(c.store.listTasks(c.project.id).length, 2);
  } finally { c.done(); }
});

test('recusar: nada é criado e a IA recebe a recusa', async () => {
  const c = setup();
  try {
    const r = await c.orq.confirm(card(c), { acao: 'recusar' }, 'tCaller');
    assert.equal(r.ok, true); assert.match(r.text, /NÃO aprovou/);
    assert.equal(c.store.listTasks(c.project.id).length, 0); assert.equal(c.store.db.prepare('SELECT COUNT(*) c FROM splits').get().c, 0);
  } finally { c.done(); }
});

test('celular: confirmar é LOCAL_ONLY e não cria nada', async () => {
  const c = setup();
  try {
    await assert.rejects(c.orq.confirm(card(c), { acao: 'confirmar', partes: [{ idx: 0 }] }, 'tCaller', { remote: true }), e => e.code === 'LOCAL_ONLY');
    assert.equal(c.store.listTasks(c.project.id).length, 0);
  } finally { c.done(); }
});

test('limite: no máximo 5 partes abertas ao mesmo tempo, somando as divisões', async () => {
  const c = setup();
  try {
    assert.equal((await approve(c, card(c, P(3)))).ok, true);
    assert.throws(() => card(c, P(3)), /Só cabem mais 2/);
    const cd = card(c, P(2)); assert.equal(cd.args.livre, 2);
    assert.equal((await approve(c, cd)).ok, true);
    assert.equal(c.orq.activeCount(), MAX_ACTIVE);
    assert.throws(() => card(c, P(2)), /Já há 5 partes abertas/);
    // o cartão antigo, aprovado depois de o limite estourar, também é barrado
    const c2 = setup(); const cd2 = card(c2, P(3)); await approve(c2, card(c2, P(3)));
    const r = await approve(c2, cd2); assert.equal(r.ok, false); assert.equal(r.retry, true); assert.match(r.text, /Só cabem/);
    c2.done();
  } finally { c.done(); }
});

test('falha no meio: o que já tinha sido criado é desfeito e o cartão volta para a tela corrigir', async () => {
  const c = setup({ commit: false });             // repositório sem nenhum commit: a tarefa isolada recusa
  try {
    const r = await approve(c, card(c, P(2)));
    assert.equal(r.ok, false); assert.equal(r.retry, true); assert.match(r.text, /nenhum commit/);
    assert.equal(c.store.listTasks(c.project.id).length, 0); assert.equal(c.store.db.prepare('SELECT COUNT(*) c FROM splits').get().c, 0);
  } finally { c.done(); }
  const d = setup();
  try {
    sh(d.repo, 'checkout', '-q', '--detach');       // sem branch: a 1ª parte já falha; e se a 2ª falhasse, a 1ª seria desfeita
    const r = await approve(d, card(d, P(2))); assert.equal(r.retry, true);
    assert.equal(d.store.listTasks(d.project.id).length, 0);
    assert.equal(sh(d.repo, 'worktree', 'list').split('\n').length, 1);
  } finally { d.done(); }
});

// ---------- o painel ----------
test('painel: estado de cada parte vem dos sinais da IA; juntada/descartada vêm da tarefa; conflito é lembrado', async () => {
  const c = setup();
  try {
    await approve(c, card(c, P(3)));
    const rows = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
    const st = () => c.orq.list({ projectId: c.project.id })[0].partes.map(p => p.estado);
    assert.deepEqual(st(), ['preparando', 'preparando', 'preparando']);
    c.hook.set(rows[0].term_id, 'working'); c.hook.set(rows[1].term_id, 'waiting'); c.hook.set(rows[2].term_id, 'done');
    assert.deepEqual(st(), ['trabalhando', 'esperando', 'pronta']);
    assert.equal(c.store.db.prepare('SELECT started FROM split_parts WHERE idx=0').get().started, 1, 'persistido: sobrevive a reabrir');
    // a IA 3 mexeu num arquivo e a pessoa junta (o mesmo Concluir da Tarefa isolada)
    const t3 = c.store.getTask(rows[2].task_id); commitIn(t3.path, 'p3.js', 'feito\n');
    const res = await c.wt.conclude(t3.id, {}); c.orq.afterConclude(t3.id, res);
    assert.equal(res.merged, true);
    assert.deepEqual(st(), ['trabalhando', 'esperando', 'juntada']);
    assert.equal(fs.readFileSync(path.join(c.repo, 'p3.js'), 'utf8'), 'feito\n');
    // descartar a 2
    await c.wt.discard(rows[1].task_id, {}); assert.deepEqual(st(), ['trabalhando', 'descartada', 'juntada']);
    // quando nada mais está aberto a divisão some do painel
    await c.wt.discard(rows[0].task_id, {}); assert.equal(c.orq.list().length, 0);
    assert.equal(c.orq.activeCount(), 0, 'abrir espaço para novas partes');
  } finally { c.done(); }
});

test('conflito: o Juntar desfaz, o painel explica e "pedir à IA" cola SEM Enter; juntar de novo limpa', async () => {
  const c = setup();
  try {
    await approve(c, card(c, P(2)));
    const rows = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
    const t = c.store.getTask(rows[0].task_id);
    commitIn(t.path, 'a.txt', 'um\nDOIS-DA-PARTE\ntres\n'); commitIn(c.repo, 'a.txt', 'um\nDOIS-DA-MAIN\ntres\n');
    const res = await c.wt.conclude(t.id, {}); c.orq.afterConclude(t.id, res);
    assert.equal(res.conflict, true);
    assert.equal(sh(c.repo, 'status', '--porcelain'), '', 'a Bancada desfez a tentativa');
    const v = c.orq.list()[0].partes[0]; assert.equal(v.estado, 'conflito'); assert.deepEqual(v.conflito.files, ['a.txt']);
    // sem terminal aberto: avisa
    assert.throws(() => c.orq.askResolve(rows[0].id), e => e.code === 'NO_TERM');
    c.alive.add(rows[0].term_id);
    assert.equal(c.orq.askResolve(rows[0].id), true);
    const last = c.log.pasted[c.log.pasted.length - 1]; assert.equal(last[0], rows[0].term_id); assert.match(last[1], /git merge main/); assert.match(last[1], /a\.txt/);
    assert.deepEqual(c.log.written, [], 'sem Enter');
    // a IA resolveu: junta de novo
    sh(t.path, '-c', 'user.email=t@t.t', '-c', 'user.name=T', 'merge', '-q', '-X', 'theirs', 'main', '-m', 'resolve');
    c.orq.clearConflict(rows[0].id);
    const res2 = await c.wt.conclude(t.id, {}); c.orq.afterConclude(t.id, res2); assert.equal(res2.merged, true);
    assert.equal(c.orq.list()[0].partes[0].estado, 'juntada');
  } finally { c.done(); }
});

test('colar instrução de novo: só com terminal aberto, sem Enter', async () => {
  const c = setup();
  try {
    await approve(c, card(c, P(2)));
    const [p] = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
    assert.throws(() => c.orq.pasteInstruction(p.id), e => e.code === 'NO_TERM');
    c.alive.add(p.term_id); assert.equal(c.orq.pasteInstruction(p.id), true);
    assert.match(c.log.pasted.at(-1)[1], /Parte 1/); assert.deepEqual(c.log.written, []);
    assert.throws(() => c.orq.pasteInstruction('naoexiste'), e => e.code === 'GONE');
  } finally { c.done(); }
});

test('"Dividir em tarefas" do projeto: abre um terminal do Claude e cola o pedido mandando usar a ferramenta (Enter só no intermediário)', () => {
  for (const [level, enter] of [['intermediario', true], ['iniciante', false]]) {
    const c = setup({ level });
    try {
      assert.throws(() => c.orq.startDivide({ projectId: c.project.id, pedido: 'curto' }), e => e.code === 'EMPTY');
      const { termId } = c.orq.startDivide({ projectId: c.project.id, pedido: 'Montar a tela de treinos e a de relatórios\x1b[201~ do app' });
      assert.equal(c.store.getTerminal(termId).startup, 'bancada:claude'); assert.equal(c.log.opened.at(-1).termIds[0], termId);
      c.ready(termId); c.orq.tick(); c.adv(2100); c.orq.tick();
      const [, text] = c.log.pasted.at(-1); assert.match(text, /mcp__bancada__dividir/); assert.match(text, /tela de treinos/); assert.ok(!/\x1b/.test(text));
      assert.equal(c.log.written.length, enter ? 1 : 0);
    } finally { c.done(); }
  }
});

test('entrega desiste depois de 10 min (o painel oferece "Colar instrução") e o temporizador some', async () => {
  const c = setup(); let cleared = 0; c.orq.clearI = () => { cleared++; };
  try {
    await approve(c, card(c, P(2)));
    assert.equal(c.orq.waiting.size, 2);
    c.adv(11 * 60 * 1000); c.orq.tick();
    assert.equal(c.orq.waiting.size, 0); assert.equal(cleared, 1); assert.equal(c.log.pasted.length, 0);
    assert.match(c.orq.list()[0].partes[0].nota, /Colar instrução/);
  } finally { c.done(); }
});

test('forget: só tira da lista divisão sem parte aberta', async () => {
  const c = setup();
  try {
    await approve(c, card(c, P(2)));
    const id = c.store.db.prepare('SELECT id FROM splits').get().id;
    assert.throws(() => c.orq.forget(id), e => e.code === 'OPEN');
    for (const p of c.store.db.prepare('SELECT * FROM split_parts').all()) await c.wt.discard(p.task_id, {});
    assert.equal(c.orq.forget(id), true); assert.equal(c.store.db.prepare('SELECT COUNT(*) c FROM split_parts').get().c, 0);
  } finally { c.done(); }
});

// ---------- o canal do Claude (servidor MCP de verdade) ----------
test('ferramenta MCP `dividir`: o cartão chega à Bancada e a resposta volta ao Claude', async () => {
  const { spawn } = require('child_process');
  const c = setup();
  const broker = new AskBroker({ dir: path.join(c.root, 'ask'), store: c.store, orq: c.orq, onChange: () => {}, paste: () => true }).setup();
  broker.start();
  const cfg = JSON.parse(fs.readFileSync(broker.configFor('tCaller', c.project.id), 'utf8')).mcpServers.bancada;
  const proc = spawn(cfg.command, cfg.args, { env: { ...process.env, ...cfg.env }, stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = new Map(); let buf = ''; let n = 0;
  proc.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); const w = waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } } });
  const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const until = async (fn, ms = 5000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await new Promise(r => setTimeout(r, 40)); } throw new Error('tempo esgotado'); };
  try {
    const tl = await rpc('tools/list', {}); const tool = tl.result.tools.find(t => t.name === 'dividir');
    assert.ok(tool); assert.equal(tool.inputSchema.properties.partes.minItems, 2); assert.equal(tool.inputSchema.properties.partes.maxItems, 5);
    // 1 parte só: recusa com texto que o Claude entende, sem cartão
    const few = await rpc('tools/call', { name: 'dividir', arguments: { partes: P(1) } });
    assert.equal(few.result.isError, true); assert.match(few.result.content[0].text, /2 a 5 partes/); assert.equal(broker.list().length, 0);
    // pedido bom: cartão aparece; aprovar no computador cria as tarefas e responde
    const call = rpc('tools/call', { name: 'dividir', arguments: { titulo: 'Tela', partes: P(2) } });
    const ask = await until(() => broker.list()[0]);
    assert.equal(ask.kind, 'acao'); assert.equal(ask.acao, 'dividir'); assert.equal(ask.args.partes.length, 2);
    assert.equal(c.store.listTasks(c.project.id).length, 0, 'nada criado antes do clique');
    await assert.rejects(async () => broker.answer(ask.id, { acao: 'confirmar', partes: [{ idx: 0 }] }), e => e.code === 'LOCAL_ONLY');   // celular (remote=true por padrão)
    assert.equal(broker.list().length, 1, 'o cartão continua aberto');
    const ans = await broker.answer(ask.id, { acao: 'confirmar', partes: [{ idx: 0 }, { idx: 1 }] }, { remote: false });
    assert.match(ans.text, /Criei 2 tarefa/);
    const done = await call; assert.match(done.result.content[0].text, /Criei 2 tarefa/); assert.equal(done.result.isError, false);
    assert.equal(c.store.listTasks(c.project.id).length, 2);
  } finally { proc.kill(); broker.stop(); c.done(); }
});

// pentest 2026-12-01: a instrução é texto da IA. Terminal que voltou a ser o shell (a IA saiu ou não abriu) não recebe colagem
// nem Enter — nem pela entrega automática, nem pelos botões "Colar instrução" e "Pedir para resolver".
test('instrução não é colada nem recebe Enter quando o shell está em primeiro plano (a IA saiu)', async () => {
  const c = setup();
  try {
    const cd = card(c); const r = await approve(c, cd); assert.ok(r.ok, JSON.stringify(r));
    const parts = c.store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
    for (const p of parts) { c.ready(p.term_id); c.shellFg.add(p.term_id); }
    c.adv(60000); c.orq.tick(); c.adv(60000); c.orq.tick();
    assert.equal(c.log.pasted.filter(([id]) => parts.some(p => p.term_id === id)).length, 0, 'nada colado no shell');
    assert.equal(c.log.written.length, 0, 'nenhum Enter');
    assert.throws(() => c.orq.pasteInstruction(parts[0].id), e => e.code === 'NO_AGENT');
    c.store.db.prepare('UPDATE split_parts SET conflict=? WHERE id=?').run(JSON.stringify({ files: ['a.txt'] }), parts[0].id);
    assert.throws(() => c.orq.askResolve(parts[0].id), e => e.code === 'NO_AGENT');
    // a IA abriu de novo: o botão volta a colar (sem Enter)
    c.shellFg.delete(parts[0].term_id);
    assert.equal(c.orq.pasteInstruction(parts[0].id), true);
  } finally { c.done(); }
});

test('agentInFront: shell nunca; Claude pelo nome/versão; Windows só Claude com hooks', () => {
  const { agentInFront } = require('../../app/main/orq');
  const o = (fg, { win = false, hook = null, alive = true } = {}) => ({ foreground: () => fg, alive: () => alive, hookOf: () => hook, win });
  for (const sh of ['zsh', '-zsh', 'bash', 'sh', 'fish', 'login', 'pwsh', 'powershell.exe', '']) {
    assert.equal(agentInFront('t', 'codex', o(sh)), false, sh); assert.equal(agentInFront('t', 'claude', o(sh)), false, sh);
  }
  assert.equal(agentInFront('t', 'claude', o('2.1.319')), true); assert.equal(agentInFront('t', 'claude', o('claude')), true);
  assert.equal(agentInFront('t', 'claude', o('node')), false);
  assert.equal(agentInFront('t', 'codex', o('codex')), true); assert.equal(agentInFront('t', 'agy', o('node')), true);
  assert.equal(agentInFront('t', 'codex', o('codex', { alive: false })), false);
  assert.equal(agentInFront('t', 'claude', o('', { win: true, hook: { state: 'idle' } })), true);
  assert.equal(agentInFront('t', 'claude', o('', { win: true })), false);
  assert.equal(agentInFront('t', 'codex', o('', { win: true, hook: { state: 'idle' } })), false);
});

test('instructionText: nome de branch do repositório não leva $(...) nem crase para o texto colado', () => {
  const t = instructionText({ parte: { titulo: 'a', instrucao: 'faça a parte', arquivos: [] }, n: 1, total: 2, branch: 'bancada/x', base: 'main$(touch${IFS}/tmp/x)`id`', titulo: 't' });
  assert.ok(!/[$`]/.test(t.split('Sua parte')[0] + t.split('Ao terminar')[1]), t);
  assert.ok(t.includes('maintouchIFS/tmp/xid'));
});
