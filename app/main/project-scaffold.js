// Padrão de projeto da Bancada (v0.9 conversa, E5-T5.4; padrão D-7 do blueprint, o Victor pode trocar).
// Cria <raiz>/<nome-kebab>/ com README.md (3 linhas), CLAUDE.md + AGENTS.md (instruções do projeto + nível + "leia
// docs/CONTEXTO.md"), docs/CONTEXTO.md (o pacote da conversa), .gitignore básico e `git init` SEM commit e SEM remoto.
// Só roda depois do clique no cartão. Nunca sobrescreve: a pasta final tem de não existir. Nunca caminho de rede.
// Nome vira kebab-case sem acento; separador de pasta, "..", nome reservado do Windows e vazio são recusados.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const plat = require('./platform');
const { SAFE_GIT } = require('./git-safe');
const agent = require('./chat-agent');

const MAX_NAME = 60;
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const CTRL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const GITIGNORE = ['node_modules/', '.env', '.env.*', '*.log', '.DS_Store', 'Thumbs.db', 'dist/', 'build/', '.venv/', '__pycache__/', ''].join('\n');

const fail = (code, message) => ({ ok: false, code, message });

function kebab(name) {
  return String(name == null ? '' : name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/g, '');
}

// { ok, name, slug } | { ok:false, code:'NOME', message }
function validateName(name) {
  const raw = String(name == null ? '' : name).trim();
  if (!raw) return fail('NOME', 'Dê um nome ao projeto.');
  if (raw.length > MAX_NAME) return fail('NOME', `O nome pode ter até ${MAX_NAME} letras.`);
  if (CTRL.test(raw)) return fail('NOME', 'O nome tem caracteres que não posso usar.');
  if (/[\\/]/.test(raw) || raw === '.' || raw === '..') return fail('NOME', 'O nome não pode ter barra nem ser só pontos.');
  const slug = kebab(raw);
  if (!slug) return fail('NOME', 'Use letras ou números no nome.');
  if (RESERVED.test(slug)) return fail('NOME', 'Esse nome é reservado pelo sistema. Escolha outro.');
  return { ok: true, name: raw, slug };
}

// raiz onde a pasta do projeto nasce: absoluta, existente (ou a raiz padrão, que a Bancada pode criar), local
function checkRoot(root, { createIfMissing = false } = {}) {
  if (typeof root !== 'string' || !root || root.includes('\0') || !path.isAbsolute(root)) return fail('RAIZ', 'A pasta onde criar não é válida.');
  if (plat.isNetworkPath(root)) return fail('RAIZ', 'Pasta de rede não serve: escolha uma pasta deste computador.');
  try {
    if (createIfMissing) fs.mkdirSync(root, { recursive: true });
    const real = fs.realpathSync(root);
    if (plat.isNetworkPath(real)) return fail('RAIZ', 'Pasta de rede não serve: escolha uma pasta deste computador.');
    if (!fs.statSync(real).isDirectory()) return fail('RAIZ', 'Isso não é uma pasta.');
    return { ok: true, root: real };
  } catch { return fail('RAIZ', 'Não achei a pasta onde criar o projeto.'); }
}

// ---- pacote da conversa (o que a IA empacotou) ----
const cleanText = (s, n) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/g, '').trim().slice(0, n);
const asList = (v, items, n) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split('\n') : []).map(x => cleanText(typeof x === 'string' ? x : x && x.texto, n).replace(/\n+/g, ' ')).filter(Boolean).slice(0, items);

function normPacote(p) {
  if (typeof p === 'string') p = { objetivo: p };
  p = p && typeof p === 'object' ? p : {};
  return {
    objetivo: cleanText(p.objetivo, 1500), decisoes: asList(p.decisoes, 15, 300), perguntas_abertas: asList(p.perguntas_abertas, 15, 300),
    proximo_passo: cleanText(p.proximo_passo, 400), resumo: cleanText(p.resumo, 1500),
  };
}

function dateBr(d = new Date()) { return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; }

function renderContexto(pacote, { titulo, data = new Date() } = {}) {
  const p = normPacote(pacote);
  const list = (a) => (a.length ? a.map(x => `- ${x}`).join('\n') : '- (nada registrado)');
  const out = [`# Contexto — ${cleanText(titulo, 100).replace(/\n+/g, ' ') || 'conversa'}`, '', `> Veio de uma Conversa Simples da Bancada em ${dateBr(data)}.`, '',
    '## Objetivo', p.objetivo || '(não registrado)', '', '## Decisões', list(p.decisoes), '', '## Perguntas abertas', list(p.perguntas_abertas), '',
    '## Próximo passo', p.proximo_passo || '(não registrado)'];
  if (p.resumo) out.push('', '## Resumo da conversa', p.resumo);
  return out.join('\n') + '\n';
}

function gitInit(dir) {
  return new Promise((resolve) => {
    execFile('git', [...SAFE_GIT, 'init', '-q'], { cwd: dir, timeout: 15000, windowsHide: true }, (err) => resolve(!err));
  });
}

// cria o projeto. Retorna { ok, dir, slug, name, git } ou { ok:false, code, message } (nunca lança por erro "de gente")
async function scaffold({ name, root, pacote, level, createRoot = false, git = gitInit, data = new Date() }) {
  const v = validateName(name); if (!v.ok) return v;
  const r = checkRoot(root, { createIfMissing: createRoot }); if (!r.ok) return r;
  const dir = path.join(r.root, v.slug);
  let made = false;
  try {
    try { fs.mkdirSync(dir); made = true; }
    catch (e) { if (e.code === 'EEXIST') return fail('JA_EXISTE', `Já existe uma pasta "${v.slug}" aí. Escolha outro nome.`); throw e; }
    fs.mkdirSync(path.join(dir, 'docs'));
    const put = (rel, text) => fs.writeFileSync(path.join(dir, rel), text, { flag: 'wx', mode: 0o644 });
    const instr = agent.renderProjectInstructions({ name: v.name, level });
    put('README.md', agent.renderProjectReadme({ name: v.name }));
    put('CLAUDE.md', instr); put('AGENTS.md', instr);
    put(path.join('docs', 'CONTEXTO.md'), renderContexto(pacote, { titulo: v.name, data }));
    put('.gitignore', GITIGNORE);
    const gitOk = await git(dir);
    return { ok: true, dir, slug: v.slug, name: v.name, git: !!gitOk };
  } catch (e) {
    // só desfaz o que NÓS criamos agora (a pasta não existia)
    if (made) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
    return fail('ERRO', 'Não consegui criar a pasta do projeto: ' + String(e.message || e).slice(0, 200));
  }
}

module.exports = { scaffold, validateName, checkRoot, kebab, normPacote, renderContexto, dateBr, cleanText };
