// Conversa Simples + agente central (v0.9 conversa, E4 e E5). Uma conversa é um terminal de IA do projeto de sistema
// "conversa" (db.CHAT_PROJECT): sem projeto e sem escolher pasta. Aqui moram: criar/listar (só as 3 últimas), a rotação
// segura (resumo garantido → apaga SÓ a sessão que a Bancada criou → tira da lista), as ferramentas do agente central
// (projetos, resumo, levar, criar projeto, GitHub) e as ações que só rodam DEPOIS do clique no cartão (R4 do blueprint).
// Nada aqui abre porta, escreve em ~/.claude/settings.json ou em ~/.codex, nem apaga arquivo que não seja o .jsonl da sessão
// própria da conversa.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CHAT_PROJECT } = require('./db');
const agent = require('./chat-agent');
const { buildBrief, projectLine, visibleProjects, resolveProject, clean } = require('./chat-brief');
const scaffoldMod = require('./project-scaffold');

const MAX_LIST = 3;                 // a lista mostra só as 3 últimas conversas (V-1)
const SUMMARY_WAIT_MS = 60 * 1000;  // espera pelo resumo pedido ao terminal da conversa mais antiga
const SUMMARY_POLL_MS = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ENGINES = { claude: 'bancada:claude', codex: 'bancada:codex', agy: 'bancada:agy' };
const GENERATED = '<!-- Gerado pela Bancada: este arquivo é reescrito a cada conversa nova. -->\n';
const GIT_ACTIONS = new Set(['guardar', 'mandar']);

const ASK_SUMMARY_TEXT = 'A Bancada vai fechar esta conversa. Antes, chame agora a ferramenta mcp__bancada__resumo com um resumo curto do que foi falado (assunto na 1ª linha, decisões e pendências), o vínculo e a pertinência. Não responda mais nada além disso.';

const fail = (code, message) => ({ ok: false, code, message });
const newTermId = () => 't' + crypto.randomBytes(5).toString('hex');

// pasta onde o Claude guarda as sessões de um cwd: ~/.claude/projects/<cwd com tudo que não é letra/número trocado por ->
function encodeCwd(cwd) { return String(cwd).replace(/[^A-Za-z0-9]/g, '-'); }

// primeira mensagem de gente num .jsonl do Claude (para o título automático); só lê o começo do arquivo
function firstUserText(raw) {
  for (const line of String(raw).split('\n').slice(0, 200)) {
    let o; try { o = JSON.parse(line); } catch { continue; }
    if (!o || o.type !== 'user' || !o.message || o.isMeta) continue;
    const c = o.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? (c.find(x => x && x.type === 'text') || {}).text : '';
    const t = clean(text, 400);
    if (t && !/^</.test(t) && !/^Caveat:/i.test(t)) return t;
  }
  return '';
}
function titleFrom(text, n = 48) {
  const t = clean(text, 400); if (!t) return '';
  const words = t.split(' ').slice(0, 7).join(' ');
  return words.length > n ? words.slice(0, n - 1).trimEnd() + '…' : words;
}

// raízes onde um projeto novo pode nascer. Iniciante: sempre Documentos/Bancada (não escolhe pasta). Intermediário: a raiz
// configurada (kv projects_root) e as pastas de categoria da pasta PROJETOS que ele usa, quando existirem.
function defaultRoots({ level, docs, kvRoot = null, projectsDir = null }) {
  const base = { label: 'Documentos/Bancada', path: path.join(docs, 'Bancada'), create: true };
  if (agent.normLevel(level) === 'iniciante') return [base];
  const out = [];
  const add = (label, p, create = false) => { if (p && !out.some(r => r.path === p)) out.push({ label, path: p, create }); };
  if (typeof kvRoot === 'string' && kvRoot && path.isAbsolute(kvRoot)) add(path.basename(kvRoot) || kvRoot, kvRoot);
  if (projectsDir) {
    let ents = []; try { ents = fs.readdirSync(projectsDir, { withFileTypes: true }); } catch {}
    const cats = ents.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => e.name).sort().slice(0, 12);
    if (!kvRoot) add(path.basename(projectsDir), projectsDir);
    for (const c of cats) add(`${path.basename(projectsDir)}/${c}`, path.join(projectsDir, c));
  }
  add(base.label, base.path, true);
  return out;
}

