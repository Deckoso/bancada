// v0.9 sinais (E6/A2): StopFailure → limite/login/erro, SessionEnd → encerrada, PostCompact, PermissionDenied.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execFileSync } = require('child_process');
const { ClaudeHooks, parseLine, nextState, failState, resetHint } = require('../../app/main/hooks');

function mk() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinais-'));
  const got = [];
  const h = new ClaudeHooks({ dir, onState: (e) => got.push(e) });
  h.setup();
  return { dir, h, got };
}
const emit = (dir, id, ev, payload) => execFileSync('/bin/sh', [path.join(dir, 'emit.sh'), ev], { input: JSON.stringify(payload), env: { ...process.env, BANCADA_TERM_ID: id } });

test('parse: StopFailure traz error/error_details/last_assistant_message; SessionEnd traz reason', () => {
  const a = parseLine('StopFailure 1763000000 {"session_id":"s","hook_event_name":"StopFailure","error":"rate_limit","error_details":"429 Too Many","last_assistant_message":"You\'ve hit your limit · resets 3pm"}');
  assert.equal(a.event, 'StopFailure'); assert.equal(a.error, 'rate_limit'); assert.equal(a.error_details, '429 Too Many'); assert.match(a.last_message, /resets 3pm/);
  const b = parseLine('SessionEnd 1763000000 {"session_id":"s","hook_event_name":"SessionEnd","reason":"logout"}');
  assert.equal(b.reason, 'logout');
  assert.equal(parseLine('Stop 1763000000 {"error":"x","reason":"y"}').error, null, 'só no StopFailure');
  for (const e of ['PostCompact', 'PermissionDenied', 'TaskCreated', 'TaskCompleted']) assert.equal(parseLine(`${e} 1763000000 {"session_id":"s"}`).event, e);
});

