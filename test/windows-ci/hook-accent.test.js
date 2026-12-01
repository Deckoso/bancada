'use strict';
// v1.0 win (H1.3), SÓ no Windows (CI: windows-latest). hook.cmd com usuário de nome acentuado: o .cmd é só ASCII (o cmd.exe
// lê na página de código do console) e o executável da Bancada chega por %BANCADA_EXE%. O hook roda de verdade (cmd.exe →
// hook.cmd → Electron em modo Node → hook.js) a partir de uma pasta "Zé da Silva João" e grava o evento no log do terminal.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const WIN = process.platform === 'win32';
const opts = { skip: !WIN, timeout: 120000 };

test('hook.cmd em pasta com acento e espaço grava o evento (e o .cmd continua só ASCII)', opts, (t) => {
  const { hookCmd } = require('../../app/main/hooks');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-hook-'));
  const dir = path.join(base, 'Zé da Silva João', 'AppData', 'Roaming', 'Bancada', 'hooks');
  fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
  try {
    // o executável "instalado" fica numa pasta com acento (por isso o .cmd usa %BANCADA_EXE%); quem roda de verdade é o execPath do CI
    const cmd = hookCmd(path.join(base, 'Zé', 'Bancada.exe'), { ...process.env });
    assert.ok(/^[\x00-\x7f]*$/.test(cmd), '.cmd sem nenhum caractere fora do ASCII');
    assert.match(cmd, /set "BANCADA_RUN=%BANCADA_EXE%"/, 'executável com acento: o .cmd usa a variável do ambiente');
    fs.writeFileSync(path.join(dir, 'hook.cmd'), cmd);
    fs.copyFileSync(path.join(__dirname, '..', '..', 'app', 'main', 'hook.js'), path.join(dir, 'hook.js'));
    const r = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'), ['/d', '/s', '/c', `""${path.join(dir, 'hook.cmd')}" Stop"`], {
      input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'abc' }), encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: true,
      env: (() => { const e = { ...process.env, BANCADA_TERM_ID: 'term1', BANCADA_EXE: process.execPath }; delete e.ELECTRON_RUN_AS_NODE; return e; })(),
    });
    t.diagnostic(`status ${r.status} stdout ${JSON.stringify(r.stdout)} stderr ${JSON.stringify(r.stderr)}`);
    const log = path.join(dir, 'events', 'term1.log');
    assert.ok(fs.existsSync(log), 'o evento foi gravado em ' + log);
    assert.match(fs.readFileSync(log, 'utf8'), /^Stop \d+ \{"hook_event_name":"Stop"/);
  } finally { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }
});

test('Controle Inteligente de Aplicativos: a leitura do registro responde sem lançar (qualquer estado vale)', opts, async (t) => {
  const { smartAppControl } = require('../../app/main/win-health');
  const s = await smartAppControl();
  t.diagnostic('estado: ' + s);
  assert.ok(['on', 'eval', 'off', 'n/a', 'unknown'].includes(s));
});
