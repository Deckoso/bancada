'use strict';
// pentest 2026-12-01 (F-005 de 30/11 + variantes, LC-WIN-01): no Windows um nome solto ("git") é procurado PRIMEIRO na pasta
// atual do processo filho. Todo git que a Bancada roda sozinha precisa da pasta atual = pasta do executável (BIN_CWD), não a
// herdada do app nem a do projeto. Teste de fonte (o comportamento só existe no Windows: test/windows-ci/f005-git.test.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const MAIN = path.join(__dirname, '..', '..', 'app', 'main');

test('todo execFile/execFileSync("git") do processo principal passa cwd fixo (BIN_CWD ou pasta criada pela Bancada)', () => {
  const sem = [];
  let total = 0;
  for (const f of fs.readdirSync(MAIN).filter(x => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(MAIN, f), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    const re = /execFile(?:Sync)?\(\s*'git'\s*,\s*\[[\s\S]*?\]\s*,\s*\{([^}]*)\}/g;
    let m;
    while ((m = re.exec(src))) {
      total++;
      const opts = m[1];
      // project-scaffold: git init numa pasta que a própria Bancada acabou de criar (vazia, sem nada baixado)
      if (!/cwd:\s*BIN_CWD/.test(opts) && !(f === 'project-scaffold.js' && /cwd:\s*dir/.test(opts))) sem.push(`${f}: { ${opts.trim().slice(0, 80)} }`);
    }
  }
  assert.ok(total >= 7, `achou só ${total} chamadas (o teste precisa enxergar as chamadas para valer)`);   // controle positivo
  assert.deepEqual(sem, []);
});

test('BIN_CWD é a pasta do executável', () => {
  const { BIN_CWD } = require('../../app/main/git-safe');
  assert.equal(BIN_CWD, path.dirname(process.execPath));
});
