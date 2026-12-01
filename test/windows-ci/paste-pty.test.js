'use strict';
// v1.0 win (H1.1), SÓ no Windows (CI: windows-latest). Prova em pty de verdade (ConPTY) o que um programa do terminal
// recebe quando a Bancada cola o caminho do recorte: caminho com ESPAÇO e ACENTO (como %APPDATA% de "João da Silva") e com
// apóstrofo, usando exatamente a função de colagem da Bancada (PtyManager.paste + shot-paste.text).
// O espelho do Claude Code (claudeUnwrap) diz o que o Claude faria com esse texto; o PowerShell confirma que o caminho
// colado é literal e aponta para o arquivo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WIN = process.platform === 'win32';
const opts = { skip: !WIN, timeout: 90000 };

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const ESC_PASTE = /\x1b\[20[01]~/g;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, what) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('tempo esgotado: ' + what); await sleep(100); } };

function setup(name) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-ci-'));
  const dir = path.join(base, name, 'AppData', 'Roaming', 'Bancada', 'anexos');
  fs.mkdirSync(dir, { recursive: true });
  const attachments = require('../../app/main/attachments');
  const file = attachments.save(dir, PNG_1X1);
  return { base, file };
}
function manager(proc) {
  const { PtyManager } = require('../../app/main/pty-manager');
  const m = new PtyManager({ send() {} });
  m.terms.set('t1', { proc, projectId: 1, name: 't', cwd: os.tmpdir(), pending: '', timer: null, paused: false, tail: '', cols: 120, rows: 30, urls: [] });
  return m;
}

const NAMES = ['Zé da Silva João', "O'Brien Silva"];

for (const name of NAMES) {
  test(`o programa recebe o caminho inteiro (${name})`, opts, async (t) => {
    const pty = require('node-pty');
    const shotPaste = require('../../app/main/shot-paste');
    const { base, file } = setup(name);
    const out = path.join(base, 'recebido.bin');
    const script = path.join(base, 'receptor.js');
    // faz o papel do Claude: lê a entrada crua do terminal e grava tudo o que chegou
    fs.writeFileSync(script, `const fs=require('fs');const out=process.argv[2];const chunks=[];let t=null;
      const done=()=>{fs.writeFileSync(out,Buffer.concat(chunks));process.exit(0)};
      if(process.stdin.setRawMode)process.stdin.setRawMode(true);
      process.stdin.on('data',d=>{chunks.push(Buffer.from(d));clearTimeout(t);t=setTimeout(done,1500)});
      fs.writeFileSync(out+'.ready','1');setTimeout(done,40000);`);
    const proc = pty.spawn(process.execPath, [script, out], { name: 'xterm-256color', cols: 120, rows: 30, cwd: base, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    proc.onData(() => {});
    try {
      await until(() => fs.existsSync(out + '.ready'), 20000, 'receptor pronto');
      const m = manager(proc);
      const text = shotPaste.text(file, true);
      assert.ok(m.paste('t1', text), 'colou');
      const raw = await until(() => fs.existsSync(out) && fs.readFileSync(out), 20000, 'entrada gravada');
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
    } finally { try { proc.kill(); } catch {} fs.rmSync(base, { recursive: true, force: true }); }
  });

  test(`no PowerShell o caminho colado é literal e aponta para o arquivo (${name})`, opts, async (t) => {
    const pty = require('node-pty');
    const plat = require('../../app/main/platform');
    const shotPaste = require('../../app/main/shot-paste');
    const { base, file } = setup(name);
    const proc = pty.spawn(plat.powershellExe(), ['-NoLogo', '-NoProfile'], { name: 'xterm-256color', cols: 160, rows: 30, cwd: base, env: { ...process.env } });
    let seen = '';
    proc.onData((d) => { seen += d; });
    try {
      await until(() => /PS [^\r\n]*>/.test(seen), 30000, 'prompt do PowerShell');
      const m = manager(proc);
      proc.write('$p = ');
      m.paste('t1', shotPaste.text(file, true));
      proc.write('; "EXISTS=" + [IO.File]::Exists($p) + " LEN=" + (Get-Item -LiteralPath $p).Length\r');
      await until(() => /EXISTS=True LEN=\d+/.test(seen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')), 30000, 'resposta do PowerShell');
      assert.match(seen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''), new RegExp(`LEN=${PNG_1X1.length}`));
    } finally { try { proc.kill(); } catch {} fs.rmSync(base, { recursive: true, force: true }); }
  });
}
