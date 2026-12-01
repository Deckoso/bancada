'use strict';
// v1.0 win (H1.2), SÓ no Windows (CI: windows-latest). O motor de voz de verdade (whisper-cli.exe do whisper.cpp oficial,
// buscado por scripts/fetch-whisper-win.js) transcreve test/fixtures/ola.wav (fala curta em português) numa pasta com ESPAÇO
// e ACENTO, pelo mesmo caminho de código do app (Voice.transcribe → where() → forma curta 8.3 ou pasta de dados).
// O modelo é o "base" (≈ 60 MB, baixado do Hugging Face e conferido por SHA-256, como no app): o CI só confere que sai texto.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const WIN = process.platform === 'win32';
const opts = { skip: !WIN, timeout: 600000 };
const ROOT = path.join(__dirname, '..', '..');
const BIN = path.join(ROOT, 'build', 'whisper', 'win', 'whisper-cli.exe');

test('o motor de voz está no lugar e abre (-h), com o runtime do Visual C++ presente', opts, async () => {
  const V = require('../../app/main/voice');
  assert.ok(fs.existsSync(BIN), 'rode antes: node scripts/fetch-whisper-win.js (o CI faz isso)');
  const vc = V.vcRuntime();
  assert.ok(vc.ok, 'faltam DLLs do Visual C++: ' + vc.missing.join(', '));
  const out = await new Promise((resolve, reject) => execFile(BIN, ['-h'], { cwd: path.dirname(BIN), windowsHide: true, timeout: 60000 }, (err, so, se) => (err ? reject(err) : resolve(String(so) + String(se)))));
  assert.match(out, /usage/i);
});

let modelDir = null;
async function withModel() {
  const V = require('../../app/main/voice');
  if (!modelDir) modelDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-modelo-'));
  const dir = path.join(modelDir, 'voz');
  const v = new V.Voice({ dir, bin: BIN, models: { base: V.MODELS.base }, model: 'base', win: true }).setup();
  if (!v.isVerified()) await v.download('base');
  return v;
}

test('baixa o modelo "base", confere o SHA-256 e a Voz fica pronta', opts, async () => {
  const v = await withModel();
  const st = v.status();
  assert.equal(st.binary, true); assert.equal(st.model.present, true); assert.equal(st.model.verified, true);
});

for (const nome of ['voz ascii', 'Zé da Silva João']) {
  test(`transcreve ola.wav em português numa pasta com acento e espaço (${nome})`, opts, async (t) => {
    const V = require('../../app/main/voice');
    const base = await withModel();
    // pasta de dados nova (com o nome do teste), com o modelo já baixado copiado para lá
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bancada-voz-')), nome, 'voz');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(base.modelFile('base'), path.join(dir, V.MODELS.base.file));
    const v = new V.Voice({ dir, bin: BIN, models: { base: V.MODELS.base }, model: 'base', win: true }).setup();
    const wav = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'ola.wav'));
    const r = await v.transcribe(wav, { prompt: 'Bancada, terminal' });
    t.diagnostic(`texto: ${JSON.stringify(r.text)} · ${r.ms} ms · pasta ${dir} · curta: ${v.short}`);
    assert.ok(r.text.length > 0, 'saiu texto');
    assert.match(r.text, /ol[aá]|bom dia|teste|bancada/i);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'tmp')), [], 'o WAV temporário foi apagado');
  });
}
