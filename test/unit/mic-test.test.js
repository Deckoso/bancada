'use strict';
// v1.0 win (H1.2): "Testar meu microfone": mensagens por tipo de erro e veredito pelo nível do som.
const test = require('node:test');
const assert = require('node:assert');
const M = require('../../app/renderer/mic-test');

test('permissão negada: no Windows aponta o caminho exato, incluindo "aplicativos da área de trabalho"', () => {
  const t = M.messageFor('NotAllowedError', true);
  assert.match(t, /Configurações do Windows → Privacidade e segurança → Microfone/);
  assert.match(t, /aplicativos da área de trabalho/);
  assert.match(M.messageFor('SecurityError', true), /Acesso ao microfone/);
  assert.match(M.messageFor('NotAllowedError', false), /Ajustes do Sistema/);
  assert.doesNotMatch(M.messageFor('NotAllowedError', false), /Windows/);
});

test('sem microfone, ocupado e erro desconhecido têm texto próprio e em português', () => {
  assert.match(M.messageFor('NotFoundError', true), /nenhum microfone neste PC/);
  assert.match(M.messageFor('NotFoundError', false), /neste Mac/);
  assert.match(M.messageFor('NotReadableError', true), /Teams, Zoom/);
  assert.match(M.messageFor('Qualquer', true), /\(Qualquer\)/);
  assert.match(M.messageFor(undefined, true), /erro desconhecido/);
});

test('veredito: mudo, baixo, ok e estourando', () => {
  assert.equal(M.verdict(0.001, true).ok, false);
  assert.match(M.verdict(0.001, true).text, /nenhum som chegou/);
  assert.equal(M.verdict(0.03, true).ok, true); assert.match(M.verdict(0.03, true).text, /som baixo/);
  assert.equal(M.verdict(0.4, true).ok, true); assert.doesNotMatch(M.verdict(0.4, true).text, /baixo/);
  assert.match(M.verdict(1, true).text, /estourando/);
});

test('peakOf: 128 é silêncio; mede o maior desvio', () => {
  assert.equal(M.peakOf(Uint8Array.from([128, 128, 128])), 0);
  assert.equal(M.peakOf(Uint8Array.from([128, 192, 100])), 0.5);
  assert.equal(M.peakOf(Uint8Array.from([0])), 1);
});