class Chats {
  // deps: store · dataDir (<dados>/chat) · docsDir (Documentos) · claudeRoot (~/.claude/projects) · memory · brief
  //       getLevel() · roots(level) · closeTerminal(id) · askTerminal(id, texto) → bool · notify(evento, payload) · ghub · aiFor(engine) → bool
  constructor(o) {
    Object.assign(this, { now: Date.now, newId: newTermId, summaryWaitMs: SUMMARY_WAIT_MS, summaryPollMs: SUMMARY_POLL_MS, getLevel: () => 'intermediario',
      closeTerminal: () => {}, askTerminal: () => false, notify: () => {}, ghub: null, log: () => {}, roots: null, scaffold: scaffoldMod.scaffold }, o);
    this.folder = path.join(this.docsDir, 'Bancada', 'Conversa Simples');
    this.pendingContext = new Map();   // terminal novo → texto de abertura (usado uma vez)
    this.rotating = false; this.again = false;
  }

  // ---------- pastas e texto do agente ----------
  setup() {
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(this.dataDir, 0o700); } catch {}
    this.memory.setup(); this.memory.rebuildIndex();
    this.store.ensureChatProject();
    this.store.setProjectPaths(CHAT_PROJECT, [this.folder]);
    return this;
  }
  agentFile() { return path.join(this.dataDir, 'AGENTE.md'); }

  // reescreve o papel do agente com o nível de agora, a lista de projetos e o índice. Chamado a cada conversa aberta.
  prepareOpen() {
    this.setup();
    fs.mkdirSync(this.folder, { recursive: true });
    const text = agent.renderAgent({ level: this.getLevel(), dataDir: this.dataDir });
    fs.writeFileSync(this.agentFile(), text, { mode: 0o600 });
    // sem motor, a pasta fixa É o agente (CLAUDE.md para o Claude, AGENTS.md para o Codex e o agy). Só reescreve o que é nosso.
    for (const n of ['CLAUDE.md', 'AGENTS.md']) {
      const f = path.join(this.folder, n);
      let mine = true; try { mine = fs.readFileSync(f, 'utf8').startsWith(GENERATED); } catch {}
      if (mine) fs.writeFileSync(f, GENERATED + text, { mode: 0o644 });
    }
    this.brief.write();
    this.memory.rebuildIndex();
    return this.agentFile();
  }

  // ---------- conversas ----------
  engineToken(engine) { return ENGINES[engine] || ENGINES.claude; }
  isChatTerm(termId) { return !!this.store.getChat(String(termId || '')); }

  // cria a conversa (terminal + registro). Quem chama abre o terminal; a rotação roda em segundo plano.
  create({ engine = 'claude' } = {}) {
    if (!ENGINES[engine]) throw Object.assign(new Error('IA desconhecida'), { code: 'INVALID' });
    this.prepareOpen();
    const id = this.newId();
    const sid = engine === 'claude' ? crypto.randomUUID() : null;
    this.store.saveTerminal({ id, project_id: CHAT_PROJECT, name: engine === 'agy' ? 'google' : engine, cwd: null, startup: this.engineToken(engine) });
    if (sid) this.store.setTerminalSession(id, sid);
    const chat = this.store.createChat({ id, session_id: sid, engine, created_at: this.now() });
    this.notify('chats:changed', {});
    this.lastRotation = this.rotate(id).catch((e) => { this.log('conversa', 'rotação falhou: ' + e.message); return []; });   // em segundo plano; os testes esperam por ela
    return { chat: this.view(chat), terminal: this.store.getTerminal(id) };
  }

  // a IA abriu: guarda onde (cwd) e qual sessão (a que o Claude realmente usou)
  noteLaunch(termId, { cwd, sessionId }) {
    const c = this.store.getChat(termId); if (!c) return;
    this.store.updateChat(termId, { cwd: cwd || c.cwd, session_id: sessionId || c.session_id, last_at: this.now() });
  }
  touch(termId) { if (this.store.getChat(termId)) this.store.updateChat(termId, { last_at: this.now() }); }

  titleOf(chat) {
    if (chat.title) return chat.title;
    let t = '';
    const r = this.memory.get(chat.id);
    if (r) t = titleFrom(r.texto.split('\n')[0]);
    if (!t && chat.engine === 'claude') t = titleFrom(this.firstMessage(chat));
    if (t) this.store.updateChat(chat.id, { title: t });
    return t || `Conversa de ${scaffoldMod.dateBr(new Date(chat.created_at))}`;
  }
  firstMessage(chat) {
    const file = this.sessionFile(chat, { strict: false }); if (!file) return '';
    try {
      const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(128 * 1024);
      const n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
      return firstUserText(buf.subarray(0, n).toString('utf8'));
    } catch { return ''; }
  }
  view(c) { return { id: c.id, title: this.titleOf(c), engine: c.engine, created_at: c.created_at, last_at: c.last_at, levada_para: c.levada_para || null }; }
  // a conversa cujo terminal foi apagado por fora (aba fechada, banco antigo) sai do registro; o histórico da própria IA não é tocado
  list() {
    const out = [];
    for (const c of this.store.listChats()) { if (!this.store.getTerminal(c.id)) { this.store.deleteChat(c.id); continue; } out.push(this.view(c)); }
    return out;
  }

  // ---------- onde mora a sessão e como apagá-la (R3) ----------
  // Retorna o caminho do .jsonl só se tudo confere; senão null. strict=true é o modo de apagar.
  sessionFile(chat, { strict = true } = {}) {
    try {
      if (chat.engine !== 'claude' || !chat.cwd || !UUID_RE.test(String(chat.session_id || ''))) return null;
      let realRoot; try { realRoot = fs.realpathSync(this.claudeRoot); } catch { return null; }
      const cwds = [chat.cwd]; try { const rc = fs.realpathSync(chat.cwd); if (rc !== chat.cwd) cwds.push(rc); } catch {}
      for (const cwd of cwds) {
        const dir = path.join(realRoot, encodeCwd(cwd));
        const file = path.join(dir, `${chat.session_id}.jsonl`);
        let st; try { st = fs.lstatSync(file); } catch { continue; }
        if (!st.isFile()) { if (strict) continue; else continue; }   // link simbólico ou pasta: nunca
        const realDir = fs.realpathSync(dir); const realFile = fs.realpathSync(file);
        if (path.dirname(realDir) !== realRoot || realFile !== path.join(realDir, `${chat.session_id}.jsonl`)) continue;   // tem de ficar DENTRO da pasta do projeto codificado
        if (strict && st.mtimeMs < chat.created_at) continue;   // arquivo mais velho que a conversa: não é nosso
        return realFile;
      }
    } catch {}
    return null;
  }
  // só apaga o .jsonl da sessão que ESTA conversa criou; qualquer dúvida = não apaga. Retorna true se apagou.
  deleteSession(chat) {
    // outra conversa (ou outro terminal) usando a mesma sessão: não é só nossa
    const others = this.store.listChats().filter(c => c.id !== chat.id && c.session_id === chat.session_id);
    if (others.length) return false;
    try { if (chat.session_id) this.store.forgetSession(chat.engine || 'claude', chat.session_id); } catch {}   // v1.0 perm (F-009): resumo das sessões também esquece
    const file = this.sessionFile(chat, { strict: true }); if (!file) return false;
    try { fs.unlinkSync(file); return true; } catch { return false; }
  }

  // ---------- rotação: a lista guarda só as 3 mais recentes ----------
  // keepId: a conversa recém-criada nunca é candidata. Uma rotação por vez; pedido durante outra roda de novo ao fim.
  async rotate(keepId = null) {
    if (this.rotating) { this.again = true; return []; }
    this.rotating = true;
    const removed = [];
    try {
      do {
        this.again = false;
        const all = this.store.listChats();
        const excess = all.length - MAX_LIST; if (excess <= 0) break;
        const cand = all.filter(c => c.id !== keepId).sort((a, b) => a.last_at - b.last_at).slice(0, excess);
        for (const c of cand) {
          const r = await this.retire(c);
          if (r.ok) removed.push(c.id);
          else this.notify('chats:warn', { id: c.id, message: r.message });
        }
      } while (this.again);
    } finally { this.rotating = false; }
    if (removed.length) this.notify('chats:changed', { removed });
    return removed;
  }

  // garante o resumo → apaga a sessão própria → tira da lista
  async retire(chat) {
    if (chat.engine === 'claude' && !this.memory.has(chat.id)) {
      const got = await this.requestSummary(chat);
      if (!got) return fail('SEM_RESUMO', `Não consegui guardar o resumo da conversa "${this.titleOf(chat)}". Ela continua na lista; nada foi apagado.`);
    }
    if (chat.engine === 'claude') this.deleteSession(chat);
    try { this.closeTerminal(chat.id); } catch {}
    this.pendingContext.delete(chat.id);
    this.store.deleteChat(chat.id);
    return { ok: true };
  }

  // pede o resumo ao próprio terminal da conversa e espera até 60 s
  async requestSummary(chat) {
    let sent = false; try { sent = !!this.askTerminal(chat.id, ASK_SUMMARY_TEXT); } catch {}
    if (!sent) return false;
    const t0 = this.now();
    while (this.now() - t0 < this.summaryWaitMs) {
      if (this.memory.has(chat.id)) return true;
      await new Promise(r => setTimeout(r, this.summaryPollMs));
    }
    return this.memory.has(chat.id);
  }

  // ---------- ferramentas do agente central ----------
  projects() { return this.store.listProjects(); }

  tool(kind, args, termId) {
    args = args && typeof args === 'object' ? args : {};
    if (kind === 'projetos') return this.toolProjetos();
    if (!this.isChatTerm(termId)) return Promise.resolve(fail('SO_CONVERSA', 'Esta ferramenta só funciona dentro de uma Conversa Simples da Bancada.'));
    if (kind === 'resumo') return Promise.resolve(this.toolResumo(args, termId));
    if (kind === 'github_estado') return this.toolGithubEstado(args);
    return Promise.resolve(fail('DESCONHECIDA', `ferramenta desconhecida: ${kind}`));
  }

  toolProjetos() {
    const list = visibleProjects(this.projects());
    if (!list.length) return Promise.resolve({ ok: true, text: 'A pessoa ainda não tem nenhum projeto na Bancada.' });
    let text = `Projetos da pessoa (${list.length}):\n` + list.map(projectLine).join('\n');
    if (text.length > 8000) text = text.slice(0, 7990) + '\n…';
    return Promise.resolve({ ok: true, text });
  }

  toolResumo(a, termId) {
    const texto = String(a.texto == null ? '' : a.texto);
    if (!texto.trim()) return fail('INVALID', 'O resumo veio vazio.');
    let r;
    try { r = this.memory.save({ chatId: termId, texto, vinculo: a.vinculo, pertinencia: a.pertinencia, assuntos: a.assuntos }); }
    catch (e) { return fail('INVALID', e.message); }
    // os que saíram pelo teto: a conversa deles (se ainda está na lista) perde o ponteiro
    for (const id of r.evicted) { if (this.store.getChat(id)) this.store.updateChat(id, { summary_id: null }); }
    const c = this.store.getChat(termId);
    const upd = { summary_id: r.file, last_at: this.now() };
    if (c && !c.title) { const t = titleFrom(String(texto).split('\n')[0]); if (t) upd.title = t; }
    this.store.updateChat(termId, upd);
    this.notify('chats:changed', {});
    return { ok: true, text: `Resumo guardado (${r.file}). Guardamos no máximo ${this.memory.max}.` };
  }

  async toolGithubEstado(a) {
    const p = resolveProject(this.projects(), a.projeto);
    if (!p) return fail('PROJETO', 'Não achei esse projeto. Use mcp__bancada__projetos para ver os nomes.');
    if (!this.ghub) return fail('SEM_GH', 'O GitHub não está disponível.');
    const s = await this.ghub.estado(p.id, {});
    if (!s || s.ok === false) return fail('GH', (s && s.message) || 'Não consegui ver o estado.');
    const parts = [`${p.name}: ${s.label || s.kind || 'sem estado'}${s.detail ? ' — ' + s.detail : ''}`];
    if (s.changed != null) parts.push(`mudanças locais: ${s.changed}`);
    if (s.ahead) parts.push(`a enviar: ${s.ahead}`);
    if (s.behind) parts.push(`novidades na nuvem: ${s.behind}`);
    parts.push(`pode guardar: ${s.canGuardar ? 'sim' : 'não'} · pode mandar: ${s.canMandar ? 'sim' : 'não'}`);
    if (s.mensagemSugerida) parts.push(`mensagem sugerida: ${clean(s.mensagemSugerida, 200)}`);
    return { ok: true, text: parts.join('\n') };
  }

  // ---------- cartões de confirmação: o que o cartão mostra (nada é feito aqui) ----------
  // retorna { acao, args } para o cartão; lança Error (texto para o Claude) se o pedido não serve
  async card(kind, args, termId) {
    args = args && typeof args === 'object' ? args : {};
    if (!this.isChatTerm(termId)) throw new Error('Esta ferramenta só funciona dentro de uma Conversa Simples da Bancada.');
    if (kind === 'levar_para_projeto') {
      const p = resolveProject(this.projects(), args.projeto);
      if (!p) throw new Error('Não achei esse projeto. Use mcp__bancada__projetos para ver os nomes.');
      if (!(p.paths || [])[0]) throw new Error('Esse projeto não tem pasta na Bancada, então não dá para levar o contexto para lá.');
      return { acao: 'levar', args: { projeto: { id: p.id, nome: clean(p.name, 80), pasta: p.paths[0] }, pacote: scaffoldMod.normPacote(args.pacote) } };
    }
    if (kind === 'criar_projeto') {
      const nome = clean(args.nome_sugerido, 60);
      const level = this.getLevel();
      const raizes = (this.roots ? this.roots(level) : []).slice(0, 14).map((r, i) => ({ id: i, label: r.label, path: r.path, create: !!r.create }));
      if (!raizes.length) throw new Error('Não achei onde criar o projeto.');
      return { acao: 'criar', args: { nome_sugerido: nome || 'novo-projeto', pacote: scaffoldMod.normPacote(args.pacote), raizes: raizes.map(r => ({ id: r.id, label: r.label })), nivel: agent.normLevel(level), _raizes: raizes } };
    }
    if (kind === 'github_guardar' || kind === 'github_mandar') {
      const p = resolveProject(this.projects(), args.projeto);
      if (!p) throw new Error('Não achei esse projeto. Use mcp__bancada__projetos para ver os nomes.');
      if (!this.ghub) throw new Error('O GitHub não está disponível.');
      const base = { projeto: { id: p.id, nome: clean(p.name, 80) } };
      if (kind === 'github_mandar') return { acao: 'mandar', args: base };
      return { acao: 'guardar', args: { ...base, mensagem: clean(args.mensagem, 300) } };
    }
    throw new Error(`ferramenta desconhecida: ${kind}`);
  }

  // o clique: executa de verdade. payload vem da tela (Mac ou celular); remote=true bloqueia o git. Retorna { ok, text }.
  async confirm(card, payload, termId, { remote = false } = {}) {
    payload = payload && typeof payload === 'object' ? payload : {};
    if (payload.acao !== 'confirmar') return { ok: true, text: 'A pessoa não aceitou. Não insista; siga a conversa por aqui.' };
    if (!this.isChatTerm(termId)) return { ok: false, text: 'Esta conversa já não existe.' };
    if (GIT_ACTIONS.has(card.acao) && remote) throw Object.assign(new Error('Guardar e mandar para a nuvem só se confirma no computador.'), { code: 'LOCAL_ONLY' });
    if (card.acao === 'levar') return this.levar(card.args, termId);
    if (card.acao === 'criar') return this.criar(card, payload, termId);
    if (card.acao === 'guardar') {
      const msg = clean(payload.mensagem != null ? payload.mensagem : card.args.mensagem, 300);
      const r = await this.ghub.guardar(card.args.projeto.id, msg);
      return { ok: !!(r && r.ok), text: this.gitText('Guardar versão', r) };
    }
    if (card.acao === 'mandar') {
      const r = await this.ghub.mandar(card.args.projeto.id);
      return { ok: !!(r && r.ok), text: this.gitText('Mandar para a nuvem', r) };
    }
    return { ok: false, text: 'Ação desconhecida.' };
  }
  gitText(titulo, r) {
    if (!r) return `${titulo}: sem resposta.`;
    const extra = r.code === 'SEGREDO' && r.arquivos ? ` Arquivos que parecem segredos: ${r.arquivos.join(', ')}. Nada foi guardado.` : '';
    return `${titulo}: ${r.ok ? 'feito' : 'não deu'} — ${clean(r.message, 300)}${extra}`;
  }

  // levar: grava docs/CONTEXTO-<data>-<n>.md DENTRO do projeto (só depois do clique) e abre um terminal lá já sabendo do assunto
  async levar(args, termId) {
    const p = this.store.getProject(args.projeto.id);
    if (!p || p.deleted || !(p.paths || [])[0]) return { ok: false, text: 'O projeto não existe mais ou não tem pasta.' };
    let root; try { root = fs.realpathSync(p.paths[0]); } catch { return { ok: false, text: 'A pasta do projeto não existe mais.' }; }
    const docs = path.join(root, 'docs');
    try { fs.mkdirSync(docs, { recursive: true }); } catch (e) { return { ok: false, text: 'Não consegui criar a pasta docs do projeto.' }; }
    let realDocs; try { realDocs = fs.realpathSync(docs); } catch { return { ok: false, text: 'Não consegui abrir a pasta docs do projeto.' }; }
    if (path.dirname(realDocs) !== root) return { ok: false, text: 'A pasta docs do projeto aponta para fora dele: não gravei nada.' };
    const day = new Date(this.now()); const stamp = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    let name = null; const body = scaffoldMod.renderContexto(args.pacote, { titulo: p.name, data: day });
    for (let n = 1; n < 100 && !name; n++) {
      const f = `CONTEXTO-${stamp}-${n}.md`;
      try { fs.writeFileSync(path.join(realDocs, f), body, { flag: 'wx', mode: 0o644 }); name = f; } catch (e) { if (e.code !== 'EEXIST') return { ok: false, text: 'Não consegui gravar o contexto no projeto.' }; }
    }
    if (!name) return { ok: false, text: 'Já há contextos demais nesse projeto hoje.' };
    this.store.updateChat(termId, { levada_para: clean(p.name, 80) });
    const termIdNew = this.openWithContext(p.id, this.contextText({ arquivo: `docs/${name}`, pacote: args.pacote }), termId);
    this.notify('chats:changed', {});
    return { ok: true, text: `Pronto: o contexto foi para ${p.name} (docs/${name}) e abri um terminal lá. A pessoa continua por lá.`, terminal: termIdNew };
  }

  // criar projeto: pasta no padrão, registro na Bancada, resumo sai do backup, terminal abre lá
  async criar(card, payload, termId) {
    const raizes = card.args._raizes || [];
    const idx = Number.isInteger(payload.raiz) ? payload.raiz : 0;
    const raiz = raizes[idx];
    if (!raiz) return { ok: false, text: 'A pasta escolhida não é uma das opções do cartão. Nada foi criado.' };
    const nome = payload.nome != null ? String(payload.nome) : card.args.nome_sugerido;
    const resumo = this.memory.get(termId);
    const pacote = { ...card.args.pacote, resumo: card.args.pacote.resumo || (resumo ? resumo.texto : '') };
    const r = await this.scaffold({ name: nome, root: raiz.path, pacote, level: this.getLevel(), createRoot: !!raiz.create });
    if (!r.ok) return { ok: false, text: `Não criei o projeto: ${r.message}`, retry: r.code === 'NOME' || r.code === 'JA_EXISTE' };
    let proj;
    try { proj = this.store.createProject({ name: r.name, kind: 'software', paths: [r.dir], status: 'focus' }); }
    catch { proj = this.store.createProject({ name: r.name, kind: 'software', paths: [r.dir], status: 'shelf' }); }
    this.memory.remove(termId);            // virou projeto: sai do backup (o texto foi para docs/CONTEXTO.md)
    this.store.updateChat(termId, { levada_para: clean(r.name, 80), summary_id: null });
    this.notify('data:changed', { kind: 'project', project_id: proj.id });
    this.brief.schedule();
    const termIdNew = this.openWithContext(proj.id, this.contextText({ arquivo: 'docs/CONTEXTO.md', pacote }), termId);
    this.notify('chats:changed', {});
    return { ok: true, text: `Pronto: criei o projeto "${r.name}" em ${r.dir}${r.git ? '' : ' (sem o histórico de versões: o git não abriu)'}, com o contexto em docs/CONTEXTO.md, e abri um terminal lá. A pessoa continua por lá.`, terminal: termIdNew };
  }

  contextText({ arquivo, pacote }) {
    const p = scaffoldMod.normPacote(pacote);
    const lines = ['Esta sessão veio de uma Conversa Simples da Bancada.', `Leia primeiro ${arquivo}: ele traz o objetivo, as decisões, as perguntas em aberto e o próximo passo.`];
    if (p.objetivo) lines.push(`Objetivo: ${p.objetivo.slice(0, 500)}`);
    if (p.proximo_passo) lines.push(`Próximo passo combinado: ${p.proximo_passo.slice(0, 300)}`);
    lines.push('Cumprimente em uma frase, diga o que entendeu e espere o pedido.');
    return lines.join('\n');
  }

  // v0.9 merge: trocar por writeOpeningContext(termId, texto) (o outro agente cria a função + o hook SessionStart).
  // Por enquanto o texto vai no prompt de sistema do terminal novo (engines.launchSpec: openingContext), sem Enter e sem
  // começar a trabalhar sozinho. Cria o terminal do projeto e avisa a tela para abri-lo.
  openWithContext(projectId, texto, fromTermId = null) {
    const from = fromTermId ? this.store.getChat(fromTermId) : null;
    const id = this.newId();
    const engine = from ? from.engine : 'claude';
    this.store.saveTerminal({ id, project_id: projectId, name: engine === 'agy' ? 'google' : engine, cwd: null, startup: this.engineToken(engine) });
    if (this.pendingContext.size >= 20) this.pendingContext.clear();
    this.pendingContext.set(id, String(texto).slice(0, 4000));
    this.notify('chat:open', { projectId, termId: id });
    return id;
  }
  takeContext(termId) { const t = this.pendingContext.get(termId) || null; this.pendingContext.delete(termId); return t; }
}

module.exports = { Chats, encodeCwd, firstUserText, titleFrom, defaultRoots, MAX_LIST, ASK_SUMMARY_TEXT, GIT_ACTIONS, UUID_RE };
