'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ChatMemory } = require('../../app/main/chat-memory');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cmem dir-'));
function mk(max) { let t = 1700000000000; const m = new ChatMemory({ dir: path.join(tmp(), 'resumos'), max, now: () => (t += 1000) }); return m.setup(); }

test('resumo: grava com frontmatter, atualiza o MESMO da conversa e gera o índice', () => {
  const m = mk();
  const r = m.save({ chatId: 'tAAA', texto: 'Site da loja\nDecidido: cores claras', vinculo: 'Loja Aurora', pertinencia: 'alta', assuntos: ['site', 'loja'] });
  assert.match(r.file, /^\d{4}-\d{2}-\d{2}-tAAA\.md$/);
  const raw = fs.readFileSync(path.join(m.dir, r.file), 'utf8');
  assert.match(raw, /^---\nid: tAAA\n/); assert.match(raw, /vinculo: Loja Aurora\npertinencia: alta\nassuntos: site, loja\n---\nSite da loja/);
  m.save({ chatId: 'tAAA', texto: 'Site da loja\nAgora com contato', vinculo: 'Loja Aurora', pertinencia: 'alta' });
  assert.equal(m.all().length, 1, 'não duplica');
  assert.match(m.get('tAAA').texto, /contato/);
  const idx = fs.readFileSync(m.indexFile, 'utf8');
  assert.match(idx, /Loja Aurora · alta · Site da loja → resumos\//);
  assert.equal(fs.statSync(m.dir).mode & 0o777, 0o700);
});

test('resumo: texto vazio recusado, teto de 1.500 caracteres, id inválido recusado', () => {
  const m = mk();
  assert.throws(() => m.save({ chatId: 'tA', texto: '   ' }), /vazio/);
  assert.throws(() => m.save({ chatId: '../x', texto: 'a' }), /inválida/);
  m.save({ chatId: 'tB', texto: 'x'.repeat(5000), vinculo: 'avulso', pertinencia: 'baixa' });
  assert.ok(m.get('tB').texto.length <= 1500);
});

test('teto de 20: no 21º sai o mais antigo de pertinência baixa; depois média; depois alta', () => {
  const m = mk(20);
  const pert = ['alta', 'media', 'baixa'];
  for (let i = 0; i < 20; i++) m.save({ chatId: `t${String(i).padStart(2, '0')}`, texto: `assunto ${i}`, vinculo: i % 2 ? 'Proj' : 'avulso', pertinencia: pert[i % 3] });
  assert.equal(m.all().length, 20);
  // as de pertinência baixa são i = 2,5,8,... ; a mais antiga é t02
  const r = m.save({ chatId: 'tNEW', texto: 'novo', vinculo: 'Proj', pertinencia: 'alta' });
  assert.deepEqual(r.evicted, ['t02']);
  assert.equal(m.all().length, 20); assert.equal(m.has('t02'), false); assert.equal(m.has('tNEW'), true);
  // esgotando as baixas, sai média (a mais antiga é t01), e só no fim as altas
  const baixas = [5, 8, 11, 14, 17];
  for (const b of baixas) { const x = m.save({ chatId: `tX${b}`, texto: 'n', pertinencia: 'alta' }); assert.deepEqual(x.evicted, [`t${String(b).padStart(2, '0')}`]); }
  const y = m.save({ chatId: 'tY', texto: 'n', pertinencia: 'alta' });
  assert.deepEqual(y.evicted, ['t01'], 'sem baixa, sai a média mais antiga');
  assert.equal(m.all().length, 20);
});

test('o resumo que acabou de ser gravado nunca é o descartado, nem quando é o de menor valor', () => {
  const m = mk(2);
  m.save({ chatId: 'tA', texto: 'a', pertinencia: 'alta' }); m.save({ chatId: 'tB', texto: 'b', pertinencia: 'alta' });
  const r = m.save({ chatId: 'tC', texto: 'c', pertinencia: 'baixa' });
  assert.deepEqual(r.evicted, ['tA']); assert.ok(m.has('tC'));
});

test('virou projeto: remove() tira do backup e do índice', () => {
  const m = mk();
  m.save({ chatId: 'tA', texto: 'Ideia do app\nmuita coisa', vinculo: 'avulso', pertinencia: 'alta' });
  const gone = m.remove('tA');
  assert.match(gone.texto, /Ideia do app/); assert.equal(m.has('tA'), false);
  assert.doesNotMatch(fs.readFileSync(m.indexFile, 'utf8'), /Ideia do app/);
  assert.equal(m.remove('tA'), null); assert.equal(m.remove('../zz'), null);
});

test('índice dinâmico: curiosidade avulsa de pertinência baixa fica fora; a busca ainda a encontra', () => {
  const m = mk();
  m.save({ chatId: 'tA', texto: 'Mamíferos marinhos\nbaleias respiram ar', vinculo: 'avulso', pertinencia: 'baixa' });
  m.save({ chatId: 'tB', texto: 'Catálogo da loja', vinculo: 'Loja Aurora', pertinencia: 'alta', assuntos: ['catálogo'] });
  const idx = fs.readFileSync(m.indexFile, 'utf8');
  assert.doesNotMatch(idx, /Mamíferos/); assert.match(idx, /Catálogo da loja/); assert.match(idx, /1 resumo\(s\) de curiosidades avulsas/);
  const hit = m.search('mamiferos baleia');
  assert.equal(hit[0].id, 'tA');
  assert.deepEqual(m.search('xy'), []); assert.equal(m.search('catalogo')[0].id, 'tB');
});