test('failState: cota e cobrança = limit; login/conta = auth; o resto = error', () => {
  for (const e of ['rate_limit', 'billing_error', 'api_error:rate_limit']) assert.equal(failState({ error: e }), 'limit', e);
  for (const e of ['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'verification_required', 'cloud_credential_error', 'api_error:authentication_failed']) assert.equal(failState({ error: e }), 'auth', e);
  for (const e of ['overloaded', 'server_error', 'unknown', 'max_output_tokens', '', undefined]) assert.equal(failState({ error: e }), 'error', String(e));
});

test('resetHint: "resets 3pm", "resets at 17:40", "volta às 7"; lixo vira null', () => {
  assert.equal(resetHint("You've hit your limit · resets 3pm"), '15:00');
  assert.equal(resetHint('limit reached, resets at 17:40'), '17:40');
  assert.equal(resetHint('resets 12am'), '00:00');
  assert.equal(resetHint('volta às 07:05'), '07:05');
  assert.equal(resetHint('resets 25pm'), null);
  assert.equal(resetHint('nada aqui'), null);
  assert.equal(resetHint(null), null);
});

test('nextState: erro, fim de sessão, compactação e negação', () => {
  assert.equal(nextState('working', { event: 'StopFailure', error: 'rate_limit' }), 'limit');
  assert.equal(nextState('working', { event: 'StopFailure', error: 'authentication_failed' }), 'auth');
  assert.equal(nextState('working', { event: 'SessionEnd', reason: 'logout' }), 'ended');
  assert.equal(nextState('working', { event: 'SessionEnd', reason: 'clear' }), 'idle', '/clear abre outra sessão');
  assert.equal(nextState('working', { event: 'PostCompact', trigger: 'auto' }), 'working');
  assert.equal(nextState('working', { event: 'PostCompact', trigger: 'manual' }), 'idle');
  assert.equal(nextState('waiting', { event: 'PermissionDenied' }), 'working');
  assert.equal(nextState('limit', { event: 'UserPromptSubmit' }), 'working', 'novo pedido tira do limite');
  assert.equal(nextState('auth', { event: 'Notification', notification_type: 'auth_success' }), 'idle', 'entrou de novo');
  assert.equal(nextState('working', { event: 'Notification', notification_type: 'auth_success' }), null);
  assert.equal(nextState('working', { event: 'TaskCreated' }), null);
  assert.equal(nextState('working', { event: 'TaskCompleted' }), null);
});

test('de ponta a ponta pelo emit.sh: limite com hora, Stop colado não apaga, novo pedido volta a trabalhar', () => {
  const { dir, h, got } = mk();
  emit(dir, 'tL', 'UserPromptSubmit', { session_id: 's' });
  emit(dir, 'tL', 'StopFailure', { session_id: 's', error: 'rate_limit', last_assistant_message: "You've hit your limit · resets 3pm" });
  emit(dir, 'tL', 'Stop', { session_id: 's' });
  h.readFile('tL.log');
  assert.deepEqual(got.map(e => e.state), ['working', 'limit']);
  const lim = got[1];
  assert.equal(lim.reset, '15:00'); assert.match(lim.message, /limite/);
  assert.equal(h.get('tL').state, 'limit');
  assert.equal(h.list()[0].reset, '15:00');
  emit(dir, 'tL', 'UserPromptSubmit', { session_id: 's' });
  h.readFile('tL.log');
  assert.equal(h.get('tL').state, 'working');
});

test('login e fim de conversa; "Já vi" tira o encerrado', () => {
  const { dir, h, got } = mk();
  emit(dir, 'tA', 'StopFailure', { session_id: 's', error: 'authentication_failed' });
  emit(dir, 'tB', 'SessionEnd', { session_id: 's', reason: 'prompt_input_exit' });
  h.readFile('tA.log'); h.readFile('tB.log');
  assert.equal(h.get('tA').state, 'auth'); assert.match(got.find(e => e.id === 'tA').message, /\/login/);
  assert.equal(h.get('tB').state, 'ended');
  h.seen('tB'); assert.equal(h.get('tB').state, 'idle');
  emit(dir, 'tA', 'Notification', { session_id: 's', notification_type: 'auth_success', message: 'ok' });
  h.readFile('tA.log'); assert.equal(h.get('tA').state, 'idle', 'entrou de novo');
});

test('compactando: PreCompact liga, PostCompact desliga e avisa a tela (manual volta a parado)', () => {
  const { dir, h, got } = mk();
  emit(dir, 'tC', 'UserPromptSubmit', { session_id: 's' });
  emit(dir, 'tC', 'PreCompact', { session_id: 's', trigger: 'auto' });
  emit(dir, 'tC', 'PostCompact', { session_id: 's', trigger: 'auto' });
  h.readFile('tC.log');
  assert.deepEqual(got.map(e => [e.state, e.compacting]), [['working', false], ['working', true], ['working', false]]);
  emit(dir, 'tM', 'PreCompact', { session_id: 's', trigger: 'manual' });
  emit(dir, 'tM', 'PostCompact', { session_id: 's', trigger: 'manual' });
  h.readFile('tM.log');
  assert.equal(h.get('tM').state, 'idle');
});

test('Windows: Stop, StopFailure e SessionEnd são síncronos (o resto vai em segundo plano)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sinais-win-'));
  const h = new ClaudeHooks({ dir, win: true, exe: 'C:\\Bancada\\Bancada.exe', env: { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' } }); h.setup();
  const s = JSON.parse(fs.readFileSync(h.settingsFile, 'utf8'));
  for (const ev of ['StopFailure', 'SessionEnd', 'Stop']) assert.equal(s.hooks[ev][0].hooks[0].async, undefined, ev);
  for (const ev of ['PostCompact', 'PermissionDenied', 'TaskCreated', 'TaskCompleted']) assert.equal(s.hooks[ev][0].hooks[0].async, true, ev);
});

test('Escritório: estado de hook vira pose (limite dorme com a hora, login/erro cinza, encerrada no sofá)', () => {
  const OM = require('../../app/renderer/office-model');
  const base = { act: null, pt: null, now: 1000 };
  const lim = OM.poseOf({ ...base, state: 'limit', reset: '17:40' });
  assert.equal(lim.pose, 'limit'); assert.match(lim.label, /zera às 17:40/);
  assert.equal(OM.MODE[lim.pose], 'limit');
  assert.equal(OM.poseOf({ ...base, state: 'auth' }).pose, 'stalled');
  assert.equal(OM.poseOf({ ...base, state: 'error' }).pose, 'stalled');
  assert.equal(OM.poseOf({ ...base, state: 'ended' }).pose, 'sofa');
  const r = OM.build({ terms: [{ id: 'a', name: 'x', projectId: 'p', projectName: 'P', state: 'limit', reset: '09:00' }], act: {}, pulse: {}, now: 1000 });
  assert.equal(r.actors[0].mode, 'limit'); assert.match(r.actors[0].label, /09:00/);
});
