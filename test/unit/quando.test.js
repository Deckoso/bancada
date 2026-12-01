'use strict';
// v1.0 retomar (T7.3): o parser de "quando" em português. Relógio fixo: terça-feira, 02/12/2025, 14:30 (hora local).
const test = require('node:test');
const assert = require('node:assert');
const { parseWhen } = require('../../app/main/quando');

const NOW = new Date(2025, 11, 2, 14, 30, 20).getTime();
const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
const p = (s) => parseWhen(s, NOW);

test('amanhã às 10h, com o resto do texto', () => {
  const r = p('Me lembra amanhã às 10h de testar o login');
  assert.equal(r.ok, true); assert.equal(r.at, at(2025, 12, 3, 10)); assert.equal(r.texto, 'testar o login'); assert.equal(r.ambiguo, false);
  assert.match(r.entendido, /quarta-feira, 03\/12\/2025 às 10:00/);
});
test('daqui a pouco: horas, minutos, meia hora, dias', () => {
  assert.equal(p('daqui 2 horas revisar o PR').at, at(2025, 12, 2, 16, 31));
  assert.equal(p('daqui 2 horas revisar o PR').texto, 'revisar o PR');
  assert.equal(p('em 45 min ligar').at, at(2025, 12, 2, 15, 16));
  assert.equal(p('daqui meia hora').at, at(2025, 12, 2, 15, 1));
  assert.equal(p('daqui a duas horas').at, at(2025, 12, 2, 16, 31));
  assert.equal(p('daqui 3 dias').at, at(2025, 12, 5, 14, 31));
  assert.equal(p('daqui uma semana').ok, true);
});
test('dia da semana: sexta 15h, terça (hoje, hora passada) vai para a semana que vem', () => {
  assert.equal(p('sexta 15h').at, at(2025, 12, 5, 15));
  assert.equal(p('sexta-feira às 15:30 fechar a proposta').at, at(2025, 12, 5, 15, 30));
  const r = p('terça 10h');                           // hoje é terça, 14:30: já passou
  assert.equal(r.at, at(2025, 12, 9, 10)); assert.equal(r.ambiguo, true);
  assert.equal(p('terça 16h').at, at(2025, 12, 2, 16));   // ainda dá hoje
  assert.equal(p('próxima segunda 8h').at, at(2025, 12, 8, 8));
});
test('períodos e palavras: 3 da tarde, meio-dia, meia-noite, de manhã', () => {
  assert.equal(p('amanhã 3 da tarde').at, at(2025, 12, 3, 15));
  assert.equal(p('amanhã às 9 da noite').at, at(2025, 12, 3, 21));
  assert.equal(p('amanhã meio-dia').at, at(2025, 12, 3, 12));
  assert.equal(p('amanhã meia-noite').at, at(2025, 12, 4, 0));
  const m = p('amanhã de manhã');
  assert.equal(m.at, at(2025, 12, 3, 9)); assert.equal(m.ambiguo, true);
  assert.equal(p('depois de amanhã às 8h30').at, at(2025, 12, 4, 8, 30));
  assert.equal(p('hoje às 18h').at, at(2025, 12, 2, 18));
});
test('datas: 15/12, dia 20, dd/mm/aaaa, ano que vem', () => {
  assert.equal(p('15/12 às 9h').at, at(2025, 12, 15, 9));
  assert.equal(p('dia 20 às 14h').at, at(2025, 12, 20, 14));
  assert.equal(p('dia 1 10h').at, at(2026, 1, 1, 10));          // dia 1 deste mês já passou
  assert.equal(p('10/01 9h').at, at(2026, 1, 10, 9));
  assert.equal(p('25/12/2026 8h').at, at(2026, 12, 25, 8));
  assert.equal(p('31/02 9h').ok, false);
});
test('só a hora: hoje se ainda dá, senão amanhã (ambíguo)', () => {
  const a = p('às 18h'); assert.equal(a.at, at(2025, 12, 2, 18)); assert.equal(a.ambiguo, false);
  const b = p('às 9h'); assert.equal(b.at, at(2025, 12, 3, 9)); assert.equal(b.ambiguo, true);
  const c = p('às 3'); assert.equal(c.at, at(2025, 12, 2, 15)); assert.equal(c.ambiguo, true);   // 3 da tarde, ainda hoje
});
test('dia sem hora vira 9h e pede confirmação', () => {
  const r = p('amanhã comprar café');
  assert.equal(r.at, at(2025, 12, 3, 9)); assert.equal(r.ambiguo, true); assert.equal(r.texto, 'comprar café');
});
test('recusa: sem tempo, vazio, passado, absurdo', () => {
  assert.equal(p('testar o login').ok, false);
  assert.equal(p('   ').ok, false);
  assert.equal(p('01/12/2025 10h').ok, false);
  assert.equal(p('amanhã às 25h').ok, false);
  assert.equal(p('daqui 0 horas').ok, false);
  assert.equal(p('25/12/2040 10h').ok, false);
});
test('entrada hostil não quebra', () => {
  assert.equal(p('x'.repeat(100000)).ok, false);
  assert.doesNotThrow(() => p('\u0000‮ amanhã'));
  assert.equal(parseWhen(null, NOW).ok, false);
});
