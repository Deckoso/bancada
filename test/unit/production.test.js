'use strict';
// v1.0 dash (E8): tela Produção — cálculo no processo principal com db fictício e repositórios git temporários.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { open } = require('../../app/main/db');
const { Production, parsePlanning, readState, commitTimes, CACHE_MS, FORCE_MIN_MS, SAMPLE_MS } = require('../../app/main/production');
const { handle, costOf, save } = require('../../app/main/status-line');
const { aggregate } = require('../../app/main/status');

const DAY = 24 * 3600 * 1000;
const NOW = new Date(2026, 11, 1, 10, 0, 0).getTime();     // terça, 01/12/2026 10:00 (hora local)
const at = (daysAgo, h = 12) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, 0, 0, 0); return d.getTime(); };

function tmp(p = 'prod dir-') { return fs.mkdtempSync(path.join(os.tmpdir(), p)); }
function git(dir, args, when) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  if (when) { const iso = new Date(when).toISOString(); env.GIT_AUTHOR_DATE = iso; env.GIT_COMMITTER_DATE = iso; }
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-C', dir, ...args], { env, stdio: 'pipe' }).toString();
}
function repo(commitDays) {
  const dir = tmp('prod repo-'); git(dir, ['init', '-q', '-b', 'main']);
  commitDays.forEach((d, i) => { fs.writeFileSync(path.join(dir, `f${i}.txt`), String(i)); git(dir, ['add', '--', `f${i}.txt`]); git(dir, ['commit', '-q', '-m', `c${i}`], at(d)); });
  return dir;
}
function mk(extra = {}) {
  const dir = tmp(); const store = open(path.join(dir, 'b.db'));
  const clock = { t: NOW };
  const calls = { n: 0, live: 0, max: 0 };
  const commits = extra.commits || (async (d, since) => { calls.n++; calls.live++; calls.max = Math.max(calls.max, calls.live); await new Promise(r => setTimeout(r, 5)); calls.live--; return commitTimes(d, since); });
  const prod = new Production({ store, limitsDir: dir, now: () => clock.t, commits, setT: () => ({ unref() {} }), clearT: () => {}, ...extra, ...(extra.commits ? {} : {}) });
  return { dir, store, prod, clock, calls };
}
const day = (r, k) => r.produced.days.find(d => d.day === k);
const dkey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- .planning/STATE.md ----------
test('parsePlanning: tabela de épicos (fase = primeiro não pronto; deferred fora da conta)', () => {
  const r = parsePlanning('# EXECUTION STATE — X\n\n| Épico | Status |\n|---|---|\n| E1 Base | DONE |\n| E2 Telas | ✅ abc |\n| E3 API | EM ANDAMENTO |\n| E4 Extra | PENDING |\n| E5 Nada | DEFERRED |\n');
  assert.equal(r.pct, 50); assert.equal(r.phase, 'E3 API'); assert.equal(r.source, 'épicos'); assert.match(r.title, /EXECUTION STATE/);
});
test('parsePlanning: tasks_completed/total tem prioridade; checklist como último recurso; vazio = null', () => {
  const a = parsePlanning('status: RUNNING\ntasks_completed: 3\ntasks_total: 12\ncurrent_epic: E2\n| E1 a | DONE |\n');
  assert.equal(a.pct, 25); assert.equal(a.phase, 'E2'); assert.equal(a.source, 'tarefas');
  const b = parsePlanning('# P\n- [x] a\n- [x] b\n- [ ] c\n- [ ] d\n');
  assert.equal(b.pct, 50); assert.equal(b.source, 'lista');
  assert.equal(parsePlanning('   '), null);
  const c = parsePlanning('status: COMPLETED\ntasks_completed: 83\ntasks_total: 83\ncurrent_epic: DONE\n');
  assert.equal(c.pct, 100); assert.equal(c.phase, 'Concluído');
});
test('readState: só .planning/STATE.md regular; link simbólico e arquivo gigante não são lidos', () => {
  const d = tmp(); fs.mkdirSync(path.join(d, '.planning'));
  assert.equal(readState(d), null);
  fs.writeFileSync(path.join(d, '.planning', 'STATE.md'), 'tasks_completed: 1\ntasks_total: 4\n');
  assert.equal(readState(d).pct, 25);
  const out = tmp(); fs.writeFileSync(path.join(out, 'x.md'), 'tasks_completed: 4\ntasks_total: 4\n');
  fs.rmSync(path.join(d, '.planning', 'STATE.md')); fs.symlinkSync(path.join(out, 'x.md'), path.join(d, '.planning', 'STATE.md'));
  assert.equal(readState(d), null, 'link simbólico: nada');
  fs.rmSync(path.join(d, '.planning', 'STATE.md')); fs.writeFileSync(path.join(d, '.planning', 'STATE.md'), 'x'.repeat(300 * 1024));
  assert.equal(readState(d), null);
});

