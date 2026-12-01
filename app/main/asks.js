// Cartões de pergunta (BP-2026-11-06-002 E1): recebe os pedidos do servidor MCP da Bancada (mcp-server.js), mostra na
// tela e devolve a resposta. Ponte por arquivos numa pasta 0700 (asks/ → answers/), igual aos hooks: sem porta.
// "Adiar" numa lista vira pendência do projeto (item type 'pending'), sem aviso — decisão de projeto (06/11).
// Memória: no máximo MAX_OPEN cartões abertos; arquivo de pedido > 64 KB é recusado.
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_OPEN = 20;
const MAX_FILE = 64 * 1024;
const SCAN_MS = 1500;
const NAME_RE = /^([A-Za-z0-9_-]{1,80})\.(\d{1,10})-(\d{1,6})\.json$/;
const DEFAULT_OPTS = ['Já fiz', 'Adiar', 'Fazer agora'];
const ADIAR_RE = /^adiar\b/i;
// v0.9 conversa: ferramentas novas do mcp-server
const QUICK_KINDS = new Set(['projetos', 'resumo', 'github_estado']);
const CARD_KINDS = new Set(['levar_para_projeto', 'criar_projeto', 'github_guardar', 'github_mandar']);
const RETOMAR_KINDS = new Set(['decisao', 'lembrete']);   // v1.0 retomar: viram propostas em approvals.js (D-1), montadas por retomar.js
const ORQ_KINDS = new Set(['dividir']);   // v1.0 orq: cartão da Tarefa dividida, atendido por orq.js

const clip = (s, n) => String(s == null ? '' : s).replace(/\s+$/g, '').slice(0, n);
const line = (s, n) => clip(String(s == null ? '' : s).replace(/[\r\n]+/g, ' '), n);

function normLista(a) {
  const itens = (Array.isArray(a.itens) ? a.itens : []).slice(0, 30)
    .map(i => typeof i === 'string' ? { texto: line(i, 400), detalhe: '' } : { texto: line(i && i.texto, 400), detalhe: line(i && i.detalhe, 600) })
    .filter(i => i.texto);
  if (!itens.length) throw new Error('lista sem itens');
  let opcoes = Array.isArray(a.opcoes) ? a.opcoes.map(o => line(o, 30)).filter(Boolean).slice(0, 4) : [];
  if (opcoes.length < 2) opcoes = DEFAULT_OPTS.slice();
  return { titulo: line(a.titulo, 200) || 'Marque cada item', itens, opcoes };
}

function normPerguntar(a) {
  const pergunta = clip(a.pergunta, 600).trim();
  if (!pergunta) throw new Error('pergunta vazia');
  const opcoes = (Array.isArray(a.opcoes) ? a.opcoes : []).slice(0, 6)
    .map(o => typeof o === 'string' ? { rotulo: line(o, 80), descricao: '' } : { rotulo: line(o && o.rotulo, 80), descricao: line(o && o.descricao, 240) })
    .filter(o => o.rotulo);
  return { pergunta, opcoes, multipla: !!a.multipla && opcoes.length > 1, texto_livre: a.texto_livre !== false || !opcoes.length,
    etapa: line(a.etapa, 40), resumo: clip(a.resumo, 1500) };
}

function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  fs.renameSync(tmp, file);
}

class AskBroker {
  // store: db da Bancada · paste(termId, text): cola no terminal (conversa morreu) · execPath: binário que roda o servidor
  constructor({ dir, store, onChange, paste, onItems, chat = null, retomar = null, approvals = null, orq = null, execPath = process.execPath, serverSrc = path.join(__dirname, 'mcp-server.js') }) {
    this.retomar = retomar;   // v1.0 retomar: monta as propostas decisao/lembrete (retomar.js → approvals.js)
    this.approvals = approvals;   // v1.0 perm: propostas da IA (approvals.js); sem ele 'adicionar' é recusado (nunca grava sem cartão)
    this.orq = orq;   // v1.0 orq: serviço do cartão dividir (orq.js)
    this.chat = chat;   // v0.9 conversa: serviço do agente central (chat.js); sem ele as ferramentas novas respondem que não estão disponíveis
    this.dir = dir; this.store = store; this.onChange = onChange || (() => {}); this.paste = paste || (() => {}); this.onItems = onItems || (() => {});
    this.execPath = execPath; this.serverSrc = serverSrc;
    this.asksDir = path.join(dir, 'asks'); this.answersDir = path.join(dir, 'answers'); this.cfgDir = path.join(dir, 'cfg');
    this.serverFile = path.join(dir, 'bancada-mcp.js');
    this.open = new Map();      // nome do arquivo -> { id, term, project, kind, args, at, pid, orphan }
    this.seen = new Set();      // já tratados (recusados, respondidos): não reler até o servidor apagar o arquivo
    this.watcher = null; this.timer = null;
  }

