'use strict';
// v1.0 win (H1.2): voz no Windows em lógica pura: pasta em %LOCALAPPDATA% + migração sem baixar de novo, modelo por CPU,
// queda automática para o modelo menor e mensagens de erro em português.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const W = require('../../app/main/voice-win');
const V = require('../../app/main/voice');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vw-'));

test('pasta da voz: Windows em %LOCALAPPDATA%\\Bancada\\voz; Mac e dados isolados na pasta de dados', () => {
  assert.equal(W.voiceDir({ win: true, userDir: 'C:\\Users\\Zé\\AppData\\Roaming\\Bancada', localAppData: 'C:\\Users\\Zé\\AppData\\Local' }), 'C:\\Users\\Zé\\AppData\\Local\\Bancada\\voz');
  assert.equal(W.voiceDir({ win: true, userDir: 'x', localAppData: undefined, home: 'C:\\Users\\Ana' }), 'C:\\Users\\Ana\\AppData\\Local\\Bancada\\voz');
  assert.equal(W.voiceDir({ win: true, userDir: 'x', localAppData: 'relativo', home: 'C:\\Users\\Ana' }), 'C:\\Users\\Ana\\AppData\\Local\\Bancada\\voz', 'variável estranha é ignorada');
  assert.equal(W.voiceDir({ win: false, userDir: '/u/Bancada' }), path.join('/u/Bancada', 'voz'));
});