// ---------- git de verdade ----------
test('commitTimes: repo temporário, só o que está na janela, ignora merges; fora de repo = null', async () => {
  const dir = repo([100, 40, 3, 0, 0])   // do mais antigo ao mais novo, como um histórico de verdade;
  const r = await commitTimes(dir, at(60));
  assert.equal(r.length, 4, 'o de 100 dias fica de fora');
  assert.equal(await commitTimes(tmp('sem-git-'), at(60)), null);
});
test('commitTimes: repositório com programa na config é pausado (git-safe) e o programa não roda', async () => {
  const dir = repo([0]); const marca = path.join(tmp(), 'rodou');
  fs.appendFileSync(path.join(dir, '.git', 'config'), `\n[core]\n\tfsmonitor = touch ${marca}\n`);
  assert.equal(await commitTimes(dir, at(10)), null);
  assert.equal(fs.existsSync(marca), false);
});
test('commitTimes: hooks desligados (um post-checkout/hook de log não roda) e pasta com nome de opção não vira opção', async () => {
  const base = tmp(); const dir = path.join(base, '--help'); fs.mkdirSync(dir);
  git(dir, ['init', '-q', '-b', 'main']); fs.writeFileSync(path.join(dir, 'a'), '1'); git(dir, ['add', '--', 'a']); git(dir, ['commit', '-q', '-m', 'x'], at(1));
  const r = await commitTimes(dir, at(10));      // caminho absoluto: "-C /…/--help" é argumento do -C, nunca opção
  assert.equal(r.length, 1);
});

// ---------- o snapshot ----------
test('snapshot: commits por dia e por semana, andamento (.planning), pendências, último trabalho/próximo passo', async () => {
  const { store, prod, calls } = mk();
  const dir = repo([8, 1, 0, 0]);
  fs.mkdirSync(path.join(dir, '.planning')); fs.writeFileSync(path.join(dir, '.planning', 'STATE.md'), '| E1 a | DONE |\n| E2 b | DONE |\n| E3 c | EM ANDAMENTO |\n| E4 d | PENDING |\n');
  const p = store.createProject({ name: 'Loja', paths: [dir], status: 'focus' });
  store.updateProject(p.id, { where_stopped: 'Terminei o carrinho', next_step: 'Ligar o pagamento' });
  const dir2 = tmp('sem-plano-'); const q = store.createProject({ name: 'Blog', paths: [dir2], status: 'shelf' });
  const it = store.createItem({ project_id: q.id, text: 'a' }); store.createItem({ project_id: q.id, text: 'b' });
  store.updateItem(it.id, { state: 'done' });
  const r = await prod.snapshot();
  const loja = r.projects.find(x => x.id === p.id), blog = r.projects.find(x => x.id === q.id);
  assert.equal(loja.pct, 50); assert.equal(loja.phase, 'E3 c'); assert.equal(loja.last, 'Terminei o carrinho'); assert.equal(loja.next, 'Ligar o pagamento');
  assert.equal(loja.commits7, 3); assert.equal(loja.commits14, 4);
  assert.equal(blog.pct, 50); assert.equal(blog.source, 'pendências');
  assert.equal(day(r, dkey(at(0))).commits, 2); assert.equal(day(r, dkey(at(1))).commits, 1); assert.equal(day(r, dkey(at(8))).commits, 1);
  assert.equal(r.produced.days.length, 14); assert.equal(r.produced.weeks.length, 8);
  assert.equal(r.produced.weeks.at(-1).commits, 3, 'semana de segunda 30/11 a hoje: 2 + 1');   // 01/12 (terça) e 30/11 (segunda)
  assert.equal(r.produced.totals.commits7, 3);
  assert.equal(r.produced.weeks.reduce((a, w) => a + w.commits, 0), 4);
  assert.equal(calls.n, 2, 'um git por pasta registrada');
  assert.ok(!r.projects.some(x => x.id === 'inbox' || x.id === 'conversa'), 'projetos de sistema ficam de fora');
});

