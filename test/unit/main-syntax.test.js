'use strict';
// Todo arquivo do processo principal precisa compilar: nenhum teste carrega o index.js (ele depende do Electron), e um
// comentário "//" no meio de uma linha já engoliu código ali sem que nada falhasse (v0.9).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path'); const vm = require('vm');
const dir = path.join(__dirname, '../../app/main');

test('arquivos do processo principal compilam (inclui o index.js, que os outros testes não carregam)', () => {
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.js'));
  assert.ok(files.includes('index.js') && files.length >= 20);
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8').replace(/^#!.*/, '');
    assert.doesNotThrow(() => new vm.Script(`(function (exports, require, module, __filename, __dirname) {${src}\n})`, { filename: f }), f);
  }
});