  setup() {
    for (const d of [this.dir, this.asksDir, this.answersDir, this.cfgDir]) { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); try { fs.chmodSync(d, 0o700); } catch {} }
    // o servidor sai de dentro do app (asar) para uma pasta comum: o modo node do Electron roda arquivo comum sem surpresa
    fs.writeFileSync(this.serverFile, fs.readFileSync(this.serverSrc), { mode: 0o600 });
    // pedidos de uma abertura anterior não valem mais (as conversas que esperavam por eles já recebem erro)
    for (const d of [this.asksDir, this.answersDir]) for (const f of fs.readdirSync(d)) { try { fs.unlinkSync(path.join(d, f)); } catch {} }
    return this;
  }

  // config MCP de UM terminal (o id do terminal vai no env do servidor; o Claude não precisa repassar o dele)
  configFor(termId, projectId) {
    const file = path.join(this.cfgDir, `${termId}.json`);
    // timeout: o cartão pode esperar o dia todo (v0.6: o tempo-sem-sinal de 30 min derrubava a pergunta)
    const cfg = { mcpServers: { bancada: { type: 'stdio', command: this.execPath, args: [this.serverFile], timeout: 86400000,
      env: { ELECTRON_RUN_AS_NODE: '1', BANCADA_ASK_DIR: this.dir, BANCADA_TERM_ID: String(termId), BANCADA_PROJECT: String(projectId || '') } } } };
    writeAtomic(file, JSON.stringify(cfg, null, 1));
    return file;
  }

  start() {
    try { this.watcher = fs.watch(this.asksDir, () => this.scan()); this.watcher.on('error', () => {}); } catch {}
    this.timer = setInterval(() => this.scan(), SCAN_MS);   // reserva (fs.watch pode perder evento) + checa conversa viva
    this.scan();
  }
  stop() { if (this.watcher) this.watcher.close(); clearInterval(this.timer); this.watcher = null; this.timer = null; }

  scan() {
    let files; try { files = fs.readdirSync(this.asksDir); } catch { return; }
    let changed = false;
    const present = new Set(files);
    for (const [name, a] of this.open) if (!present.has(name)) { this.open.delete(name); changed = true; }   // cancelado (Esc)
    for (const name of files) {
      if (this.open.has(name) || this.seen.has(name) || !NAME_RE.test(name)) continue;
      const r = this.load(name);
      if (r && r !== 'quick') { this.open.set(name, r); changed = true; } else this.seen.add(name);
    }
    for (const a of this.open.values()) {
      const orphan = !pidAlive(a.pid);
      if (orphan !== a.orphan) { a.orphan = orphan; changed = true; }
    }
    for (const name of this.seen) if (!present.has(name)) this.seen.delete(name);   // servidor apagou: esquece
    if (changed) this.onChange(this.list());
  }

  load(name) {
    const file = path.join(this.asksDir, name);
    let raw;
    try { const st = fs.statSync(file); if (!st.isFile() || st.size > MAX_FILE) return null; raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    const m = NAME_RE.exec(name);
    if (!raw || raw.term !== m[1] || Number(raw.pid) !== Number(m[2])) return null;
    const row = this.store.getTerminal(raw.term);
    const project = row ? row.project_id : (this.store.getProject(String(raw.project || '')) ? String(raw.project) : null);
    const base = { id: name, term: raw.term, project, pid: Number(raw.pid), at: Date.now(), orphan: false };
    try {
      if (raw.kind === 'pendencias') { this.write(name, this.pendencias(project, raw.args || {}, raw.term)); return 'quick'; }
      if (this.open.size >= MAX_OPEN) { this.write(name, { ok: false, text: 'Há cartões demais abertos na Bancada. Espere o usuário responder os outros.' }); return 'quick'; }
      // v0.9 conversa: ferramentas do agente central (sem cartão: respondem na hora; com cartão: só agem depois do clique)
      if (RETOMAR_KINDS.has(raw.kind)) return this.loadRetomar(name, raw, base);   // v1.0 retomar
      if (ORQ_KINDS.has(raw.kind)) return this.loadOrq(name, raw, base);   // v1.0 orq
      if (QUICK_KINDS.has(raw.kind) || CARD_KINDS.has(raw.kind)) return this.loadChat(name, raw, base);
      if (raw.kind === 'lista') return { ...base, kind: 'lista', args: normLista(raw.args || {}) };
      if (raw.kind === 'perguntar') return { ...base, kind: 'perguntar', args: normPerguntar(raw.args || {}) };
    } catch (e) { this.write(name, { ok: false, text: `Pedido inválido: ${e.message}` }); return 'quick'; }
    return null;
  }

  // v0.9 conversa: tudo é assíncrono aqui (olhar o GitHub, montar o cartão). Retorna 'quick' (já tratado: o resultado entra
  // depois, como resposta ou como cartão aberto). O arquivo do pedido pode sumir enquanto isso (Claude cancelou): confere.
  loadChat(name, raw, base) {
    const alive = () => fs.existsSync(path.join(this.asksDir, name));
    const err = (e) => { if (alive()) this.write(name, { ok: false, text: String((e && e.message) || e).slice(0, 600) }); };
    if (!this.chat) { this.write(name, { ok: false, text: 'As ferramentas do agente central não estão disponíveis nesta Bancada.' }); return 'quick'; }
    if (QUICK_KINDS.has(raw.kind)) {
      Promise.resolve().then(() => this.chat.tool(raw.kind, raw.args || {}, raw.term)).then((r) => { if (alive()) this.write(name, { ok: !!(r && r.ok), text: String((r && r.text) || (r && r.message) || '') }); }, err);
      return 'quick';
    }
    if (this.open.size >= MAX_OPEN) { this.write(name, { ok: false, text: 'Há cartões demais abertos na Bancada. Espere o usuário responder os outros.' }); return 'quick'; }
    Promise.resolve().then(() => this.chat.card(raw.kind, raw.args || {}, raw.term)).then((c) => {
      if (!alive()) return;
      const { _raizes, ...pub } = c.args;
      this.open.set(name, { ...base, at: Date.now(), kind: 'acao', acao: c.acao, args: pub, card: c, busy: false });
      this.onChange(this.list());
    }, err);
    return 'quick';
  }

  // v1.0 retomar (D-1): decisão e lembrete propostos pela IA viram PROPOSTAS no módulo comum (approvals.js): o cartão é o "Guardar isto
  // para as próximas conversas?" e só o clique grava. Responde na hora (como as pendências): o Claude não fica esperando.
  loadRetomar(name, raw, base) {
    if (!this.retomar) { this.write(name, { ok: false, text: 'Decisões e lembretes não estão disponíveis nesta Bancada.' }); return 'quick'; }
    try { this.write(name, { ok: true, text: this.retomar.proporIA(raw.kind, raw.args || {}, { project: base.project, term: raw.term }) }); }
    catch (e) { this.write(name, { ok: false, text: String((e && e.message) || e).slice(0, 600) }); }
    return 'quick';
  }
  // v1.0 orq: a divisão proposta pela IA vira um cartão; só o clique cria as tarefas (orq.confirm). Síncrono.
  loadOrq(name, raw, base) {
    if (!this.orq) { this.write(name, { ok: false, text: 'Dividir tarefa não está disponível nesta Bancada.' }); return 'quick'; }
    if (this.open.size >= MAX_OPEN) { this.write(name, { ok: false, text: 'Há cartões demais abertos na Bancada. Espere o usuário responder os outros.' }); return 'quick'; }
    let c;
    try { c = this.orq.card(raw.kind, raw.args || {}, { project: base.project, term: raw.term }); }
    catch (e) { this.write(name, { ok: false, text: String((e && e.message) || e).slice(0, 600) }); return 'quick'; }
    return { ...base, at: Date.now(), kind: 'acao', acao: c.acao, args: c.args, card: c, busy: false };
  }

  write(name, ans) { writeAtomic(path.join(this.answersDir, name), JSON.stringify(ans)); }

  list() { return [...this.open.values()].map(({ pid, card, busy, ...a }) => a); }

  // resposta vinda da tela (Mac ou celular). Retorna o texto que o Claude recebe.
  // remote=true (celular, e o canal asks:answer em geral): cartões de git (guardar/mandar) são recusados; só o computador confirma
  answer(id, payload, { remote = true } = {}) {
    const a = this.open.get(String(id));
    if (!a) { const e = new Error('esse cartão já foi respondido ou fechado'); e.code = 'GONE'; throw e; }
    if (a.kind === 'acao') return this.answerAcao(a, payload || {}, remote);
    const text = a.kind === 'lista' ? this.answerLista(a, payload || {}) : answerPerguntar(a, payload || {});
    this.finish(a, text);
    return { text };
  }

  // v0.9 conversa: o clique no cartão. Só aqui a ação acontece. Retorna Promise<{text}>
  async answerAcao(a, payload, remote) {
    if (a.busy) { const e = new Error('esse cartão já está sendo atendido'); e.code = 'BUSY'; throw e; }
    a.busy = true;
    let r;
    const svc = a.card && a.card.svc === 'orq' ? this.orq : this.chat;   // v1.0 orq: criar tarefas só pelo computador (orq.confirm recusa o celular)
    try { r = await svc.confirm(a.card, payload, a.term, { remote }); }
    catch (e) { a.busy = false; throw e; }            // ex.: LOCAL_ONLY — o cartão continua aberto
    // recusa e erro de nome/pasta voltam para a tela corrigir; o resto fecha o cartão
    if (r && r.retry) { a.busy = false; const e = new Error(r.text); e.code = 'RETRY'; throw e; }
    try { this.finish(a, String(r.text || '')); } catch (e) { if (e.code !== 'NO_CLAUDE') throw e; }   // a ação já foi feita
    return { text: String(r.text || ''), ok: !!r.ok };
  }

  dismiss(id) {
    const a = this.open.get(String(id)); if (!a) return false;
    this.finish(a, 'O usuário fechou o cartão sem responder. Não insista; siga ou pergunte por texto se for indispensável.');
    return true;
  }

  finish(a, text) {
    this.open.delete(a.id); this.seen.add(a.id);
    if (a.orphan || !pidAlive(a.pid)) {
      // a conversa que perguntou já acabou: a resposta vai como mensagem no terminal
      try { fs.unlinkSync(path.join(this.asksDir, a.id)); } catch {}
      const sent = this.paste(a.term, text.replace(/\n/g, ' · '));
      this.onChange(this.list());
      if (!sent) { const e = new Error('A conversa que perguntou acabou e o terminal não está mais no Claude: a resposta não foi enviada (por segurança, nada é colado num shell).'); e.code = 'NO_CLAUDE'; throw e; }
      return;
    }
    this.write(a.id, { ok: true, text });
    this.onChange(this.list());
  }

  answerLista(a, p) {
    const { titulo, itens, opcoes } = a.args;
    const esc = Array.isArray(p.escolhas) ? p.escolhas : [];
    const lines = [`Respostas do usuário — ${titulo}:`];
    const adiados = [];
    itens.forEach((it, i) => {
      const e = esc[i] || {};
      const k = Number.isInteger(e.opcao) && e.opcao >= 0 && e.opcao < opcoes.length ? e.opcao : null;
      const nota = line(e.nota, 400);
      lines.push(`${i + 1}. [${k == null ? 'sem resposta' : opcoes[k]}] ${it.texto}${nota ? ` (nota: ${nota})` : ''}`);
      if (k != null && ADIAR_RE.test(opcoes[k])) adiados.push(it.texto + (it.detalhe ? ` — ${it.detalhe}` : '') + (nota ? ` (nota: ${nota})` : ''));
    });
    const geral = line(p.nota, 600);
    if (geral) lines.push(`Comentário geral: ${geral}`);
    if (adiados.length) {
      const n = a.project ? this.addPending(a.project, adiados) : 0;
      lines.push(n ? `→ ${n} item(ns) adiado(s) guardado(s) nas pendências do projeto.` : '→ Itens adiados já estavam nas pendências.');
    }
    return lines.join('\n');
  }

  activePending(project) {
    return this.store.listItems(project).filter(i => i.type === 'pending' && i.state === 'active');
  }

  addPending(project, texts) {
    const have = new Set(this.activePending(project).map(i => i.text.trim().toLowerCase()));
    let n = 0;
    for (const t of texts) {
      const k = t.trim().toLowerCase(); if (!k || have.has(k)) continue;
      this.store.createItem({ project_id: project, text: t.trim(), type: 'pending', src: 'user' }); have.add(k); n++;   // "Adiar": a pessoa escolheu no cartão
    }
    if (n) this.onItems(project);
    return n;
  }

  pendencias(project, args, term = null) {
    if (!project) return { ok: false, text: 'Este terminal não pertence a um projeto da Bancada.' };
    const acao = String(args.acao || 'listar');
    const itens = (Array.isArray(args.itens) ? args.itens : []).slice(0, 30).map(x => line(x, 600)).filter(Boolean);
    const cur = this.activePending(project);
    const fmt = (list) => list.length ? list.map((i, k) => `#${k + 1} ${i.text}`).join('\n') : '(nenhuma pendência)';
    if (acao === 'listar') return { ok: true, text: `Pendências do projeto (${cur.length}):\n${fmt(cur)}` };
    // v1.0 perm (F-006 = A, D-1): o que a IA escreve NÃO entra na lista (nem no contexto das próximas conversas) sem a pessoa
    // aprovar o cartão "Guardar isto para as próximas conversas?". Aqui só nasce a proposta.
    if (acao === 'adicionar') {
      if (!this.approvals) return { ok: false, text: 'A Bancada não está pronta para guardar pendências agora.' };
      let n = 0, dup = 0, full = false;
      for (const t of itens) {
        try { const r = this.approvals.propose({ type: 'pendencia', project_id: project, term_id: term, text: t }); if (r.dup) dup++; else n++; }
        catch (e) { if (e.code === 'TOO_MANY') { full = true; break; } }
      }
      return { ok: true, text: `${n} pendência(s) PROPOSTA(S): aparecem num cartão para o usuário guardar, editar ou descartar. Elas ainda NÃO estão na lista; não diga que foram guardadas.${dup ? ` ${dup} já esperava(m) aprovação.` : ''}${full ? ' Há propostas demais esperando o usuário: pare de propor.' : ''}` };
    }
    if (acao === 'concluir' || acao === 'remover') {
      const hit = new Set();
      for (const x of itens) {
        const m = /^#?(\d{1,3})$/.exec(x.trim());
        const it = m ? cur[Number(m[1]) - 1] : cur.find(i => i.text.trim().toLowerCase() === x.trim().toLowerCase());
        if (it) hit.add(it);
      }
      for (const it of hit) this.store.updateItem(it.id, acao === 'concluir' ? { state: 'done' } : { deleted: true });
      if (hit.size) this.onItems(project);
      return { ok: true, text: `${hit.size} pendência(s) ${acao === 'concluir' ? 'concluída(s)' : 'removida(s)'}.${hit.size < itens.length ? ' Algumas não foram achadas: use o número (#) de "listar".' : ''}` };
    }
    return { ok: false, text: `ação desconhecida: ${acao}` };
  }
}

function answerPerguntar(a, p) {
  const { opcoes, multipla } = a.args;
  const texto = clip(p.texto, 4000).trim();
  if (p.acao === 'pular') return `PULOU${texto ? ` — comentou: ${texto}` : ''}`;
  if (p.acao === 'chega') return `CHEGA — o usuário quer parar as perguntas e ver o resumo final para confirmar.${texto ? ` Comentou: ${texto}` : ''}`;
  let idx = (Array.isArray(p.escolhas) ? p.escolhas : []).filter(k => Number.isInteger(k) && k >= 0 && k < opcoes.length);
  idx = [...new Set(idx)]; if (!multipla) idx = idx.slice(0, 1);
  const parts = [];
  if (idx.length) parts.push(`Resposta: ${idx.map(k => opcoes[k].rotulo).join('; ')}`);
  if (texto) parts.push(`${idx.length ? 'E escreveu' : 'Resposta (texto)'}: ${texto}`);
  return parts.length ? parts.join('\n') : 'O usuário confirmou sem escolher nada nem escrever.';
}

module.exports = { AskBroker, normLista, normPerguntar, answerPerguntar, DEFAULT_OPTS };
