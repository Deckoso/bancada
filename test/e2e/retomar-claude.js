// Prova do E7 com o Claude de verdade (v1.0 retomar). NÃO roda no `npm test` (usa o Claude logado, custo baixo, 2 chamadas).
// Uso: ELECTRON_RUN_AS_NODE=1 npx electron test/e2e/retomar-claude.js
// O Claude roda numa pty (node-pty, como no app), com o servidor MCP da Bancada de verdade (--mcp-config do AskBroker). A Bancada de
// teste (banco e pasta temporários; nunca a instalada) recebe o cartão, o "usuário" aprova e o script confere DECISOES.md e o banco.
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const pty = require('node-pty');
const { open } = require('../../app/main/db');
const { AskBroker } = require('../../app/main/asks');
const { Retomar } = require('../../app/main/retomar');

const CLAUDE = process.env.CLAUDE_BIN || path.join(os.homedir(), '.local', 'bin', 'claude');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'retomar casa-'));
const proj = path.join(home, 'loja'); fs.mkdirSync(proj);
const store = open(path.join(home, 'b.db'));
const p = store.createProject({ name: 'Loja', paths: [proj] });
store.saveTerminal({ id: 'tProva1', project_id: p.id, name: 'Claude', startup: 'bancada:claude' });
const retomar = new Retomar({ store, notify: () => {}, send: () => {} });
const broker = new AskBroker({ dir: path.join(home, 'ask'), store, retomar, onChange: () => {}, paste: () => true }).setup();
broker.start();
const cfg = broker.configFor('tProva1', p.id);

function runClaude(prompt) {
  return new Promise((resolve) => {
    const args = ['-p', prompt, '--model', 'sonnet', '--max-turns', '5', '--no-session-persistence', '--mcp-config', cfg, '--strict-mcp-config',
      '--allowedTools', 'mcp__bancada__decisao', 'mcp__bancada__lembrete'];
    const term = pty.spawn(CLAUDE, args, { name: 'xterm-256color', cols: 120, rows: 40, cwd: proj, env: { ...process.env, CLAUDECODE: '', MCP_TOOL_TIMEOUT: '120000' } });
    let out = ''; term.onData((d) => { out += d; });
    term.onExit(() => resolve(out.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\r/g, '').trim()));
    setTimeout(() => { try { term.kill(); } catch {} }, 170000);
  });
}
// o "usuário": espera o cartão aparecer, mostra o que o cartão diz e responde
async function approveWhenAsked(label, payload) {
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const a = broker.list()[0];
    if (a) { console.log(`[${label}] cartão visto na Bancada:`, JSON.stringify({ acao: a.acao, args: a.args })); await broker.answer(a.id, payload, { remote: false }); return a; }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`${label}: o Claude não chamou a ferramenta (nenhum cartão em 120 s)`);
}

(async () => {
  let ok = true; const check = (c, m) => { console.log(`${c ? 'OK  ' : 'FALHOU'} ${m}`); if (!c) ok = false; };
  // 1) decisao
  const d = runClaude('Use a ferramenta mcp__bancada__decisao para propor guardar esta decisão do projeto: "Usar SQLite em vez de Postgres", porque "não precisa manter servidor". Depois diga o que a ferramenta respondeu.');
  const cardD = await approveWhenAsked('decisao', { acao: 'confirmar' });
  const outD = await d;
  check(cardD.acao === 'decisao', 'cartão de decisão apareceu (estado proposto até o clique)');
  const md = fs.existsSync(path.join(proj, 'DECISOES.md')) ? fs.readFileSync(path.join(proj, 'DECISOES.md'), 'utf8') : '';
  check(/Usar SQLite/.test(md) && /Porquê/.test(md), 'DECISOES.md criado só depois da aprovação: ' + JSON.stringify(md.slice(0, 160)));
  const row = store.db.prepare('SELECT estado, source FROM decisions').get();
  check(row && row.estado === 'aprovado' && row.source === 'ia', `banco: decisão ${row && row.estado} (origem ${row && row.source})`);
  console.log('--- saída do Claude (decisao) ---\n' + outD.slice(-500));
  // 2) lembrete
  const l = runClaude('Use a ferramenta mcp__bancada__lembrete para me lembrar amanhã às 10h de testar o login. Depois diga o que a ferramenta respondeu.');
  const cardL = await approveWhenAsked('lembrete', { acao: 'confirmar' });
  const outL = await l;
  check(cardL.acao === 'lembrete' && /10:00/.test(cardL.args.entendido), 'cartão de lembrete mostrou a data entendida: ' + cardL.args.entendido);
  const r = store.db.prepare("SELECT estado, due_at, text, source FROM reminders WHERE estado='ativo'").get();
  check(r && new Date(r.due_at).getHours() === 10 && r.source === 'ia', `banco: lembrete ativo para ${r && new Date(r.due_at).toLocaleString('pt-BR')} — "${r && r.text}"`);
  console.log('--- saída do Claude (lembrete) ---\n' + outL.slice(-500));
  broker.stop(); retomar.stop(); store.close();
  console.log(ok ? '\nPROVA OK' : '\nPROVA COM FALHA'); process.exit(ok ? 0 : 1);
})().catch((e) => { console.error('ERRO', e); process.exit(2); });
