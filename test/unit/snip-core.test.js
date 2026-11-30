'use strict';
// Recorte próprio (v0.9, E1): contas e regras puras — corte em pixels físicos com escala 100/125/150/200%, monitor com origem
// negativa, teto de 3840 px, alvo guardado no clique e a regra do Desfazer.
const test = require('node:test');
const assert = require('node:assert');
const C = require('../../app/main/snip-core');

// monitor de mentira: bounds em px de tela (DIP); a captura tem o tamanho FÍSICO
const mon = (x, y, w, h, f) => ({ id: 100 + x, bounds: { x, y, width: w, height: h }, size: { width: w, height: h }, scaleFactor: f });
const thumbOf = (m) => C.physicalSize(m);

test('physicalSize = tamanho em DIP × escala (arredondado)', () => {
  assert.deepEqual(C.physicalSize(mon(0, 0, 1536, 864, 1.25)), { width: 1920, height: 1080 });
  assert.deepEqual(C.physicalSize(mon(0, 0, 1280, 720, 1.5)), { width: 1920, height: 1080 });
  assert.deepEqual(C.physicalSize(mon(0, 0, 1512, 982, 2)), { width: 3024, height: 1964 });
  assert.deepEqual(C.physicalSize(mon(0, 0, 1600, 900, 1)), { width: 1600, height: 900 });
});

test('corte em pixels físicos com escala 1 / 1,25 / 1,5 / 2: erro ≤ 1 px nas quatro bordas', () => {
  for (const f of [1, 1.25, 1.5, 2]) {
    const m = mon(0, 0, 1280, 720, f); const th = thumbOf(m);
    const sel = { x: 100, y: 50, w: 400, h: 300 };
    const r = C.physicalRect(sel, { w: m.bounds.width, h: m.bounds.height }, th);
    assert.ok(Math.abs(r.x - 100 * f) <= 1 && Math.abs(r.y - 50 * f) <= 1, `origem f=${f}`);
    assert.ok(Math.abs(r.x + r.width - 500 * f) <= 1 && Math.abs(r.y + r.height - 350 * f) <= 1, `borda direita/baixo f=${f}`);
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= th.width && r.y + r.height <= th.height);
  }
});

test('monitor com origem negativa e dois monitores: a seleção é local à janela, então o corte não desloca', () => {
  const left = mon(-1600, -120, 1600, 900, 1), main = mon(0, 0, 1512, 982, 2);
  const selLeft = { x: 10, y: 20, w: 200, h: 100 };
  assert.deepEqual(C.physicalRect(selLeft, { w: 1600, h: 900 }, thumbOf(left)), { x: 10, y: 20, width: 200, height: 100 });
  assert.deepEqual(C.physicalRect(selLeft, { w: 1512, h: 982 }, thumbOf(main)), { x: 20, y: 40, width: 400, height: 200 });
  // a janela mostra o monitor inteiro, mesmo que o sistema a posicione 1 px diferente: a razão vem do que ela exibe (view)
  const r = C.physicalRect({ x: 0, y: 0, w: 1511, h: 981 }, { w: 1511, h: 981 }, thumbOf(main));
  assert.deepEqual(r, { x: 0, y: 0, width: 3024, height: 1964 });
});

test('arrastar para cima/esquerda (w/h negativos) vale; passa da borda = prende; pequeno demais ou lixo = null', () => {
  const th = { width: 2000, height: 1000 }; const view = { w: 1000, h: 500 };
  assert.deepEqual(C.physicalRect({ x: 300, y: 200, w: -100, h: -50 }, view, th), { x: 400, y: 300, width: 200, height: 100 });
  assert.deepEqual(C.physicalRect({ x: 900, y: 450, w: 500, h: 500 }, view, th), { x: 1800, y: 900, width: 200, height: 100 });
  assert.equal(C.physicalRect({ x: 5, y: 5, w: 2, h: 100 }, view, th), null, 'clique');
  assert.equal(C.physicalRect({ x: NaN, y: 0, w: 10, h: 10 }, view, th), null);
  assert.equal(C.physicalRect({ x: 0, y: 0, w: 10, h: 10 }, { w: 0, h: 0 }, th), null);
  assert.equal(C.physicalRect(null, view, th), null);
});

