'use strict';
// v1.0 cel (E10/T10.3): 1ª abertura do iniciante, um passo por vez.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const P = require(path.join(__dirname, '../../app/renderer/primeira-ui.js'));

test('o passo vem da Checagem: nada instalado → 1; instalada sem conta → 2; conectada → 3', () => {
  assert.equal(P.stepOf([]), 1);
  assert.equal(P.stepOf([{ installed: false }, { installed: false }]), 1);
  assert.equal(P.stepOf([{ installed: true, connected: false }, { installed: false }]), 2);
  assert.equal(P.stepOf([{ installed: true, connected: null }]), 2, 'sem internet: não avança sem prova');
  assert.equal(P.stepOf([{ installed: true, connected: false }, { installed: true, connected: true }]), 3);
  assert.equal(P.stepOf(null), 1);
});

test('três passos, cada um com título e "o que é isso?" em português simples', () => {
  assert.equal(P.TOTAL, 3);
  assert.deepEqual(P.STEPS.map(s => s.titulo), ['Instalar a IA', 'Entrar na sua conta', 'Abrir a sua primeira conversa']);
  for (const s of P.STEPS) assert.ok(s.oque.length > 60, s.titulo);
  assert.match(P.STEPS[1].oque, /nunca vê a sua senha/);
});

// mini DOM só para o render
function fakeUI() {
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter(Boolean) });
  return { h };
}
const text = (n) => (typeof n === 'string' ? n : [n.attrs && n.attrs.text, ...(n.kids || []).map(text)].filter(Boolean).join(' '));

test('render: passos 1 e 2 mostram o cartão das IAs e "Já fiz, conferir"; passo 3 mostra o aviso do F-012 e abre a conversa', () => {
  const UI = fakeUI(); let aiCalls = 0;
  const base = { UI, aiSection: () => { aiCalls++; return { tag: 'ai' }; }, onRecheck() {}, onBack() {}, onOpen() {}, perm: 'Ao permitir microfone, os programas dos terminais também passam a poder usar.' };
  const s1 = P.render({ ...base, list: [] }).map(text).join(' ');
  assert.match(s1, /Passo 1 de 3/); assert.match(s1, /O que é isso\?/); assert.match(s1, /Já fiz, conferir/); assert.ok(!/Abrir minha primeira conversa/.test(s1)); assert.equal(aiCalls, 1);
  const s2 = P.render({ ...base, list: [{ installed: true, connected: false }] }).map(text).join(' ');
  assert.match(s2, /Passo 2 de 3/); assert.ok(!/microfone/.test(s2), 'aviso só no último passo');
  const s3 = P.render({ ...base, list: [{ installed: true, connected: true }] }).map(text).join(' ');
  assert.match(s3, /Passo 3 de 3/); assert.match(s3, /Abrir minha primeira conversa/); assert.match(s3, /Bom saber: Ao permitir microfone/);
  const pc = P.render({ ...base, perm: '', list: [{ installed: true, connected: true }] }).map(text).join(' ');
  assert.ok(!/Bom saber/.test(pc), 'no Windows não há esse aviso');
});