test('snapshot: pendências fechadas entram por dia (updated_at)', async () => {
  const { store, prod } = mk({ commits: async () => [] });
  const p = store.createProject({ name: 'A', paths: [], status: 'focus' });
  const i1 = store.createItem({ project_id: p.id, text: 'x' }), i2 = store.createItem({ project_id: p.id, text: 'y' });
  store.updateItem(i1.id, { state: 'done' }); store.updateItem(i2.id, { state: 'done' });
  store.db.prepare('UPDATE items SET updated_at=? WHERE id=?').run(at(2), i2.id); store.db.prepare('UPDATE items SET updated_at=? WHERE id=?').run(at(0), i1.id);
  const r = await prod.snapshot();
  assert.equal(day(r, dkey(at(0))).tasks, 1); assert.equal(day(r, dkey(at(2))).tasks, 1); assert.equal(r.produced.totals.tasks7, 2);
});

test('travado: parado há X dias (ajustável, só projetos em foco), decisão/lembrete propostos, aprovações, lembretes vencidos', async () => {
  const att = { permissions: [{ project: 'P2', tool: 'Bash', text: 'rm -rf build', at: NOW - 1000 }], asks: [{ kind: 'question', project: 'P2', title: 'Qual banco?', at: NOW - 500 }] };
  const { store, prod, clock } = mk({ commits: async () => [], attention: () => att });
  const a = store.createProject({ name: 'Velho', paths: [], status: 'focus' }), b = store.createProject({ name: 'Novo', paths: [], status: 'focus' });
  const s = store.createProject({ name: 'Estante', paths: [], status: 'shelf' });
  store.db.prepare('UPDATE projects SET last_touched_at=? WHERE id=?').run(at(10), a.id);
  store.db.prepare('UPDATE projects SET last_touched_at=? WHERE id=?').run(at(0), b.id);
  store.db.prepare('UPDATE projects SET last_touched_at=? WHERE id=?').run(at(30), s.id);
  store.db.prepare("INSERT INTO decisions (id,project_id,text,why,estado,source,created_at) VALUES ('d1',?,'Usar Postgres','', 'proposto','ia',?)").run(b.id, at(0));
  store.db.prepare("INSERT INTO decisions (id,project_id,text,why,estado,source,created_at) VALUES ('d2',?,'Já aprovada','', 'aprovado','ia',?)").run(b.id, at(0));
  store.db.prepare("INSERT INTO reminders (id,project_id,text,due_at,estado,source,created_at) VALUES ('r1',?,'Ligar pro Zé',?, 'disparado','usuario',?)").run(a.id, at(1), at(2));
  store.db.prepare("INSERT INTO reminders (id,project_id,text,due_at,estado,source,created_at) VALUES ('r2',?,'Amanhã',?, 'ativo','usuario',?)").run(a.id, NOW + DAY, at(2));
  store.db.prepare("INSERT INTO reminders (id,project_id,text,due_at,estado,source,created_at) VALUES ('r3',?,'Venceu e ninguém viu',?, 'ativo','usuario',?)").run(a.id, NOW - 3600000, at(2));
  let r = await prod.snapshot();
  assert.deepEqual(r.stuck.idle.map(x => x.name), ['Velho'], 'estante não conta; o recente não conta');
  assert.equal(r.stuck.idle[0].days, 10);
  assert.deepEqual(r.stuck.pending.map(x => x.text), ['Usar Postgres']);
  assert.deepEqual(r.stuck.reminders.map(x => x.text).sort(), ['Ligar pro Zé', 'Venceu e ninguém viu']);
  assert.equal(r.stuck.approvals.length, 2); assert.match(r.stuck.approvals[0].text, /Bash/);
  assert.equal(r.stuck.total, 1 + 1 + 2 + 2);
  // ajuste: 30 dias → ninguém parado; valores fora da faixa são recusados
  assert.throws(() => prod.setStuckDays(0)); assert.throws(() => prod.setStuckDays(61)); assert.throws(() => prod.setStuckDays('x'));
  prod.setStuckDays(30); clock.t += 1;
  r = await prod.snapshot(); assert.equal(r.stuck.idle.length, 0); assert.equal(r.stuckDays, 30);
  assert.equal(store.kvGet('prod_stuck_days'), 30, 'o ajuste fica guardado');
});