test('teto: lado maior até 3840 px, mantendo a proporção; menor não é ampliado', () => {
  assert.deepEqual(C.fitMaxSide(3000, 2000), { width: 3000, height: 2000, scaled: false });
  assert.deepEqual(C.fitMaxSide(3840, 100), { width: 3840, height: 100, scaled: false });
  const r = C.fitMaxSide(7680, 4320); assert.deepEqual([r.width, r.height, r.scaled], [3840, 2160, true]);
  const t = C.fitMaxSide(1000, 5000); assert.deepEqual([t.width, t.height], [768, 3840]);
});

test('qual captura é de qual monitor: por display_id; sem id, pela ordem', () => {
  const a = mon(0, 0, 100, 100, 1), b = mon(100, 0, 100, 100, 1);
  const srcs = [{ display_id: String(b.id), n: 'b' }, { display_id: String(a.id), n: 'a' }];
  assert.equal(C.sourceFor(srcs, a, 0).n, 'a'); assert.equal(C.sourceFor(srcs, b, 1).n, 'b');
  const noId = [{ n: 'x' }, { n: 'y' }];
  assert.equal(C.sourceFor(noId, b, 1).n, 'y');
  assert.equal(C.sourceFor([{ display_id: '999' }], a, 0), null, 'tem id e nenhum bate: não adivinha');
});

test('alvo do recorte: o terminal do clique, nunca o que está em foco ao soltar; terminal fechado = ninguém', () => {
  const alive = new Set(['t1', 't2']);
  let focus = 't1'; const saved = focus;      // clique no t1
  focus = 't2';                                // durante o arrasto o foco mudou para o t2
  assert.equal(C.pickTarget(saved, (t) => alive.has(t)), 't1');
  alive.delete('t1');
  assert.equal(C.pickTarget(saved, (t) => alive.has(t)), null, 'fechou no meio: não cola em outro');
  assert.equal(C.pickTarget('', () => true), null);
  assert.equal(C.pickTarget('t1', () => { throw new Error('x'); }), null);
});

test('isTyping: foco, respostas do terminal e mouse NÃO contam como digitação; teclas e colagens contam', () => {
  for (const d of ['\x1b[I', '\x1b[O', '\x1b[24;80R', '\x1b[?62;4c', '\x1b[>0;276;0c', '\x1b[<0;10;20M', '\x1b[<0;10;20m', '\x1b]11;rgb:0000/0000/0000\x07', '\x1bP>|xterm\x1b\\'])
    assert.equal(C.isTyping(d), false, JSON.stringify(d));
  for (const d of ['a', '\r', '\x7f', '\x1b', '\x1b[A', '\x1b[200~texto\x1b[201~', 'ls -la']) assert.equal(C.isTyping(d), true, JSON.stringify(d));
  assert.equal(C.isTyping(''), false); assert.equal(C.isTyping(null), false);
});

test('Desfazer: backspaces do tamanho exato (em caracteres), só se nada foi digitado depois; uso único; prazo de 5 s', () => {
  let now = 0; let n = 0;
  const u = new C.UndoLog({ now: () => now, seq: () => 'u' + (++n) });
  const text = "'/Users/x/Bancada/anexos/2026-11-30/ab12cd34.png' ";   // a colagem já passou pelo write (conta como entrada)
  u.noteInput('t1', '\x1b[200~' + text + '\x1b[201~');
  const id = u.record('t1', text, '/f.png');
  u.noteInput('t1', '\x1b[I');                       // foco não conta
  u.noteInput('t2', 'x');                            // outro terminal não conta
  const r = u.take(id);
  assert.equal(r.ok, true); assert.equal(r.termId, 't1'); assert.equal(r.data, '\x7f'.repeat(text.length)); assert.equal(r.file, '/f.png');
  assert.deepEqual(u.take(id), { ok: false, reason: 'unknown' }, 'uso único');

  const id2 = u.record('t1', 'abc ', '/g.png'); u.noteInput('t1', 'd');
  assert.deepEqual(u.take(id2), { ok: false, reason: 'typed' }, 'digitou depois: só avisa');
  const id3 = u.record('t1', 'abc ', '/h.png'); now += 6600;
  assert.deepEqual(u.take(id3), { ok: false, reason: 'expired' });
  const id4 = u.record('t1', 'ação é ✓ ', '/i.png'); now += 5000;
  assert.equal(u.take(id4).data.length, Array.from('ação é ✓ ').length, 'conta caracteres, não bytes');
  for (let i = 0; i < 10; i++) u.record('t1', 'x', '/j');
  assert.ok(u.items.size <= 4, 'lista com teto');
});
