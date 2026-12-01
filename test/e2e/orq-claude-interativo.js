// Prova do E6, entrega da instrução: Claude INTERATIVO de verdade numa pty, numa Tarefa isolada nova (git worktree).
// NÃO roda no `npm test`. Uso: ELECTRON_RUN_AS_NODE=1 npx electron test/e2e/orq-claude-interativo.js
// O Claude pergunta se confia na pasta nova; o script responde "Yes" (isso grava a confiança da PASTA TEMPORÁRIA no estado do próprio Claude,
// o mesmo que a pessoa faz ao clicar). Depois confere que a Bancada espera a caixa de pedido aparecer e COLA a instrução sem Enter.
'use strict';
process.env.GIT_CONFIG_GLOBAL = require('os').devNull; process.env.GIT_CONFIG_NOSYSTEM = '1';
const fs = require('fs'); const os = require('os'); const path = require('path'); const { execFileSync } = require('child_process');
const pty = require('node-pty');
const { Orq, claudeScreenReady } = require('../../app/main/orq');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'orq int-')));
const repo = path.join(home, 'r'); fs.mkdirSync(repo);
const g = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' });
g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t.t'); g('config', 'user.name', 'T'); fs.writeFileSync(path.join(repo, 'a'), '1'); g('add', '-A'); g('commit', '-q', '-m', 'i');
const env = { ...process.env, BANCADA_TERM_ID: 'tInt' }; for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete env[k];
const claude = path.join(os.homedir(), '.local/bin/claude');
const p = pty.spawn(claude, ['--session-id', require('crypto').randomUUID()], { name: 'xterm-256color', cols: 120, rows: 40, cwd: repo, env });
let out = ''; p.onData((d) => { out += d; });
const t0 = Date.now(); let pastedAt = 0; let wrote = 0;
const orq = new Orq({ store: { db: {} }, ptyAlive: () => true, screen: () => ({ tail: out }), send: () => {},
  paste: (id, t) => { pastedAt = Date.now(); p.write('\x1b[200~' + t + '\x1b[201~'); return true; }, write: () => { wrote++; return true; } });
orq.wait('tInt', { text: 'Você é a parte 1 de 2.\nTrabalhe SÓ na sua parte.', enter: false, partId: null, claude: true });
setTimeout(() => p.write('\x1b[B'), 6000); setTimeout(() => p.write('\r'), 7000);   // diálogo de confiança: "Yes, I trust this folder"
setTimeout(() => {
  const txt = out.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, '').replace(/\r/g, '');
  const ok = [];
  const check = (c, m) => { console.log(`${c ? 'OK  ' : 'FALHOU'} ${m}`); ok.push(c); };
  check(claudeScreenReady(out), 'a tela mostra a caixa de pedido do Claude (depois do diálogo de confiança)');
  check(pastedAt > 0 && pastedAt - t0 > 7000, `a Bancada esperou o diálogo: colou aos ${Math.round((pastedAt - t0) / 1000)} s (confiança aceita aos 7 s)`);
  check(/Você é a parte 1 de 2/.test(txt.replace(/\s+/g, ' ')) || /Vocêéaparte1de2/.test(txt.replace(/\s+/g, '')), 'a instrução está escrita na caixa de pedido do Claude');
  check(wrote === 0 && !/⏺/.test(txt), 'sem Enter: o Claude não começou a responder');
  p.kill(); orq.stop(); fs.rmSync(home, { recursive: true, force: true });
  console.log(ok.every(Boolean) ? '\nPROVA OK' : '\nPROVA COM FALHA'); process.exit(ok.every(Boolean) ? 0 : 1);
}, 22000);
