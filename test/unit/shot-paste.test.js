'use strict';
// v1.0 win (H1.1): o texto colado no terminal depois do recorte. No Windows, barras normais (o Claude Code apaga
// contrabarras de caminho colado: ver comentário de app/main/shot-paste.js) e aspas que o PowerShell e o Claude entendem.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const P = require('../../app/main/shot-paste');
const { sourceFor } = require('../../app/main/snip-core');

const WIN = 'C:\\Users\\Ana\\AppData\\Roaming\\Bancada\\anexos\\2026-12-01\\a1b2.png';

test('Windows: barras normais e aspas simples; espaço final para continuar digitando', () => {
  assert.equal(P.text(WIN, true), "'C:/Users/Ana/AppData/Roaming/Bancada/anexos/2026-12-01/a1b2.png' ");
});

test('Windows: caminho com espaço e acento fica inteiro dentro das aspas', () => {
  const f = 'C:\\Users\\João da Silva\\AppData\\Roaming\\Bancada\\anexos\\x.png';
  assert.equal(P.quote(f, true), "'C:/Users/João da Silva/AppData/Roaming/Bancada/anexos/x.png'");
});

test('Windows: apóstrofo no nome vai entre aspas duplas (o Claude não desfaz aspa dobrada)', () => {
  assert.equal(P.quote("C:\\Users\\O'Brien\\a.png", true), '"C:/Users/O\'Brien/a.png"');
  assert.equal(P.quote('C:\\Users\\D’Ávila\\a.png', true), '"C:/Users/D’Ávila/a.png"');
});

test('Windows: apóstrofo E $ no mesmo caminho: aspas simples dobradas (nada expande no PowerShell)', () => {
  assert.equal(P.quote("C:\\Users\\O'B$x\\a.png", true), "'C:/Users/O''B$x/a.png'");
  assert.equal(P.quote("C:\\Users\\O'B`x\\a.png", true), "'C:/Users/O''B`x/a.png'");
});

test('Windows: $ e crase sozinhos ficam em aspas simples (literais)', () => {
  assert.equal(P.quote('C:\\x\\$(calc).png', true), "'C:/x/$(calc).png'");
});

test('Mac não muda: aspas simples do zsh, nada de troca de barras', () => {
  assert.equal(P.quote("/Users/ana/a b/c'd.png", false), "'/Users/ana/a b/c'\\''d.png'");
  assert.equal(P.text('/Users/ana/x.png', false), "'/Users/ana/x.png' ");
});

test('o Claude (espelho da 2.1.333) enxerga o caminho certo com barras normais e estraga o de contrabarras', () => {
  for (const f of [WIN, 'C:\\Users\\João da Silva\\AppData\\Roaming\\Bancada\\anexos\\x.png', "C:\\Users\\O'Brien\\a b.png"]) {
    const ok = P.claudeUnwrap(P.text(f, true));
    assert.equal(ok, f.replace(/\\/g, '/'), 'com barras normais o caminho chega inteiro');
    assert.ok(path.win32.isAbsolute(ok) && /\.png$/.test(ok));
    // controle: o texto ANTIGO (contrabarras, aspas simples) chegava sem nenhuma barra → "arquivo inexistente"
    const old = P.claudeUnwrap("'" + f.replace(/'/g, "''") + "' ");
    assert.ok(!old.includes('\\') && !old.includes('/') && !/^[A-Za-z]:[\\/]/.test(old), 'antes: ' + old);
  }
});

test('em WSL o Claude mantém contrabarras de C:\\… (não é o caso do Bancada no Windows nativo)', () => {
  assert.equal(P.claudeUnwrap('"C:\\a\\b.png"', { wsl: true }), 'C:\\a\\b.png');
});

test('sourceFor: ids da captura que não batem com NENHUM monitor → vale a ordem (não desiste)', () => {
  const displays = [{ id: 1001 }, { id: 1002 }];
  const sources = [{ display_id: '0' }, { display_id: '1' }];
  assert.equal(sourceFor(sources, displays[1], 1, displays), sources[1]);
  assert.equal(sourceFor(sources, displays[1], 1), null, 'sem a lista de monitores: comportamento antigo');
});

test('sourceFor: id que bate continua mandando; id só de UM monitor não cai na ordem', () => {
  const displays = [{ id: 1 }, { id: 2 }];
  const sources = [{ display_id: '2' }, { display_id: '9' }];
  assert.equal(sourceFor(sources, displays[1], 1, displays), sources[0]);
  assert.equal(sourceFor(sources, displays[0], 0, displays), null);
});
