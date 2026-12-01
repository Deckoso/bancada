'use strict';
// v1.0 diff: números de linha do diff, comentários e o pedido único (sem Enter), glossário e dicas do iniciante.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path'); const fs = require('fs');
const dir = path.join(__dirname, '../../app/renderer');
const DC = require(path.join(dir, 'diff-comments.js'));
const G = require(path.join(dir, 'glossario.js'));
const { build, make } = require(path.join(dir, 'help-texts.js'));

const DIFF = `diff --git a/a.js b/a.js
index 1..2 100644
--- a/a.js
+++ b/a.js
@@ -3,4 +3,5 @@ function x() {
 ctx3
-velha4
+nova4
+nova5
 ctx5
`;
test('parseDiff numera linhas novas e antigas pelo cabeçalho @@', () => {
  const r = DC.parseDiff(DIFF).filter(x => x.kind !== 'head' && x.kind !== 'meta');
  assert.deepEqual(r.map(x => [x.kind, x.oldNo, x.newNo]), [['hunk', undefined, undefined], ['ctx', 3, 3], ['del', 4, undefined], ['add', undefined, 4], ['add', undefined, 5], ['ctx', 5, 6]]);
});
test('arquivo novo mostrado inteiro: linhas + numeradas a partir de 1', () => {
  const r = DC.parseNewFile('--- /dev/null\n+++ b/n.md\n+a\n+b').filter(x => x.kind === 'add');
  assert.deepEqual(r.map(x => x.newNo), [1, 2]);
});
test('comentário: mesma linha substitui, texto vazio remove, teto de 40, texto limpo', () => {
  const l = [];
  DC.addComment(l, { path: 'a.js', side: 'new', line: 4, code: '+nova4', text: 'use const' });
  DC.addComment(l, { path: 'a.js', side: 'new', line: 4, code: '+nova4', text: 'melhor: let' });
  assert.equal(l.length, 1); assert.equal(l[0].text, 'melhor: let');
  DC.addComment(l, { path: 'a.js', side: 'new', line: 4, text: '  ' }); assert.equal(l.length, 0);
  for (let i = 1; i <= 60; i++) DC.addComment(l, { path: 'a.js', side: 'new', line: i, text: 'x\x1b[201~y' });
  assert.equal(l.length, 40); assert.ok(!/\x1b/.test(l[0].text));
});
test('pedido único: arquivo:linha + comentário, sem Enter no fim, linha removida explicada', () => {
  const l = [];
  DC.addComment(l, { path: 'src/a.js', side: 'new', line: 12, code: '+const x = `1`;', text: 'trocar por 2' });
  DC.addComment(l, { path: 'src/a.js', side: 'old', line: 4, code: '-velha', text: 'não apague' });
  const t = DC.buildRequest(l);
  assert.match(t, /src\/a\.js:12 \[const x = '1';\]: trocar por 2/); assert.match(t, /linha 4 da versão antiga/);
  assert.ok(!/[\r]|\n$/.test(t), 'nada que envie sozinho'); assert.equal(DC.buildRequest([]), '');
  assert.doesNotMatch(DC.CONFERIR, /\n$/);
});
test('glossário: os 6 termos pedidos, textos curtos, dica do iniciante resolve "termo:<id>"', () => {
  for (const id of ['commit', 'branch', 'permissao', 'limite', 'terminal', 'pasta']) assert.ok(G.has(id), id);
  for (const t of G.TERMOS) assert.ok(t.texto.length >= 20 && t.texto.length <= 200, t.id);
  const H = make(build({ win: false, host: 'Mac', files: 'Finder', terminal: 'Terminal do Mac', shotKey: '', voiceKey: '', attnKey: '' }), G);
  assert.equal(H.get('termo:commit'), G.texto('commit')); assert.equal(H.get('termo:nao-existe'), 'termo:nao-existe');
});
test('tudo que o glossário/diff põe na tela passa pelo help-texts e pelo ajuda-botoes', () => {
  const src = fs.readFileSync(path.join(dir, 'files-panel.js'), 'utf8') + fs.readFileSync(path.join(dir, 'changes-ui.js'), 'utf8');
  const d = build({ win: false, host: 'Mac', files: 'Finder', terminal: 'Terminal do Mac', shotKey: '', voiceKey: '', attnKey: '' });
  for (const m of src.matchAll(/'data-help': '(mudou-[a-z-]+)'/g)) assert.ok(d[m[1]], m[1]);
});

// pentest 2026-12-01: o código de um repositório baixado vai citado no pedido colado no terminal: nada de bidi, largura zero
// ou controle C1 (o texto mostrado seria diferente do colado)
test('pedido com comentários: tira C1, bidi, largura zero e separadores de linha do código citado e do comentário', () => {
  const D = require('../../app/renderer/diff-comments.js');
  const sujo = 'ok\u202eevil\u200b\u0085\u2028x\u00adz\ufeff';
  const out = D.buildRequest(D.addComment([], { path: 'a\u202e.js', line: 1, code: '+' + sujo, text: sujo }));
  assert.ok(!/[\u0080-\u009f\u00ad\u200b-\u200f\u2028\u2029\u202a-\u202e\ufeff]/.test(out), JSON.stringify(out));
  assert.ok(out.includes('ok') && out.includes('evil'));
});
