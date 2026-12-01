'use strict';
// v1.0 perm (T3.4): hooks conforme a versão do Claude Code. Versões falsas; nenhum evento desconhecido é declarado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const compat = require('../../app/main/claude-compat');
const { ClaudeHooks } = require('../../app/main/hooks');

const mk = (claudeVersion, extra = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-'));
  const h = new ClaudeHooks({ dir, claudeVersion, ...extra }); h.setup();
  return { dir, h, settings: () => JSON.parse(fs.readFileSync(h.settingsFile, 'utf8')) };
};
const events = (m) => Object.keys(m.settings().hooks).sort();

test('parseVersion lê a saída de `claude --version` e rejeita lixo', () => {
  assert.deepEqual(compat.parseVersion('2.1.333 (Claude Code)'), [2, 1, 333]);
  assert.deepEqual(compat.parseVersion('claude 1.0.85\n'), [1, 0, 85]);
  assert.equal(compat.parseVersion('erro'), null); assert.equal(compat.parseVersion(null), null);
});

test('tabela: cada evento aparece só a partir da versão em que entrou (changelog oficial)', () => {
  const at = (v) => compat.eventsFor(v);
  assert.ok(!at('2.1.88').includes('PermissionDenied')); assert.ok(at('2.1.89').includes('PermissionDenied'));
  assert.ok(!at('2.1.77').includes('StopFailure')); assert.ok(at('2.1.78').includes('StopFailure'));
  assert.ok(!at('2.1.75').includes('PostCompact')); assert.ok(at('2.1.76').includes('PostCompact'));
  assert.ok(!at('2.1.83').includes('TaskCreated')); assert.ok(at('2.1.84').includes('TaskCreated'));
  assert.ok(!at('2.1.32').includes('TaskCompleted')); assert.ok(at('2.1.33').includes('TaskCompleted'));
  assert.ok(!at('2.0.44').includes('PermissionRequest')); assert.ok(at('2.0.45').includes('PermissionRequest'));
  assert.ok(!at('2.0.42').includes('SubagentStart')); assert.ok(at('2.0.43').includes('SubagentStart'));
  assert.ok(!at('1.0.84').includes('SessionEnd')); assert.ok(at('1.0.85').includes('SessionEnd'));
  assert.ok(at('2.1.333').includes('PermissionDenied') && at('2.1.333').length === Object.keys(compat.EVENT_SINCE).length);
});

test('versão desconhecida = conjunto mínimo seguro (nada que a 1.0.85 não conhecesse)', () => {
  const min = compat.eventsFor(null);
  assert.deepEqual(min.sort(), ['Notification', 'PostToolUse', 'PreCompact', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'SubagentStop', 'UserPromptSubmit']);
  assert.deepEqual(compat.eventsFor('lixo').sort(), min);
});

test('tipos do Notification e modo automático por versão', () => {
  assert.deepEqual(compat.notificationTypesFor(null).sort(), ['auth_success', 'idle_prompt', 'permission_prompt']);
  assert.ok(!compat.notificationTypesFor('2.1.197').includes('agent_needs_input')); assert.ok(compat.notificationTypesFor('2.1.198').includes('agent_needs_input'));
  assert.ok(compat.notificationTypesFor('2.1.333').includes('elicitation_dialog'));
  assert.equal(compat.supportsAutoMode('2.1.110'), false); assert.equal(compat.supportsAutoMode('2.1.111'), true);
  assert.equal(compat.supportsAutoMode(null), false, 'sem versão, não pede o modo automático');
});

test('settings dos hooks: versão nova declara tudo; versão falsa antiga NÃO declara evento que ela não conhece', () => {
  const nova = events(mk('2.1.333'));
  assert.ok(nova.includes('PermissionDenied') && nova.includes('StopFailure') && nova.includes('TaskCreated') && nova.includes('SessionStart'));
  const antiga = mk('2.0.30');
  const ev = events(antiga);
  for (const x of ['PermissionDenied', 'StopFailure', 'PostCompact', 'TaskCreated', 'TaskCompleted', 'PermissionRequest', 'SubagentStart']) assert.ok(!ev.includes(x), `${x} não deveria estar declarado na 2.0.30`);
  assert.ok(ev.includes('Stop') && ev.includes('PreToolUse') && ev.includes('SessionStart') && ev.includes('PreCompact'));
  // o resto do arquivo continua: ferramentas de cartão liberadas, nenhuma exceção sem PermissionRequest
  assert.ok(antiga.settings().permissions.allow.includes('mcp__bancada__perguntar'));
});

