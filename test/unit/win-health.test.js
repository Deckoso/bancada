'use strict';
// v1.0 win (H1.3): Controle Inteligente de Aplicativos (só leitura do registro) e winget por caminho absoluto.
const test = require('node:test');
const assert = require('node:assert');
const H = require('../../app/main/win-health');
const { GitHub } = require('../../app/main/github');

const REG = (n) => `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy\r\n    VerifiedAndReputablePolicyState    REG_DWORD    0x${n}\r\n\r\n`;

test('lê o estado do Controle Inteligente de Aplicativos: 1 ligado, 2 avaliação, 0 desligado', () => {
  assert.equal(H.parseSac(REG(1)), 'on'); assert.equal(H.parseSac(REG(2)), 'eval'); assert.equal(H.parseSac(REG(0)), 'off');
  assert.equal(H.parseSac(REG(7)), 'unknown');
});

test('chave ausente (Windows 10) = recurso não existe; saída estranha com sucesso = desconhecido', () => {
  assert.equal(H.parseSac('', 1), 'n/a');
  assert.equal(H.parseSac('ERRO: o sistema não pode encontrar a chave', 1), 'n/a');
  assert.equal(H.parseSac('lixo', 0), 'unknown');
});

test('smartAppControl roda o reg.exe DO SISTEMA, sem shell, só consulta; fora do Windows não roda nada', async () => {
  let call = null;
  const exec = (bin, args, o, cb) => { call = { bin, args, o }; cb(null, REG(1)); };
  assert.equal(await H.smartAppControl({ win: true, systemRoot: 'C:\\Windows', exec }), 'on');
  assert.equal(call.bin, 'C:\\Windows\\System32\\reg.exe');
  assert.deepEqual(call.args, ['query', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy', '/v', 'VerifiedAndReputablePolicyState']);
  assert.equal(call.o.windowsHide, true);
  const failing = (b, a, o, cb) => cb(Object.assign(new Error('x'), { code: 1 }), '');
  assert.equal(await H.smartAppControl({ win: true, exec: failing }), 'n/a');
  assert.equal(await H.smartAppControl({ win: false, exec() { throw new Error('não deveria rodar'); } }), 'n/a');
});

test('guia por estado: ligado bloqueia e explica; avaliação avisa; desligado e Windows 10 ficam em paz', () => {
  const on = H.sacGuide('on'); assert.equal(on.ok, false); assert.match(on.text, /LIGADO/); assert.match(on.hint, /decisão de quem cuida do PC/); assert.match(on.hint, /docs\/WINDOWS\.md/);
  const ev = H.sacGuide('eval'); assert.equal(ev.ok, null); assert.match(ev.text, /AVALIAÇÃO/);
  assert.equal(H.sacGuide('off').ok, true); assert.equal(H.sacGuide('n/a').ok, true);
  assert.equal(H.sacGuide('unknown').ok, null);
  for (const s of ['on', 'eval', 'off', 'n/a', 'unknown']) assert.doesNotMatch(JSON.stringify(H.sacGuide(s)), /\bMac\b|Finder|⌘/);
});

test('winget: só pelo caminho absoluto do alias de execução; sem ele, null', () => {
  const ok = H.wingetPath({ localAppData: 'C:\\Users\\Zé\\AppData\\Local', exists: () => true });
  assert.equal(ok, 'C:\\Users\\Zé\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe');
  assert.equal(H.wingetPath({ localAppData: 'C:\\x', exists: () => false }), null);
  assert.equal(H.wingetPath({ localAppData: 'relativo', exists: () => true }), null);
  assert.equal(H.wingetPath({ localAppData: undefined, exists: () => true }), null);
});

test('instalar o gh no Windows chama o winget pelo caminho absoluto; sem winget, avisa sem rodar nada', async () => {
  const mk = () => {
    const g = new GitHub({ win: true, home: 'C:\\Users\\Ana' });
    g.ghInfo = async () => ({ installed: false }); g.ghBin = () => null; g.log = () => {};
    return g;
  };
  const g = mk(); g.wingetBin = 'C:\\Users\\Ana\\AppData\\Local\\Microsoft\\WindowsApps\\winget.exe';
  let seen = null; g._job = async (bin, args) => { seen = { bin, args }; g.job.proc = null; return { ok: true }; };
  const r = await g.instalarGh();
  assert.equal(seen.bin, g.wingetBin); assert.ok(seen.args.includes('GitHub.cli')); assert.equal(r.ok, false, 'não achou o gh depois: mensagem de reabrir');
  const g2 = mk(); g2.wingetBin = null; let ran = false; g2._job = async () => { ran = true; return { ok: true }; };
  const r2 = await g2.instalarGh();
  assert.equal(ran, false); assert.equal(r2.code, 'SEM_WINGET');
});
