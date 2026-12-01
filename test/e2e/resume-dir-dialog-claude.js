// Prova do v1.0.1: o Claude real (logado) NÃO pergunta "Adding a new directory" ao reabrir (--resume) uma conversa da Bancada.
// NÃO roda no `npm test`. Uso: ELECTRON_RUN_AS_NODE=1 npx electron test/e2e/resume-dir-dialog-claude.js
// Monta o comando EXATO que a Bancada usa (launchSpec) em pastas temporárias, abre numa pty, e compara:
//   ANTES  = sem launchSettingsDir (como a 1.0.0: anexos por --add-dir)  → o diálogo aparece
//   DEPOIS = com launchSettingsDir (1.0.1: anexos por additionalDirectories) → não aparece e o Read de um PNG dos anexos não pede permissão.
// Como o teste e2e do orq: o Claude grava no estado DELE a confiança das pastas temporárias (nada em ~/.claude/settings.json nem ~/.codex).
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const pty = require('node-pty');
const { open } = require('../../app/main/db');
const { launchSpec } = require('../../app/main/engines');
const { ClaudeHooks } = require('../../app/main/hooks');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dlg e2e-')));
const proj = path.join(base, 'proj'); const anexos = path.join(base, 'anexos'); fs.mkdirSync(proj); fs.mkdirSync(anexos);
fs.writeFileSync(path.join(anexos, 'x.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const hooks = new ClaudeHooks({ dir: path.join(base, 'hooks'), onState() {}, onEvent() {}, claudeVersion: undefined }); hooks.setup();
const store = open(':memory:'); const p = store.createProject({ name: 'dlg', paths: [proj] });
store.saveTerminal({ id: 'tDlg', project_id: p.id, name: 'claude', cwd: null, startup: 'bancada:claude' });
const claude = path.join(os.homedir(), '.local/bin/claude');
const clean = (s) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, '').replace(/\r/g, '').replace(/[─━╌]/g, '');
const spec = (extra = {}) => launchSpec({ store, terminal: store.getTerminal('tDlg'), project: store.getProject(p.id), hooksSettings: hooks.settingsFile, extraDirs: [anexos], bins: { claude }, level: 'intermediario', ...extra });
function run(s, steps, ms) {
  return new Promise((res) => {
    const env = { ...process.env }; for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_')) delete env[k];
    const t = pty.spawn('/bin/sh', ['-c', s.exec], { name: 'xterm-256color', cols: 130, rows: 45, cwd: s.cwd, env });
    let out = ''; t.onData((d) => { out += d; });
    for (const [at, w] of steps) setTimeout(() => t.write(w), at);
    setTimeout(() => { t.kill(); res(clean(out)); }, ms);
  });
}
(async () => {
  const ok = []; const check = (c, m) => { console.log(`${c ? 'OK    ' : 'FALHOU'} ${m}`); ok.push(c); };
  // 1ª abertura: confia na pasta temporária e troca uma mensagem (cria a conversa que o resume vai retomar)
  const first = spec({ launchSettingsDir: path.join(base, 'hooks', 'launch') });
  check(!!first.sessionId && /--session-id/.test(first.exec), 'primeira abertura usa --session-id');
  await run(first, [[6000, '\x1b[B'], [7000, '\r'], [12000, 'diga apenas OK'], [13000, '\r']], 24000);
  store.setTerminalSession('tDlg', first.sessionId);
  // sessionFileExists olha ~/.claude/projects: se o Claude gravou a conversa, o próximo launchSpec sai com --resume
  const ask = [[12000, 'Use a ferramenta Read (nao use Bash) no arquivo ' + path.join(anexos, 'x.png') + ' e diga so a cor'], [13500, '\r']];
  const antes = spec();                                                       // 1.0.0: sem pasta de ajustes → --add-dir
  check(/--resume/.test(antes.exec) && /--add-dir/.test(antes.exec), 'ANTES: reabre com --resume + --add-dir da pasta de anexos');
  const oa = await run(antes, [], 14000);
  check(/Addinganewdirectory|Adding a new directory/.test(oa), 'ANTES: o Claude mostra "Adding a new directory" (reproduz o print do dono)');
  const depois = spec({ launchSettingsDir: path.join(base, 'hooks', 'launch') });   // 1.0.1
  check(/--resume/.test(depois.exec) && !/--add-dir/.test(depois.exec), 'DEPOIS: reabre com --resume e SEM --add-dir');
  const od = await run(depois, ask, 40000);
  check(!/Addinganewdirectory|Adding a new directory/.test(od), 'DEPOIS: nenhum diálogo "Adding a new directory"');
  check(/Read 1 file/.test(od.replace(/\s+/g, ' ')) && !/Do you want to proceed|Doyouwanttoproceed/.test(od), 'DEPOIS: o Claude leu o PNG dos anexos (Read) sem pedir permissão (modo da sessão; default e auto provados à parte)');
  fs.rmSync(base, { recursive: true, force: true });
  console.log(ok.every(Boolean) ? '\nPROVA OK' : '\nPROVA COM FALHA'); process.exit(ok.every(Boolean) ? 0 : 1);
})();
