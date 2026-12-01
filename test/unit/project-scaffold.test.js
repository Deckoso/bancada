'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { scaffold, validateName, kebab, normPacote, renderContexto } = require('../../app/main/project-scaffold');
const { defaultRoots } = require('../../app/main/chat');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'scaf dir-'));
const noGit = async () => true;

test('nome: kebab sem acento; inválidos recusados', () => {
  assert.equal(kebab('Site da Loja do João!'), 'site-da-loja-do-joao');
  assert.equal(validateName('Meu App').slug, 'meu-app');
  for (const bad of ['', '   ', '..', '.', 'a/b', 'a\\b', '!!!', 'con', 'NUL', 'x'.repeat(61), 'a\u0000b']) assert.equal(validateName(bad).ok, false, JSON.stringify(bad));
  assert.equal(validateName('../../etc').ok, false);
});

test('scaffold: cria a pasta no padrão com README, CLAUDE.md, AGENTS.md, docs/CONTEXTO.md, .gitignore e git init', async () => {
  const root = tmp();
  const r = await scaffold({ name: 'Site da Loja', root, level: 'iniciante', pacote: { objetivo: 'Vender flores', decisoes: ['cores claras'], perguntas_abertas: ['qual domínio?'], proximo_passo: 'montar a home' } });
  assert.equal(r.ok, true); assert.equal(r.slug, 'site-da-loja'); assert.equal(r.dir, path.join(fs.realpathSync(root), 'site-da-loja'));
  for (const f of ['README.md', 'CLAUDE.md', 'AGENTS.md', '.gitignore', 'docs/CONTEXTO.md']) assert.ok(fs.existsSync(path.join(r.dir, f)), f);
  assert.equal(fs.readFileSync(path.join(r.dir, 'CLAUDE.md'), 'utf8'), fs.readFileSync(path.join(r.dir, 'AGENTS.md'), 'utf8'));
  const claude = fs.readFileSync(path.join(r.dir, 'CLAUDE.md'), 'utf8');
  assert.match(claude, /docs\/CONTEXTO\.md/); assert.match(claude, /iniciante/); assert.match(claude, /sem jargão/);
  const ctx = fs.readFileSync(path.join(r.dir, 'docs/CONTEXTO.md'), 'utf8');
  assert.match(ctx, /## Objetivo\nVender flores/); assert.match(ctx, /- cores claras/); assert.match(ctx, /- qual domínio\?/); assert.match(ctx, /## Próximo passo\nmontar a home/);
  assert.equal(fs.readFileSync(path.join(r.dir, 'README.md'), 'utf8').trim().split('\n').filter(Boolean).length <= 4, true);
  assert.equal(r.git, true); assert.ok(fs.existsSync(path.join(r.dir, '.git')), 'git init');
});

test('scaffold: git init sem commit e sem remoto', async () => {
  const root = tmp();
  const r = await scaffold({ name: 'Sem Commit', root, level: 'intermediario', pacote: 'ideia' });
  const { execFileSync } = require('child_process');
  assert.equal(execFileSync('git', ['-C', r.dir, 'remote'], { encoding: 'utf8' }).trim(), '');
  assert.throws(() => execFileSync('git', ['-C', r.dir, 'rev-parse', 'HEAD'], { stdio: 'pipe' }), 'sem commit');
  assert.match(fs.readFileSync(path.join(r.dir, 'CLAUDE.md'), 'utf8'), /intermediário/);
});

test('scaffold: nunca sobrescreve pasta existente (nem arquivo dentro dela)', async () => {
  const root = tmp(); const ex = path.join(root, 'meu-app'); fs.mkdirSync(ex); fs.writeFileSync(path.join(ex, 'dado.txt'), 'meu');
  const r = await scaffold({ name: 'Meu App', root, pacote: 'x', git: noGit });
  assert.equal(r.ok, false); assert.equal(r.code, 'JA_EXISTE');
  assert.equal(fs.readFileSync(path.join(ex, 'dado.txt'), 'utf8'), 'meu'); assert.deepEqual(fs.readdirSync(ex), ['dado.txt']);
});

test('scaffold: raiz inválida, de rede ou inexistente recusada; a raiz padrão pode ser criada', async () => {
  assert.equal((await scaffold({ name: 'x', root: '//servidor/pasta', pacote: 'a', git: noGit })).code, 'RAIZ');
  assert.equal((await scaffold({ name: 'x', root: 'relativo/pasta', pacote: 'a', git: noGit })).code, 'RAIZ');
  const nope = path.join(tmp(), 'nao', 'existe');
  assert.equal((await scaffold({ name: 'x', root: nope, pacote: 'a', git: noGit })).code, 'RAIZ');
  assert.equal(fs.existsSync(nope), false);
  const base = path.join(tmp(), 'Bancada');
  const ok = await scaffold({ name: 'x', root: base, pacote: 'a', git: noGit, createRoot: true });
  assert.equal(ok.ok, true); assert.ok(fs.existsSync(path.join(base, 'x')));
});

test('scaffold: falha no meio desfaz só a pasta que criou', async () => {
  const root = tmp(); fs.writeFileSync(path.join(root, 'guardado.txt'), 'fica');
  const r = await scaffold({ name: 'Quebra', root, pacote: 'a', git: async () => { throw new Error('git sumiu'); } });
  assert.equal(r.ok, false); assert.equal(fs.existsSync(path.join(root, 'quebra')), false); assert.ok(fs.existsSync(path.join(root, 'guardado.txt')));
});

test('pacote: aceita texto ou objeto, limita tamanhos e tira controles', () => {
  assert.equal(normPacote('ideia solta').objetivo, 'ideia solta');
  const p = normPacote({ objetivo: 'a\u0000b', decisoes: Array(50).fill('d'), perguntas_abertas: 'uma\nduas', proximo_passo: 'z'.repeat(2000) });
  assert.equal(p.objetivo, 'ab'); assert.equal(p.decisoes.length, 15); assert.deepEqual(p.perguntas_abertas, ['uma', 'duas']); assert.equal(p.proximo_passo.length, 400);
  assert.match(renderContexto({}, { titulo: 'X' }), /\(nada registrado\)/);
});

test('raiz por nível: iniciante sempre Documentos/Bancada; intermediário usa a raiz configurada e as categorias de PROJETOS', () => {
  const docs = tmp(); const pd = path.join(tmp(), 'PROJETOS'); fs.mkdirSync(path.join(pd, '01-trabalho'), { recursive: true }); fs.mkdirSync(path.join(pd, '02-apps')); fs.mkdirSync(path.join(pd, '.oculta'));
  const ini = defaultRoots({ level: 'iniciante', docs, kvRoot: '/qualquer', projectsDir: pd });
  assert.deepEqual(ini.map(r => r.path), [path.join(docs, 'Bancada')]);
  const inter = defaultRoots({ level: 'intermediario', docs, kvRoot: null, projectsDir: pd });
  assert.deepEqual(inter.map(r => r.label), ['PROJETOS', 'PROJETOS/01-trabalho', 'PROJETOS/02-apps', 'Documentos/Bancada']);
  const conf = defaultRoots({ level: 'intermediario', docs, kvRoot: path.join(docs, 'meus'), projectsDir: null });
  assert.equal(conf[0].path, path.join(docs, 'meus')); assert.equal(conf[conf.length - 1].create, true);
  assert.equal(defaultRoots({ level: 'xyz', docs, projectsDir: null })[0].path !== undefined, true);
});
