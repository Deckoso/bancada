// Prova do E6 com o Claude de verdade (v1.0 orq). NÃO roda no `npm test` (usa o Claude logado, 1 chamada).
// Uso: ELECTRON_RUN_AS_NODE=1 npx electron test/e2e/orq-claude.js
// O Claude (`claude -p`, numa pty) chama a ferramenta MCP `dividir` num repositório git TEMPORÁRIO; a Bancada de teste (banco e pastas
// temporários; nunca a instalada) mostra o cartão, o "usuário" edita (tira a 3ª parte) e aprova; o script confere as Tarefas isoladas
// (git worktree de verdade), os terminais (pty de verdade, no nível iniciante: a instrução chega SEM Enter) e junta uma parte.
'use strict';
process.env.GIT_CONFIG_GLOBAL = require('os').devNull; process.env.GIT_CONFIG_NOSYSTEM = '1';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const pty = require('node-pty');
const { open } = require('../../app/main/db');
const { AskBroker } = require('../../app/main/asks');
const { Worktrees } = require('../../app/main/worktrees');
const { Orq } = require('../../app/main/orq');
const { PtyManager } = require('../../app/main/pty-manager');

const CLAUDE = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local', 'bin', 'claude');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orq casa-')));
const repo = path.join(home, 'loja'); fs.mkdirSync(repo);
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: process.env }).trim();
git(repo, 'init', '-q', '-b', 'main'); git(repo, 'config', 'user.email', 't@t.t'); git(repo, 'config', 'user.name', 'T'); git(repo, 'config', 'commit.gpgsign', 'false');
fs.writeFileSync(path.join(repo, 'README.md'), '# Loja\n'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'inicio');
const store = open(path.join(home, 'b.db'));
const p = store.createProject({ name: 'Loja', paths: [repo] });
store.saveTerminal({ id: 'tProva1', project_id: p.id, name: 'Claude', startup: 'bancada:claude' });
const wt = new Worktrees({ store, dir: path.join(home, 'worktrees') });
const ptys = new PtyManager({ send: () => {} });
const outs = new Map(); const ready = new Set();
const origCreate = ptys.create.bind(ptys);
// o shell não desenha a caixa de pedido do Claude: aqui a "tela pronta" é simulada; a prova com o Claude interativo de verdade é test/e2e/orq-claude-interativo.js
const orq = new Orq({ store, worktrees: wt, level: () => 'iniciante', hookState: () => null, ptyAlive: (id) => ptys.terms.has(id),
  screen: (id) => (ready.has(id) ? { tail: '? for shortcuts' } : null),
  paste: (id, t) => ptys.paste(id, t), write: (id, d) => ptys.write(id, d), closeTerm: (id) => { ptys.kill(id); store.removeTerminal(id); }, open: () => {} });
const broker = new AskBroker({ dir: path.join(home, 'ask'), store, orq, onChange: () => {}, paste: () => true }).setup();
broker.start();
const cfg = broker.configFor('tProva1', p.id);