test('settings dos hooks: versão desconhecida (null) usa o mínimo; sem informação nenhuma (undefined) declara todos, como antes', () => {
  const desconhecida = events(mk(null));
  assert.deepEqual(desconhecida, ['Notification', 'PostToolUse', 'PreCompact', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Stop', 'SubagentStop', 'UserPromptSubmit']);
  assert.equal(events(mk(undefined)).length, 17);
});

test('setClaudeVersion: versão nova reescreve os ajustes (sem apagar os eventos em uso); a mesma não mexe', () => {
  const m = mk(null);
  fs.writeFileSync(path.join(m.dir, 'events', 'tA.log'), 'Stop 1700000000 {}\n');
  assert.equal(m.h.setClaudeVersion([2, 1, 333]), true);
  assert.ok(events(m).includes('PermissionDenied'));
  assert.ok(fs.existsSync(path.join(m.dir, 'events', 'tA.log')), 'terminais abertos não perdem o registro');
  assert.equal(m.h.setClaudeVersion('2.1.333 (Claude Code)'), false);
  assert.equal(m.h.setClaudeVersion('2.0.30'), true); assert.ok(!events(m).includes('PermissionDenied'));
  assert.deepEqual(fs.readdirSync(m.dir).filter(f => f.endsWith('.tmp')), [], 'sem arquivo temporário sobrando');
});

test('Windows leve e PowerShell também respeitam a versão (PermissionRequest ausente não quebra)', () => {
  for (const env of [{}, { BANCADA_HOOKS_PS: '1' }]) {
    const m = mk('2.0.30', { win: true, exe: 'C:\\Bancada\\Bancada.exe', env });
    const s = m.settings();
    assert.ok(!s.hooks.PermissionRequest && !s.hooks.PermissionDenied && s.hooks.Stop && s.hooks.SessionStart);
  }
  const ok = mk('2.1.333', { win: true, exe: 'C:\\Bancada\\Bancada.exe' }).settings();
  assert.equal(ok.hooks.PermissionRequest[0].hooks.length, 2);
});

test('toda evento que o hooks.js declara está na tabela de versões (ninguém declara às cegas)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../app/main/hooks.js'), 'utf8');
  const list = /const EVENTS = \[([^\]]+)\]/.exec(src)[1].match(/'([A-Za-z]+)'/g).map(x => x.slice(1, -1));
  for (const e of list) assert.ok(compat.EVENT_SINCE[e], `${e} sem versão na tabela`);
  assert.ok(compat.EVENT_SINCE.SessionStart);
});

test('detectVersion: usa o executor, guarda em cache pelo arquivo, falha vira null, e BANCADA_CLAUDE_VERSION injeta', async () => {
  let calls = 0;
  const run = async () => { calls++; return { code: 0, out: '2.1.200 (Claude Code)' }; };
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bin-')), 'claude'); fs.writeFileSync(f, '#!/bin/sh\n');
  assert.deepEqual(await compat.detectVersion(f, { run }), [2, 1, 200]);
  assert.deepEqual(await compat.detectVersion(f, { run }), [2, 1, 200]); assert.equal(calls, 1, 'cache');
  assert.equal(await compat.detectVersion(f + 'x', { run: async () => ({ code: 1, out: 'erro' }) }), null);
  assert.equal(await compat.detectVersion(null), null);
  process.env.BANCADA_CLAUDE_VERSION = '2.0.30';
  try { assert.deepEqual(await compat.detectVersion(f, { run }), [2, 0, 30]); } finally { delete process.env.BANCADA_CLAUDE_VERSION; }
});