test('migração: o modelo e o marcador vão para a pasta nova com a data original; nada baixa de novo', () => {
  const root = tmp(); const old = path.join(root, 'Roaming', 'voz'), nu = path.join(root, 'Local', 'voz');
  try {
    fs.mkdirSync(path.join(old, 'tmp'), { recursive: true });
    const model = path.join(old, 'ggml-small-q5_1.bin'); fs.writeFileSync(model, 'modelo');
    const when = new Date('2026-11-20T10:00:00Z'); fs.utimesSync(model, when, when);
    fs.writeFileSync(model + '.ok', JSON.stringify({ x: 1 })); fs.writeFileSync(path.join(old, 'ggml-large-v3-turbo-q5_0.bin.part'), 'meio');
    fs.writeFileSync(path.join(old, 'qualquer-coisa.exe'), 'não é da voz');
    const r = W.migrateVoiceDir(old, nu);
    assert.deepEqual(r.moved.sort(), ['ggml-large-v3-turbo-q5_0.bin.part', 'ggml-small-q5_1.bin', 'ggml-small-q5_1.bin.ok']);
    assert.equal(fs.readFileSync(path.join(nu, 'ggml-small-q5_1.bin'), 'utf8'), 'modelo');
    assert.equal(fs.statSync(path.join(nu, 'ggml-small-q5_1.bin')).mtimeMs, when.getTime(), 'a data não muda (o marcador depende dela)');
    assert.ok(fs.existsSync(path.join(old, 'qualquer-coisa.exe')), 'o que não é da voz fica onde está');
    assert.ok(!fs.existsSync(path.join(nu, 'qualquer-coisa.exe')));
    assert.deepEqual(W.migrateVoiceDir(old, nu).moved, [], 'segunda vez: nada a mover');
    assert.equal(W.migrateVoiceDir(old, old).moved.length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('migração entre discos (rename falha): copia conferindo o tamanho e devolve a data', () => {
  const root = tmp(); const old = path.join(root, 'a'), nu = path.join(root, 'b');
  try {
    fs.mkdirSync(old, { recursive: true }); const f = path.join(old, 'ggml-base-q5_1.bin'); fs.writeFileSync(f, '0123456789');
    const when = new Date('2026-11-01T00:00:00Z'); fs.utimesSync(f, when, when);
    const fsx = { ...fs, renameSync() { const e = new Error('cross'); e.code = 'EXDEV'; throw e; } };
    const r = W.migrateVoiceDir(old, nu, { fsx });
    assert.deepEqual(r.moved, ['ggml-base-q5_1.bin']);
    assert.equal(fs.statSync(path.join(nu, 'ggml-base-q5_1.bin')).mtimeMs, when.getTime());
    assert.ok(!fs.existsSync(f), 'só apaga o antigo depois de copiar inteiro');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('migração: pasta antiga inexistente não dá erro; arquivo já presente na nova não é sobrescrito', () => {
  const root = tmp();
  try {
    assert.deepEqual(W.migrateVoiceDir(path.join(root, 'nao-existe'), path.join(root, 'n')).moved, []);
    const old = path.join(root, 'o'), nu = path.join(root, 'n'); fs.mkdirSync(old); fs.mkdirSync(nu);
    fs.writeFileSync(path.join(old, 'ggml-base-q5_1.bin'), 'velho'); fs.writeFileSync(path.join(nu, 'ggml-base-q5_1.bin'), 'novo');
    assert.deepEqual(W.migrateVoiceDir(old, nu).moved, []);
    assert.equal(fs.readFileSync(path.join(nu, 'ggml-base-q5_1.bin'), 'utf8'), 'novo');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('modelo inicial por computador: Mac turbo; Windows pelo número de núcleos e pela memória', () => {
  const GB = 1073741824;
  assert.equal(W.recommendModel({ win: false, cpus: 2, memBytes: 4 * GB }), 'turbo');
  assert.equal(W.recommendModel({ win: true, cpus: 4, memBytes: 16 * GB }), 'base');
  assert.equal(W.recommendModel({ win: true, cpus: 12, memBytes: 4 * GB }), 'base');
  assert.equal(W.recommendModel({ win: true, cpus: 8, memBytes: 32 * GB }), 'small');
  assert.equal(W.recommendModel({ win: true, cpus: 12, memBytes: 12 * GB }), 'small');
  assert.equal(W.recommendModel({ win: true, cpus: 16, memBytes: 32 * GB }), 'turbo');
});

test('queda de modelo: turbo → small → base → nada; lento = passou de 15 s e de 2,5× a fala', () => {
  assert.equal(W.nextSmaller('turbo'), 'small'); assert.equal(W.nextSmaller('small'), 'base');
  assert.equal(W.nextSmaller('base'), null); assert.equal(W.nextSmaller('xyz'), null);
  assert.equal(W.isSlow({ ms: 14000, seconds: 5 }), false);
  assert.equal(W.isSlow({ ms: 16000, seconds: 5 }), true);
  assert.equal(W.isSlow({ ms: 20000, seconds: 10 }), false, 'frase longa: 2× a fala é normal');
  assert.equal(W.isSlow({ ms: 30000, seconds: 10 }), true);
});

test('mensagens de erro: cada causa diz o que fazer, em português', () => {
  const e = (o) => W.explainRunError(Object.assign(new Error('x'), o), { win: true });
  assert.equal(e({ killed: true }).code, 'VOICE_SLOW');
  assert.equal(e({ code: 'ENOENT' }).code, 'VOICE_BLOCKED'); assert.match(e({ code: 'ENOENT' }).message, /antivírus/);
  assert.equal(e({ code: 'EACCES' }).fix, 'antivirus'); assert.match(e({ code: 'EPERM' }).message, /Controle Inteligente/);
  assert.equal(e({ code: 0xC0000135 }).code, 'VOICE_NO_VC'); assert.match(e({ code: 3221225781 }).message, /runtime do Visual C\+\+/);
  assert.equal(e({ code: -1073741515 }).code, 'VOICE_NO_VC', 'o mesmo código visto com sinal');
  assert.equal(e({ code: 0xC000007B }).fix, 'vc');
  assert.equal(e({ code: 0xC000001D }).code, 'VOICE_CPU');
  assert.equal(e({ code: 0xC0000005 }).code, 'VOICE_CRASH');
  assert.equal(W.explainRunError(Object.assign(new Error('x'), { code: 1 }), { win: true, stderr: 'ggml_backend_cpu: failed to allocate 900 MB' }).code, 'VOICE_MEMORY');
  assert.equal(W.explainRunError(Object.assign(new Error('x'), { code: 1 }), { win: true, stderr: 'error: failed to load model' }).code, 'VOICE_MODEL');
  const generic = e({ code: 7 }); assert.equal(generic.code, 'VOICE_FAILED'); assert.match(generic.message, /código 0x7/);
  assert.equal(W.explainRunError(Object.assign(new Error('x'), { code: 0xC0000135 }), { win: false }).code, 'VOICE_FAILED', 'no Mac não existe código NT');
  for (const c of [{ killed: true }, { code: 'ENOENT' }, { code: 0xC0000135 }, { code: 0xC0000005 }]) assert.doesNotMatch(e(c).message, /undefined|\[object/);
});

// ---------- queda automática dentro do Voice ----------
function models(dir, have) {
  const mk = (id, file) => Object.freeze({ id, file, size: 3, url: 'https://huggingface.co/x', sha256: require('crypto').createHash('sha256').update('abc').digest('hex'), label: id });
  const m = { turbo: mk('turbo', 't.bin'), small: mk('small', 's.bin'), base: mk('base', 'b.bin') };
  for (const id of have) fs.writeFileSync(path.join(dir, m[id].file), 'abc');
  return m;
}
const wav1s = () => V.wavFile(Buffer.alloc(16000 * 2));
const slowExec = (_f, _a, _o, done) => { setImmediate(() => done(Object.assign(new Error('t'), { killed: true }), '', '')); return { kill() {} }; };

test('transcrição estoura o tempo: troca para o modelo menor, avisa quem guarda a escolha e explica', async () => {
  const dir = tmp(); const bin = path.join(dir, 'w'); fs.writeFileSync(bin, '');
  try {
    const m = models(dir, ['turbo', 'small']); const changes = [];
    const v = new V.Voice({ dir, bin, models: m, model: 'turbo', exec: slowExec, win: true, shortPath: async () => null, onModelChange: (to, from) => changes.push([from, to]) }).setup();
    const err = await v.transcribe(wav1s()).catch(e => e);
    assert.equal(err.code, 'VOICE_SLOW'); assert.match(err.message, /Troquei para o modelo/); assert.match(err.message, /Fale de novo/);
    assert.deepEqual(changes, [['turbo', 'small']]); assert.equal(v.modelId, 'small');
    const fb = v.status().fallback; assert.deepEqual([fb.from, fb.to, fb.downloading], ['turbo', 'small', false]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('queda automática: modelo menor que falta é baixado em segundo plano; no menor de todos, só o erro', async () => {
  const dir = tmp(); const bin = path.join(dir, 'w'); fs.writeFileSync(bin, '');
  try {
    const m = models(dir, ['small']); const asked = [];
    const v = new V.Voice({ dir, bin, models: m, model: 'small', exec: slowExec, win: true, shortPath: async () => null }).setup();
    v.download = async (id) => { asked.push(id); return { ok: true }; };
    const err = await v.transcribe(wav1s()).catch(e => e);
    assert.match(err.message, /baixando em segundo plano/); assert.deepEqual(asked, ['base']); assert.equal(v.modelId, 'base');
    fs.writeFileSync(path.join(dir, m.base.file), 'abc');
    const again = await v.transcribe(wav1s()).catch(e => e);
    assert.equal(again.code, 'VOICE_SLOW'); assert.doesNotMatch(again.message, /Troquei/); assert.equal(v.modelId, 'base');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('duas frases lentas seguidas (sem estourar o tempo) descem um degrau', async () => {
  const dir = tmp(); const bin = path.join(dir, 'w'); fs.writeFileSync(bin, '');
  const realNow = Date.now;
  try {
    const m = models(dir, ['turbo', 'small']); let now = 1e12; const changes = [];
    const exec = (_f, _a, _o, done) => { setImmediate(() => done(null, ' texto', '')); return { kill() {} }; };
    const v = new V.Voice({ dir, bin, models: m, model: 'turbo', exec, win: true, shortPath: async () => null, onModelChange: (to) => changes.push(to) }).setup();
    Date.now = () => now;
    const real = v._run.bind(v); v._run = async (...a) => { const r = await real(...a); now += 40000; return r; };
    await v.transcribe(wav1s()); assert.deepEqual(changes, []);
    await v.transcribe(wav1s()); assert.deepEqual(changes, ['small']);
  } finally { Date.now = realNow; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('o modelo "base" tem tamanho e SHA-256 fixos e a mesma fonte oficial', () => {
  const b = V.MODELS.base;
  assert.equal(b.file, 'ggml-base-q5_1.bin'); assert.equal(b.size, 59707625);
  assert.match(b.sha256, /^[0-9a-f]{64}$/); assert.match(b.url, /^https:\/\/huggingface\.co\/ggerganov\/whisper\.cpp\/resolve\/main\//);
});