test('cache de 5 min, "atualizar" no máximo a cada 30 s, e chamadas juntas dividem o mesmo cálculo', async () => {
  const { store, prod, clock, calls } = mk();
  store.createProject({ name: 'A', paths: [repo([0])], status: 'focus' });
  const [x, y] = await Promise.all([prod.snapshot(), prod.snapshot()]);
  assert.strictEqual(x, y); assert.equal(calls.n, 1);
  clock.t += 60000; assert.strictEqual(await prod.snapshot(), x, 'dentro de 5 min: do cache');
  await prod.snapshot({ force: true }); assert.equal(calls.n, 2, 'force depois de 30 s recalcula');
  clock.t += 5000; await prod.snapshot({ force: true }); assert.equal(calls.n, 2, 'force em seguida é ignorado (teto de 30 s)');
  clock.t += CACHE_MS + 1; await prod.snapshot(); assert.equal(calls.n, 3, 'passou 5 min: recalcula');
  assert.ok(FORCE_MIN_MS >= 30000);
});

test('git: nunca dois processos ao mesmo tempo, mesmo com dois snapshots pedidos juntos; só pastas registradas (no máximo 3 por projeto)', async () => {
  const { store, prod, calls } = mk();
  for (let i = 0; i < 4; i++) store.createProject({ name: 'P' + i, paths: [repo([0]), repo([1]), repo([2]), repo([3])], status: 'shelf' });
  await Promise.all([prod.snapshot(), prod.snapshot({ force: true })]);
  assert.equal(calls.max, 1, 'fila: 1 por vez');
  assert.equal(calls.n, 12, '4 projetos × 3 pastas (a 4ª pasta não é lida)');
  const { store: s2, prod: p2, calls: c2 } = mk(); s2.createProject({ name: 'Rel', paths: ['pasta/relativa', ''], status: 'focus' });
  await p2.snapshot(); assert.equal(c2.n, 0, 'caminho relativo/vazio não vai ao git');
});

