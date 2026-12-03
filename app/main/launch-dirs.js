// v1.0.1: pastas extras do Claude sem o diálogo "Adding a new directory" a cada --resume.
// Causa: `--add-dir` de uma pasta que a confiança do Claude não cobre abre o diálogo "Is this a directory you created or one you trust?"
// e a resposta vale só para a sessão (docs: code.claude.com/docs/en/permissions#working-directories, v2.1.326+) → todo resume pergunta de novo,
// e o padrão do diálogo é "No, exit". `permissions.additionalDirectories` num arquivo de ajustes NÃO passa pelo diálogo e dá o mesmo acesso a
// arquivos (só não carrega skills/commands/agents da pasta). Aqui a Bancada gera, por terminal, uma cópia do arquivo de hooks com essa lista.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX_DIRS = 16;

// A pasta (ou um ancestral dela, exceto a home e a raiz) já foi confiada no Claude? Só LÊ ~/.claude.json (formato do Claude:
// projects[<pasta>].hasTrustDialogAccepted). Qualquer dúvida/erro → false (e false é o lado seguro: a pasta vai por additionalDirectories).
// Windows: o Claude grava "C:/Users/..." (barra normal) e a letra do disco/maiúsculas podem variar → compara normalizado.
function normDir(p, win) { let s = String(p).replace(/\\/g, '/').replace(/\/+$/, ''); if (win) s = s.toLowerCase(); return s; }

function claudeTrustsDir(dir, { file = path.join(os.homedir(), '.claude.json'), home = os.homedir(), win = process.platform === 'win32' } = {}) {
  // 1.0.3: só a pasta EXATA. Confiança num ancestral (ex.: "Claudinho e Buchecha") NÃO evita o diálogo do --add-dir para uma subpasta
  // (visto no Mac do Victor em 02/12: prompt-pad perguntava a cada abertura). Na dúvida, additionalDirectories (sem diálogo).
  try {
    const projects = (JSON.parse(fs.readFileSync(file, 'utf8')) || {}).projects || {};
    const cur = path.resolve(String(dir));
    if (cur === path.dirname(cur) || normDir(cur, win) === normDir(path.resolve(home), win)) return false;
    const want = normDir(cur, win);
    for (const [k, v] of Object.entries(projects)) if (normDir(k, win) === want && v && v.hasTrustDialogAccepted === true) return true;
  } catch {}
  return false;
}

// Copia o arquivo de ajustes (hooks) somando as pastas em permissions.additionalDirectories. Devolve o caminho novo ou null (quem chama volta ao --add-dir).
function settingsWithDirs(baseFile, dirs, outFile) {
  try {
    const list = [...new Set((dirs || []).map(String).filter(d => d && path.isAbsolute(d)))].slice(0, MAX_DIRS);
    if (!list.length) return null;
    const base = JSON.parse(fs.readFileSync(baseFile, 'utf8')) || {};
    const perms = base.permissions && typeof base.permissions === 'object' ? base.permissions : {};
    const prev = Array.isArray(perms.additionalDirectories) ? perms.additionalDirectories : [];
    base.permissions = { ...perms, additionalDirectories: [...new Set([...prev, ...list])] };
    fs.mkdirSync(path.dirname(outFile), { recursive: true, mode: 0o700 });
    const tmp = `${outFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(base, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, outFile);
    return outFile;
  } catch { return null; }
}

module.exports = { claudeTrustsDir, settingsWithDirs, MAX_DIRS };