function runClaude(prompt) {
  return new Promise((resolve) => {
    const args = ['-p', prompt, '--model', 'sonnet', '--max-turns', '5', '--no-session-persistence', '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__bancada__dividir'];
    const term = pty.spawn(CLAUDE, args, { name: 'xterm-256color', cols: 120, rows: 40, cwd: repo, env: { ...process.env, CLAUDECODE: '', MCP_TOOL_TIMEOUT: '120000' } });
    let out = ''; term.onData((d) => { out += d; });
    term.onExit(() => resolve(out.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r/g, '').trim()));
    setTimeout(() => { try { term.kill(); } catch {} }, 170000);
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  let ok = true; const check = (c, m) => { console.log(`${c ? 'OK  ' : 'FALHOU'} ${m}`); if (!c) ok = false; };
  const run = runClaude('Use a ferramenta mcp__bancada__dividir para dividir este pedido numa loja virtual em 3 partes independentes: (1) página de produtos em src/produtos.js, (2) carrinho de compras em src/carrinho.js, (3) tela de login em src/login.js. Dê a cada parte uma instrução completa de uma ou duas frases. Depois diga o que a ferramenta respondeu, em uma frase.');
  // o "usuário": espera o cartão, confere, tira a parte 3 e aprova
  let ask = null; const t0 = Date.now();
  while (!ask && Date.now() - t0 < 120000) { ask = broker.list()[0]; await sleep(200); }
  check(!!ask && ask.acao === 'dividir', 'o Claude chamou `dividir` e o cartão apareceu na Bancada');
  console.log('cartão:', JSON.stringify(ask.args.partes.map(x => ({ titulo: x.titulo, arquivos: x.arquivos }))));
  check(ask.args.partes.length >= 2 && ask.args.partes.length <= 5, `cartão com ${ask.args.partes.length} partes`);
  check(store.listTasks(p.id).length === 0, 'nada criado antes do clique');
  const keep = ask.args.partes.slice(0, 2);
  const ans = await broker.answer(ask.id, { acao: 'confirmar', engine: 'claude', partes: keep.map(x => ({ idx: x.idx, titulo: x.titulo, instrucao: x.instrucao })) }, { remote: false });
  console.log('resposta ao Claude:', ans.text);
  const out = await run;
  console.log('--- saída do Claude ---\n' + out.slice(-600));
  const tasks = store.listTasks(p.id);
  check(tasks.length === 2, `2 Tarefas isoladas criadas (parte 3 removida no cartão): ${tasks.map(t => t.branch).join(', ')}`);
  const wtl = git(repo, 'worktree', 'list').split('\n');
  check(wtl.length === 3, `git worktree list tem 3 linhas (principal + 2): ${wtl.length}`);
  const parts = store.db.prepare('SELECT * FROM split_parts ORDER BY idx').all();
  check(parts.length === 2 && parts.every(x => store.getTerminal(x.term_id).cwd === store.getTask(x.task_id).path), 'cada parte tem um terminal salvo na pasta da própria tarefa');
  // o "renderer" abre os terminais: ptys de verdade (shell) nas cópias; só o 1º "abre o Claude"
  for (const x of parts) { const t = store.getTask(x.task_id); ptys.create({ id: x.term_id, projectId: p.id, name: 'parte', cwd: t.path }); outs.set(x.term_id, ''); ptys.terms.get(x.term_id).proc.onData((d) => outs.set(x.term_id, outs.get(x.term_id) + d)); }
  check(parts.every(x => ptys.terms.get(x.term_id).cwd === store.getTask(x.task_id).path), 'ptys reais abertos nas pastas das tarefas');
  await sleep(1500);
  const first = parts[0];
  ready.add(first.term_id);
  await sleep(4500);                                  // 2 s de caixa estável + o tique de 1 s
  const seen = outs.get(first.term_id).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r/g, '');
  check(/parte 1 de 2/.test(seen) && /Trabalhe SÓ na sua parte/.test(seen), 'a instrução da parte 1 chegou colada no pty real');
  check(!/command not found|zsh: no such/.test(seen), 'sem Enter (nada foi executado no shell)');
  check(orq.list()[0].partes[0].estado === 'esperando' && !outs.get(parts[1].term_id).includes('parte 2 de 2'), 'parte 1 "esperando você" (aperte Enter); a 2 ainda não recebeu nada (Claude dela não abriu)');
  // a "IA" da parte 1 trabalha e a pessoa junta
  const t1 = store.getTask(first.task_id);
  const file = keep[0].arquivos[0] || 'src/parte1.js';
  fs.mkdirSync(path.dirname(path.join(t1.path, file)), { recursive: true }); fs.writeFileSync(path.join(t1.path, file), '// parte 1\n');
  const res = await wt.conclude(t1.id, { commitMessage: 'Parte 1', beforeRemove: (t) => { for (const x of store.terminalsByCwd(t.path)) { ptys.kill(x.id); store.removeTerminal(x.id); } } });
  orq.afterConclude(t1.id, res);
  check(res.merged === true, `Juntar a parte 1: merge em ${res.base} (${res.hash})`);
  check(fs.existsSync(path.join(repo, file)), `o arquivo ${file} está na branch principal`);
  const lst = orq.list()[0].partes; check(lst[0].estado === 'juntada' && lst[1].estado !== 'juntada', `painel: [${lst.map(x => x.estado).join(', ')}]`);
  check(git(repo, 'status', '--porcelain') === '', 'pasta principal limpa; nada de push (não há remoto)');
  for (const x of parts) { try { ptys.kill(x.term_id); } catch {} }
  broker.stop(); orq.stop(); store.close();
  console.log(ok ? '\nPROVA OK' : '\nPROVA COM FALHA'); process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('ERRO', e); process.exit(2); });