// ---------- horas de agente ----------
test('horas de agente: amostra a cada 30 s só de quem trabalha, soma por dia e projeto, guarda 60 dias, ignora a Conversa', async () => {
  let busy = [];
  const { store, prod, clock } = mk({ commits: async () => [], busyTerms: () => busy });
  const p = store.createProject({ name: 'A', paths: [], status: 'focus' });
  store.saveTerminal({ id: 't1', project_id: p.id, name: 'x', cwd: '/x' });
  store.saveTerminal({ id: 't2', project_id: p.id, name: 'y', cwd: '/x' });
  store.ensureChatProject(); store.saveTerminal({ id: 'tc', project_id: 'conversa', name: 'c', cwd: '/c' });
  busy = ['t1', 't2', 'tc', 'fantasma'];
  for (let i = 0; i < 120; i++) prod.sample();          // 120 amostras × 30 s × 2 terminais = 2 h
  const r = await prod.snapshot();
  assert.equal(day(r, dkey(NOW)).hours, 2); assert.equal(r.produced.totals.hours7, 2);
  assert.equal(r.projects.find(x => x.id === p.id).hours7, 2);
  assert.deepEqual(r.ai.perProject.map(x => [x.name, x.hours7]), [['A', 2]]);
  assert.ok(r.produced.hoursSince);
  // sobrevive ao reinício (kv) e descarta o que passou de 60 dias
  prod.busy['2025-01-01'] = { x: 5 }; prod.flush();
  const again = new Production({ store, now: () => NOW, commits: async () => [] });
  assert.equal(again.busy['2025-01-01'], undefined); assert.equal(again.busy[dkey(NOW)][p.id], 3600 * 2);
  assert.equal(SAMPLE_MS, 30000);
});
test('horas de agente: um temporizador só, e start duas vezes não cria outro', () => {
  let n = 0; const { prod } = mk({ commits: async () => [], setT: () => { n++; return { unref() {} }; } });
  prod.start(); prod.start(); assert.equal(n, 1); prod.stop(); prod.stop();
});

// ---------- IAs ----------
test('IAs: limite do Claude (sobra), Codex, custo só se a barra de status trouxe; por projeto pelo terminal', async () => {
  const codex = () => ({ status: 'ready', limits: { five_hour: { pct: 30, resets_at: Math.floor(NOW / 1000) + 3600 }, seven_day: { pct: 85, resets_at: Math.floor(NOW / 1000) + 3 * 86400 }, plan: 'plus', reached: false } });
  const { dir, store, prod } = mk({ commits: async () => [], codex });
  const p = store.createProject({ name: 'A', paths: [], status: 'focus' });
  store.saveTerminal({ id: 'tA1', project_id: p.id, name: 'x', cwd: '/x' });
  const lim = path.join(dir, 'limits'); fs.mkdirSync(lim);
  const w = (id, o) => fs.writeFileSync(path.join(lim, id + '.json'), JSON.stringify({ at: NOW - 1000, account: 'padrao', ...o }));
  w('tA1', { five_hour: { pct: 62, resets_at: Math.floor(NOW / 1000) + 7200 }, seven_day: { pct: 41, resets_at: Math.floor(NOW / 1000) + 86400 * 2 }, cost: 1.5 });
  let r = await prod.snapshot();
  assert.equal(r.ai.claude.accounts.length, 1);
  assert.equal(r.ai.claude.accounts[0].five.left, 38); assert.equal(r.ai.claude.accounts[0].week.left, 59);
  assert.equal(r.ai.codex.five.left, 70); assert.equal(r.ai.codex.week.left, 15); assert.equal(r.ai.codex.plan, 'plus');
  assert.equal(r.ai.cost.total, 1.5);
  assert.deepEqual(r.ai.perProject.map(x => [x.name, x.cost]), [['A', 1.5]]);
  // sem cost em nenhum arquivo: nada de custo inventado
  w('tA1', { five_hour: { pct: 10, resets_at: Math.floor(NOW / 1000) + 7200 } });
  prod.invalidate(); r = await prod.snapshot();
  assert.equal(r.ai.cost, null); assert.deepEqual(r.ai.perProject, []);
  // arquivo grande, id inválido e velho (> 8 dias) são ignorados
  fs.writeFileSync(path.join(lim, 'grande.json'), JSON.stringify({ at: NOW, account: 'x', cost: 9, pad: 'x'.repeat(5000) }));
  fs.writeFileSync(path.join(lim, 'a b.json'), JSON.stringify({ at: NOW, account: 'y', cost: 9, five_hour: { pct: 1 } }));
  const old = path.join(lim, 'velho.json'); fs.writeFileSync(old, JSON.stringify({ at: NOW, account: 'z', cost: 9, five_hour: { pct: 1 } })); fs.utimesSync(old, new Date(NOW - 9 * DAY), new Date(NOW - 9 * DAY));
  prod.invalidate(); r = await prod.snapshot();
  assert.equal(r.ai.cost, null); assert.equal(r.ai.claude.accounts.length, 1);
});
test('IAs: sem nenhuma leitura, tudo vem vazio e sem erro (Codex desligado)', async () => {
  const { store, prod } = mk({ commits: async () => [] });
  store.createProject({ name: 'A', paths: [], status: 'focus' });
  const r = await prod.snapshot();
  assert.deepEqual(r.ai.claude.accounts, []); assert.equal(r.ai.codex.five, null); assert.equal(r.ai.codex.status, 'off'); assert.equal(r.ai.cost, null);
});

