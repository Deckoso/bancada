// Prova do v1.0.1 (tabela quebrada): o tamanho da pty tem de acompanhar o do xterm mesmo quando o painel muda DURANTE a abertura do terminal.
// NÃO roda no `npm test`. Abre a Bancada OCULTA (BANCADA_HIDDEN=1) com dados numa pasta temporária, pelo gancho BANCADA_SMOKE.
// Uso: node test/e2e/term-size-race.js   (precisa do Electron do projeto; sai com 0 se pty == xterm em todos os casos)
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path'); const { spawnSync } = require('child_process');
const root = path.join(__dirname, '..', '..');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-tsz-'));
const out = path.join(base, 'out'); const data = path.join(base, 'data'); fs.mkdirSync(out); fs.mkdirSync(data);
const wait = 'await new Promise(r => setTimeout(r, MS));';
// passo 1: abre um terminal num quadro de 900 px com a criação da pty ATRASADA (400 ms) e encolhe o quadro para 520 px no meio da espera
const s1 = `(async () => {
  window.__smokeLog = []; window.__out = {};
  window.bancada.pty.onData(({ id, data }) => { window.__out[id] = (window.__out[id] || '') + data; });
  window.__ids = [];
  // 12 terminais; em cada um o quadro encolhe (900 → 520 px) num instante diferente (0..55 ms) depois de pedir a abertura:
  // algum cai entre "a Bancada pediu a pty" e "a pty existe" (a janela do bug); o resto cai antes ou depois
  await Promise.all([...Array(12).keys()].map(async (i) => {
    const id = 'tsz' + i; window.__ids.push(id);
    const box = document.createElement('div'); box.id = 'b' + id;
    box.style.cssText = 'position:fixed;left:0;top:' + (i * 30) + 'px;width:900px;height:200px;z-index:99999;background:#000';
    document.body.appendChild(box);
    const p = window.Terminals.open({ id, projectId: 'x', name: 't', cwd: ${JSON.stringify(os.tmpdir())}, startup: null, container: box });
    await new Promise(r => setTimeout(r, i * 5)); box.style.width = '520px';
    await p;
  }));
})()`;
const s2 = `(async () => { await new Promise(r => setTimeout(r, 800));
  for (const id of window.__ids) window.bancada.pty.write(id, 'stty size\\r');
  await new Promise(r => setTimeout(r, 1200));
  for (const id of window.__ids) { const m = /(\\d+) (\\d+)\\r?\\n/.exec((window.__out[id] || '').replace(/\\x1b\\[[0-9;?]*[ -\\/]*[@-~]/g, '').split('stty size').pop());
    window.__smokeLog.push({ caso: id + ' (encolhe aos ' + (+id.slice(3) * 5) + ' ms)', xterm: window.Terminals.size(id), pty: m ? { rows: +m[1], cols: +m[2] } : null }); } })()`;
const s3 = `(async () => { for (const id of window.__ids) document.getElementById('b' + id).style.width = '430px'; await new Promise(r => setTimeout(r, 800));
  for (const id of window.__ids) { window.__out[id] = ''; window.bancada.pty.write(id, 'stty size\\r'); }
  await new Promise(r => setTimeout(r, 1200));
  for (const id of window.__ids) { const m = /(\\d+) (\\d+)\\r?\\n/.exec((window.__out[id] || '').replace(/\\x1b\\[[0-9;?]*[ -\\/]*[@-~]/g, ''));
    window.__smokeLog.push({ caso: id + ' (painel estreita depois de aberto)', xterm: window.Terminals.size(id), pty: m ? { rows: +m[1], cols: +m[2] } : null }); } })()`;
const stepsFile = path.join(base, 'steps.txt'); fs.writeFileSync(stepsFile, [s1, s2, s3].join('|||'));
const r = spawnSync(path.join(root, 'node_modules', '.bin', 'electron'), [root], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '', BANCADA_HIDDEN: '1', BANCADA_DATA_DIR: data, BANCADA_SMOKE: out, BANCADA_SMOKE_STEPS_FILE: stepsFile }, encoding: 'utf8', timeout: 90000 });
let log = []; try { log = JSON.parse(fs.readFileSync(path.join(out, 'smoke-log.json'), 'utf8')).log; } catch (e) { console.error('sem log', e.message, r.stderr && r.stderr.slice(-500)); }
let ok = log.length === 24;
for (const l of log) { const same = !!(l.pty && l.xterm && l.pty.cols === l.xterm.cols && l.pty.rows === l.xterm.rows); ok = ok && same; console.log(`${same ? 'OK    ' : 'FALHOU'} ${l.caso}: xterm ${l.xterm && l.xterm.cols}x${l.xterm && l.xterm.rows} · pty ${l.pty && l.pty.cols}x${l.pty && l.pty.rows}`); }
try { const e = fs.readFileSync(path.join(out, 'smoke-errors.txt'), 'utf8'); if (e) console.log('erros da página:', e.slice(0, 600)); } catch {}
fs.rmSync(base, { recursive: true, force: true });
console.log(ok ? '\nPROVA OK' : '\nPROVA COM FALHA'); process.exit(ok ? 0 : 1);
