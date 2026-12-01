'use strict';
// pentest 2026-12-01: prévia de arquivo e "diff" de arquivo novo (também pelo celular) não podem travar o processo principal
// num FIFO da pasta do projeto nem ler um arquivo enorme inteiro para a memória.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
process.env.GIT_CONFIG_GLOBAL = os.devNull; process.env.GIT_CONFIG_NOSYSTEM = '1';
const files = require('../../app/main/files');
const gitview = require('../../app/main/gitview');
const WIN = process.platform === 'win32';

test('files.read e gitview.diff: FIFO é recusado sem travar; arquivo novo grande lê só o começo', { skip: WIN, timeout: 20000 }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-fifo-')));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
    execFileSync('mkfifo', [path.join(root, 'cano.txt')]);
    assert.throws(() => files.read(root, 'cano.txt'), e => e.code === 'INVALID');           // antes: open() bloqueava para sempre
    // arquivo novo de 5 MB: o diff traz no máximo 1 MB
    fs.writeFileSync(path.join(root, 'grande.txt'), 'a'.repeat(5 * 1024 * 1024));
    const d = await gitview.diff(root, 'grande.txt');
    assert.equal(d.truncated, true); assert.ok(d.text.length < 1.1 * 1024 * 1024, String(d.text.length));
    const r = files.read(root, 'grande.txt'); assert.equal(r.truncated, true);
    // controle: arquivo comum pequeno continua aparecendo
    fs.writeFileSync(path.join(root, 'ok.txt'), 'oi\n');
    assert.equal(files.read(root, 'ok.txt').text, 'oi\n');
    assert.match((await gitview.diff(root, 'ok.txt')).text, /\+oi/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