// ---------- barra de status: custo ----------
test('barra de status: custo (cost.total_cost_usd) entra no arquivo só quando existe; leitura só com custo não esconde a que tem limite', () => {
  assert.equal(costOf({ cost: { total_cost_usd: 1.23456 } }), 1.2346); assert.equal(costOf({ cost: { total_cost_usd: -1 } }), null);
  assert.equal(costOf({ cost: { total_cost_usd: 'x' } }), null); assert.equal(costOf({}), null); assert.equal(costOf(null), null);
  const d = tmp(); const env = { BANCADA_TERM_ID: 'tX', BANCADA_STATUSLINE_CHAIN: '1' };
  assert.equal(save(d, 'tX', null, env, 5, null), false, 'sem limite e sem custo: nada gravado');
  assert.equal(save(d, 'tX', null, env, 5, 0.5), true);
  const f = JSON.parse(fs.readFileSync(path.join(d, 'limits', 'tX.json'), 'utf8')); assert.equal(f.cost, 0.5); assert.equal(f.five_hour, undefined);
  const lim = { five_hour: { pct: 20, resets_at: null }, seven_day: null };
  const ag = aggregate([{ ...lim, at: 100, account: 'a' }, { at: 200, account: 'a', cost: 3 }], 1000);
  assert.equal(ag.accounts.length, 1); assert.equal(ag.accounts[0].five_hour.pct, 20);
  return handle(JSON.stringify({ rate_limits: { five_hour: { used_percentage: 10 } }, cost: { total_cost_usd: 2 } }), { dir: d, env }).then(() => {
    const g = JSON.parse(fs.readFileSync(path.join(d, 'limits', 'tX.json'), 'utf8')); assert.equal(g.cost, 2); assert.equal(g.five_hour.pct, 10);
  });
});

// ---------- canais ----------
test('canais: snapshot só leitura liberado ao celular; mudar o "parado há X dias" só no computador; tudo registrado no index.js', () => {
  const { REMOTE_OK, BLOCKED } = require('../../app/main/remote');
  assert.ok(REMOTE_OK.has('production:snapshot')); assert.ok(!BLOCKED.has('production:snapshot'));
  assert.ok(BLOCKED.has('production:setStuckDays')); assert.ok(!REMOTE_OK.has('production:setStuckDays'));
  const idx = fs.readFileSync(path.join(__dirname, '../../app/main/index.js'), 'utf8');
  assert.match(idx, /handle\('production:snapshot'/); assert.match(idx, /handle\('production:setStuckDays'/);
  const rb = fs.readFileSync(path.join(__dirname, '../../app/renderer/remote-bridge.js'), 'utf8');
  assert.match(rb, /production: \{ snapshot: call\('production:snapshot'\), setStuckDays: null \}/);
});
test('tela: sem innerHTML, sem temporizador, sem biblioteca de gráfico, sem rede', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../app/renderer/production-ui.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|setInterval|setTimeout|fetch\(|XMLHttpRequest|require\(|import /);
  const main = fs.readFileSync(path.join(__dirname, '../../app/main/production.js'), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(main, /require\('(https?|net|dgram|tls)'\)|fetch\(|(?<![.\w])(spawn|exec)\(/);
  assert.match(main, /--end-of-options/); assert.match(main, /core\.hooksPath/);
});
