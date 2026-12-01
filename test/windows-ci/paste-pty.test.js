'use strict';
// v1.0 win (H1.1), SÓ no Windows (CI: windows-latest). Prova em pty de verdade (ConPTY) o que um programa do terminal
// recebe quando a Bancada cola o caminho do recorte: caminho com ESPAÇO e ACENTO (como %APPDATA% de "João da Silva") e com
// apóstrofo, usando exatamente a função de colagem da Bancada (PtyManager.paste + shot-paste.text).
// O espelho do Claude Code (claudeUnwrap) diz o que o Claude faria com esse texto; o PowerShell confirma que o caminho
// colado é literal e aponta para o arquivo.
// Cuidados que o CI ensinou (run 46679700205):
//  · o receptor é o node.exe de verdade (programa de console). O electron.exe é subsistema GUI: sem console, o stdin dele
//    não é um terminal e nada chega;
//  · matar um pty cujo processo JÁ saiu faz o node-pty abrir o "conpty_console_list_agent", que falha com AttachConsole e
//    deixa o processo do teste vivo: só se mata o que ainda está de pé, e o arquivo sai por conta própria ao terminar;
//  · todo erro de espera mostra o que o terminal escreveu, para o log do CI dizer o que houve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const WIN = process.platform === 'win32';
const opts = { skip: !WIN, timeout: 60000 };

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ESC_PASTE = /\x1b\[20[01]~/g;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

test.after(() => { setTimeout(() => process.exit(process.exitCode || 0), 1500); });   // ptys soltos não podem segurar o processo

function nodeExe() {
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  return execFileSync(sys, ['node'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/).find(Boolean);
}

// terminal de teste: guarda tudo que o pty escreveu e só mata se ainda está vivo
function rig(file, args, { cwd, env }) {
  const pty = require('node-pty');
  const proc = pty.spawn(file, args, { name: 'xterm-256color', cols: 160, rows: 30, cwd, env });
  const r = { proc, seen: '', exited: null };
  proc.onData((d) => { r.seen += d; if (r.seen.length > 200000) r.seen = r.seen.slice(-100000); });
  proc.onExit((e) => { r.exited = e; });
  r.clean = () => r.seen.replace(ANSI, '');
  r.until = async (fn, ms, what) => {
    const t0 = Date.now();
    for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error(`tempo esgotado: ${what}\n--- o terminal escreveu (fim) ---\n${JSON.stringify(r.clean().slice(-600))}\n--- saída: ${JSON.stringify(r.exited)}`); await sleep(100); }
  };
  // espera um instante: um receptor que acabou de terminar ainda não avisou a saída, e matar um pty morto dispara o agente que falha
  r.close = async () => { await sleep(600); if (r.exited === null) { try { proc.kill(); } catch {} } };
  return r;
}

function setup(name) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-ci-'));
  const dir = path.join(base, name, 'AppData', 'Roaming', 'Bancada', 'anexos');
  fs.mkdirSync(dir, { recursive: true });
  const attachments = require('../../app/main/attachments');
  const file = attachments.save(dir, PNG_1X1);
  return { base, file };
}
const cleanup = (base) => { try { fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} };
function manager(proc) {
  const { PtyManager } = require('../../app/main/pty-manager');
  const m = new PtyManager({ send() {} });
  m.terms.set('t1', { proc, projectId: 1, name: 't', cwd: os.tmpdir(), pending: '', timer: null, paused: false, tail: '', cols: 120, rows: 30, urls: [] });
  return m;
}

const NAMES = ['Zé da Silva João', "O'Brien Silva"];

for (const name of NAMES) {
  test(`o programa recebe o caminho inteiro (${name})`, opts, async (t) => {
    const shotPaste = require('../../app/main/shot-paste');
    const { base, file } = setup(name);
    const out = path.join(base, 'recebido.bin');
    const script = path.join(base, 'receptor.js');
    // faz o papel do Claude: lê a entrada crua do terminal e grava tudo o que chegou
    fs.writeFileSync(script, `const fs=require('fs');const out=process.argv[2];const chunks=[];let t=null;
      const done=()=>{fs.writeFileSync(out,Buffer.concat(chunks));process.exit(0)};
      if(process.stdin.setRawMode)process.stdin.setRawMode(true);
      process.stdin.on('data',d=>{chunks.push(Buffer.from(d));clearTimeout(t);t=setTimeout(done,1500)});
      fs.writeFileSync(out+'.ready',String(process.stdin.isTTY));setTimeout(done,40000);`);
    const r = rig(nodeExe(), [script, out], { cwd: base, env: { ...process.env } });
    try {
      await r.until(() => fs.existsSync(out + '.ready'), 20000, 'receptor pronto');
      t.diagnostic('stdin do receptor é terminal: ' + fs.readFileSync(out + '.ready', 'utf8'));
      const m = manager(r.proc);
      const text = shotPaste.text(file, true);
      assert.ok(m.paste('t1', text), 'colou');
      const raw = await r.until(() => fs.existsSync(out) && fs.readFileSync(out), 20000, 'entrada gravada');
      const got = raw.toString('utf8');
      t.diagnostic('bytes recebidos (hex, 200 primeiros): ' + raw.subarray(0, 200).toString('hex'));
      t.diagnostic('texto recebido: ' + JSON.stringify(got));
      const plain = got.replace(ESC_PASTE, '');
      assert.equal(plain.trim(), text.trim(), 'o programa recebe exatamente o texto colado (com ou sem os marcadores de colagem)');
      // o que o Claude faria: caminho absoluto do Windows que EXISTE
      const seen = shotPaste.claudeUnwrap(plain);
      assert.ok(path.win32.isAbsolute(seen), 'caminho absoluto: ' + seen);
      assert.ok(fs.existsSync(seen), 'o arquivo existe pelo caminho que o Claude enxerga: ' + seen);
      assert.equal(path.resolve(seen).toLowerCase(), path.resolve(file).toLowerCase());
    } finally { await r.close(); cleanup(base); }
  });

  test(`no PowerShell o caminho colado é literal e aponta para o arquivo (${name})`, opts, async (t) => {
    const plat = require('../../app/main/platform');
    const shotPaste = require('../../app/main/shot-paste');
    const { base, file } = setup(name);
    const r = rig(plat.powershellExe(), ['-NoLogo', '-NoProfile'], { cwd: base, env: { ...process.env } });
    try {
      await r.until(() => /PS [^\r\n]*>/.test(r.clean()), 30000, 'prompt do PowerShell');
      const m = manager(r.proc);
      r.proc.write('$p = ');
      m.paste('t1', shotPaste.text(file, true));
      r.proc.write('; "EXISTS=" + [IO.File]::Exists($p) + " LEN=" + (Get-Item -LiteralPath $p).Length\r');
      await r.until(() => /EXISTS=True LEN=\d+/.test(r.clean()), 30000, 'resposta do PowerShell');
      assert.match(r.clean(), new RegExp(`LEN=${PNG_1X1.length}`));
    } finally { await r.close(); cleanup(base); }
  });
}
