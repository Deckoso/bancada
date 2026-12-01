// Aprovações (v1.0 perm, E3/T3.1): "proposta -> cartão -> aprovado". Infraestrutura GENÉRICA para tudo o que a IA quer
// GUARDAR para as próximas conversas (pendência, decisão, nota, onde parei...). Regra D-1 (pentest 30/11, F-006 = A):
// texto escrito pela IA NUNCA entra sozinho no que a Bancada entrega ao Claude (contexto de abertura, DECISOES.md...);
// ele nasce como PROPOSTA, a pessoa vê o cartão "Guardar isto para as próximas conversas?" e escolhe Guardar, Editar ou
// Descartar. Só depois do "aprovado" o handler do tipo grava de verdade.
//
// ---------------------------------------------------------------------------------------------------------------------
// API (processo principal) — quem usa: asks.js (pendências), summarizer/opening-context (onde parei), e as frentes
// "retomar" (decisões, onde parei, lembretes) e "orq" (dividir tarefa), que só precisam chamar propose() e register().
//
//   const ap = new Approvals({ store, onChange, onItems, now })
//     store    db da Bancada (usa store.db, store.createItem, store.listItems, store.getProject)
//     onChange (lista de propostas abertas) => void   // a tela e o celular redesenham
//     onItems  (projectId) => void                    // um item novo nasceu: avisa a tela do projeto
//
//   ap.register(tipo, { apply(prop, ctx) => any, titulo?, aviso? })
//     Define o que acontece quando uma proposta DESTE TIPO é aprovada. `prop` = a proposta (com o texto já final, editado
//     ou não); `ctx` = { store, onItems, edited }. O que apply devolver vai em `result` da proposta. Se lançar erro, a
//     proposta continua "proposto" (nada é perdido) e o erro volta para quem aprovou.
//     Tipos de fábrica: 'pendencia' (cria item 'pending'), 'decisao' e 'nota' (cria item 'note'; 'nota' com
//     payload.campo = 'where_stopped' | 'next_step' grava no projeto com origem 'approved').
//     Outra frente troca o comportamento chamando register() de novo com o MESMO tipo (vale a última), ou cria tipos
//     novos (ex.: 'lembrete'): [a-z_]{1,20}.
//
//   ap.propose({ type, project_id, term_id?, text, detail?, payload?, source? }) => { id, state, dup }
//     Cria a proposta (estado 'proposto') e avisa a tela. NÃO grava nada fora da tabela de propostas.
//     - text (até 600) e detail (até 1200) passam pela mesma limpeza do contexto de abertura (sem controle/invisíveis);
//     - igual a uma proposta aberta do mesmo projeto e tipo => dup:true (devolve a existente, não cria outra);
//     - teto de 30 abertas por projeto: passou disso, recusa (code 'TOO_MANY'), para a IA não inundar a tela;
//     - payload: objeto pequeno (JSON até 2 KB) que só o handler do tipo lê;
//     - source: 'ia' (padrão) ou 'bancada' (a própria Bancada propôs, ex.: o resumo local).
//
//     once:true (opcional) => também não propõe de novo o que já foi decidido (aprovado ou descartado) com o mesmo texto:
//     para propostas AUTOMÁTICAS da Bancada (senão o que a pessoa descartou voltaria a cada abertura).
//
//   ap.list({ project_id?, state = 'proposto', type?, limit = 100 }) => propostas (mais antigas primeiro)
//   ap.get(id)
//   ap.approve(id, { text?, detail? }) => { id, state:'aprovado', edited, result }
//     Guardar (sem text) ou Editar+Guardar (com text). Erro 'GONE' se já foi decidida. Só aprova uma vez.
//   ap.discard(id) => { id, state:'descartado' }
//   ap.sweep()                   // limpeza: decididas há > 30 dias e propostas há > 30 dias saem (chamado ao abrir o app)
//
//   Estados: 'proposto' | 'aprovado' | 'descartado'. Tipos: 'pendencia' | 'decisao' | 'nota' (+ os registrados).
//   Tela: window.ApprovalsUI (renderer/approvals-ui.js) e canais approvals:list | approvals:approve | approvals:discard
//   | approvals:changed (index.js; REMOTE_OK no celular: o texto que vale é o que a pessoa viu e aprovou no cartão).
// ---------------------------------------------------------------------------------------------------------------------
// Segurança/memória: texto limpo e curto; no máximo 30 abertas por projeto; linhas decididas somem em 30 dias.
'use strict';
const crypto = require('crypto');
const { cleanContext } = require('./opening-context');

const STATES = ['proposto', 'aprovado', 'descartado'];
const BASE_TYPES = ['pendencia', 'decisao', 'nota'];
const TYPE_RE = /^[a-z_]{1,20}$/;
const ID_RE = /^[a-z][0-9a-f]{12}$/;
const MAX_TEXT = 600;
const MAX_DETAIL = 1200;
const MAX_OPEN_PER_PROJECT = 30;
const MAX_PAYLOAD = 2048;
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const FIELDS = new Set(['where_stopped', 'next_step']);

function err(msg, code) { const e = new Error(msg); e.code = code; return e; }
const oneLine = (s, n) => cleanContext(String(s == null ? '' : s).replace(/\s*\n+\s*/g, ' '), n);

function rowOut(r) {
  if (!r) return null;
  let payload = null; try { payload = r.payload ? JSON.parse(r.payload) : null; } catch {}
  let result = null; try { result = r.result ? JSON.parse(r.result) : null; } catch {}
  return { id: r.id, type: r.type, project_id: r.project_id, term_id: r.term_id || null, text: r.text, detail: r.detail || '', payload, state: r.state,
    source: r.source, edited: !!r.edited, created_at: r.created_at, decided_at: r.decided_at || null, result };
}

class Approvals {
  constructor({ store, onChange = () => {}, onItems = () => {}, now = Date.now }) {
    this.store = store; this.onChange = onChange; this.onItems = onItems; this.now = now;
    this.handlers = new Map(); this.deb = null;
    this.register('pendencia', { apply: (p, c) => applyPendencia(p, c) });
    this.register('decisao', { apply: (p, c) => applyNote(p, c, 'Decisão: ') });
    this.register('nota', { apply: (p, c) => applyNota(p, c) });
    this.register('pendencia_antiga', { apply: (p, c) => applyPendenciaAntiga(p, c) });
  }

  register(type, def) {
    if (!TYPE_RE.test(String(type))) throw err('tipo inválido', 'INVALID');
    if (!def || typeof def.apply !== 'function') throw err('apply obrigatório', 'INVALID');
    this.handlers.set(type, def);
    return this;
  }
  types() { return [...this.handlers.keys()]; }

  propose({ type, project_id, term_id = null, text, detail = '', payload = null, source = 'ia', once = false } = {}) {
    if (!this.handlers.has(type)) throw err(`tipo desconhecido: ${type}`, 'INVALID');
    if (!project_id || !this.store.getProject(String(project_id))) throw err('projeto desconhecido', 'INVALID');
    const t = oneLine(text, MAX_TEXT);
    if (!t) throw err('texto vazio', 'INVALID');
    const d = cleanContext(detail, MAX_DETAIL);
    let pj = null;
    if (payload != null) { try { pj = JSON.stringify(payload); } catch { throw err('payload inválido', 'INVALID'); } if (pj.length > MAX_PAYLOAD) throw err('payload grande demais', 'INVALID'); }
    const src = source === 'bancada' ? 'bancada' : 'ia';
    const db = this.store.db;
    const same = db.prepare("SELECT id FROM approvals WHERE project_id=? AND type=? AND state='proposto' AND lower(text)=lower(?) AND coalesce(payload,'')=coalesce(?,'')").get(String(project_id), type, t, pj);
    if (same) return { id: same.id, state: 'proposto', dup: true };
    if (once) {
      const past = db.prepare("SELECT id,state FROM approvals WHERE project_id=? AND type=? AND state<>'proposto' AND lower(text)=lower(?) AND coalesce(payload,'')=coalesce(?,'')").get(String(project_id), type, t, pj);
      if (past) return { id: past.id, state: past.state, dup: true };
    }
    const open = db.prepare("SELECT COUNT(*) n FROM approvals WHERE project_id=? AND state='proposto'").get(String(project_id)).n;
    if (open >= MAX_OPEN_PER_PROJECT) throw err('Há propostas demais esperando a pessoa decidir neste projeto.', 'TOO_MANY');
    const id = 'a' + crypto.randomBytes(6).toString('hex');
    db.prepare('INSERT INTO approvals (id,type,project_id,term_id,text,detail,payload,state,source,edited,created_at) VALUES (?,?,?,?,?,?,?,?,?,0,?)')
      .run(id, type, String(project_id), term_id ? String(term_id).slice(0, 80) : null, t, d, pj, 'proposto', src, this.now());
    this.touch();
    return { id, state: 'proposto', dup: false };
  }

  get(id) { return rowOut(this.store.db.prepare('SELECT * FROM approvals WHERE id=?').get(String(id))); }

  list({ project_id = null, state = 'proposto', type = null, limit = 100 } = {}) {
    if (!STATES.includes(state)) return [];
    const where = ['state=?']; const args = [state];
    if (project_id) { where.push('project_id=?'); args.push(String(project_id)); }
    if (type) { where.push('type=?'); args.push(String(type)); }
    const n = Math.max(1, Math.min(500, Number(limit) || 100));
    return this.store.db.prepare(`SELECT * FROM approvals WHERE ${where.join(' AND ')} ORDER BY created_at, id LIMIT ${n}`).all(...args).map(rowOut);
  }

  approve(id, { text = null, detail = null } = {}) {
    if (!ID_RE.test(String(id))) throw err('proposta inválida', 'INVALID');
    const cur = this.get(id);
    if (!cur || cur.state !== 'proposto') throw err('essa proposta já foi decidida', 'GONE');
    const def = this.handlers.get(cur.type);
    if (!def) throw err(`tipo sem tratamento: ${cur.type}`, 'INVALID');
    const finalText = text != null ? oneLine(text, MAX_TEXT) : cur.text;
    if (!finalText) throw err('texto vazio', 'INVALID');
    const finalDetail = detail != null ? cleanContext(detail, MAX_DETAIL) : cur.detail;
    const edited = finalText !== cur.text || finalDetail !== cur.detail;
    // apply primeiro: se falhar, a proposta continua "proposto" e nada se perde
    const result = def.apply({ ...cur, text: finalText, detail: finalDetail }, { store: this.store, onItems: this.onItems, edited });
    this.store.db.prepare("UPDATE approvals SET state='aprovado', text=?, detail=?, edited=?, decided_at=?, result=? WHERE id=? AND state='proposto'")
      .run(finalText, finalDetail, edited ? 1 : 0, this.now(), result === undefined ? null : JSON.stringify(result), cur.id);
    this.touch();
    return { id: cur.id, state: 'aprovado', edited, result: result === undefined ? null : result };
  }

  discard(id) {
    if (!ID_RE.test(String(id))) throw err('proposta inválida', 'INVALID');
    const r = this.store.db.prepare("UPDATE approvals SET state='descartado', decided_at=? WHERE id=? AND state='proposto'").run(this.now(), String(id));
    if (!r.changes) throw err('essa proposta já foi decidida', 'GONE');
    this.touch();
    return { id: String(id), state: 'descartado' };
  }

  // v1.0.1: resolve de uma vez TODAS as pendências antigas abertas (a pessoa viu e confirmou; texto novo da IA continua um a um).
  // action: 'guardar' (aprova: a linha antiga vira "aprovada") | 'descartar'. Devolve { total, feitas, falhas }.
  decideAllOld(action) {
    if (action !== 'guardar' && action !== 'descartar') throw err('ação inválida', 'INVALID');
    const open = this.list({ type: 'pendencia_antiga', limit: 500 });
    let feitas = 0; let falhas = 0;
    for (const p of open) {
      try { if (action === 'guardar') this.approve(p.id); else this.discard(p.id); feitas++; } catch { falhas++; }
    }
    return { total: open.length, feitas, falhas };
  }

  sweep() {
    const lim = this.now() - KEEP_MS;
    const r = this.store.db.prepare('DELETE FROM approvals WHERE created_at < ?').run(lim);
    if (r.changes) this.touch();
    return r.changes;
  }

  // junta rajadas (a IA mandando várias de uma vez) em UM aviso à tela; um temporizador só
  touch() {
    if (this.deb) return;
    this.deb = setTimeout(() => { this.deb = null; try { this.onChange(this.list()); } catch {} }, 60);
    if (this.deb.unref) this.deb.unref();
  }
  stop() { clearTimeout(this.deb); this.deb = null; }
}

// ---- tratamentos de fábrica ----
function applyPendencia(p, { store, onItems }) {
  const have = new Set(store.listItems(p.project_id).filter(i => i.type === 'pending' && i.state === 'active').map(i => i.text.trim().toLowerCase()));
  const txt = p.detail ? `${p.text} — ${p.detail}` : p.text;
  if (have.has(txt.trim().toLowerCase())) return { item: null, dup: true };
  const it = store.createItem({ project_id: p.project_id, text: txt, type: 'pending', src: 'approved' });
  onItems(p.project_id);
  return { item: it.id };
}
// pendência anotada antes da 1.0 (sem origem): aprovar marca a MESMA linha como aprovada (não cria outra)
function applyPendenciaAntiga(p, { store, onItems }) {
  const id = p.payload && p.payload.item;
  const it = id ? store.getItem(String(id)) : null;
  if (!it || it.type !== 'pending' || it.deleted) throw err('essa pendência não existe mais', 'GONE');
  store.db.prepare("UPDATE items SET src='approved', text=? WHERE id=?").run(p.detail ? `${p.text} — ${p.detail}` : p.text, it.id);
  onItems(it.project_id);
  return { item: it.id };
}
// pendências sem origem (anotadas antes da 1.0, podem ter vindo da IA) viram cartões no terminal que abre (uma por item;
// a que já foi decidida não volta — once). Devolve quantas propôs.
function proposeLegacyPendings(approvals, store, projectId, termId = null) {
  let n = 0;
  let rows = [];
  try { rows = store.db.prepare("SELECT id,text FROM items WHERE project_id=? AND type='pending' AND state='active' AND deleted=0 AND src IS NULL ORDER BY created_at LIMIT 10").all(String(projectId)); } catch { return 0; }
  for (const r of rows) {
    try {
      for (const old of approvals.list({ project_id: projectId, type: 'pendencia_antiga' })) {
        if (old.payload && old.payload.item === r.id && old.term_id !== termId) { try { approvals.discard(old.id); } catch {} }
      }
      const x = approvals.propose({ type: 'pendencia_antiga', project_id: projectId, term_id: termId, text: r.text, payload: { item: r.id }, source: 'bancada', once: true });
      if (!x.dup) n++;
    } catch {}
  }
  return n;
}
function applyNote(p, { store, onItems }, prefix = '') {
  const it = store.createItem({ project_id: p.project_id, text: prefix + (p.detail ? `${p.text} — ${p.detail}` : p.text), type: 'note' });
  onItems(p.project_id);
  return { item: it.id };
}
// nota com campo: "onde parei" / "próximo passo" do projeto. Origem 'approved' = a pessoa viu e aprovou: só assim o texto
// escrito pela IA entra no contexto de abertura (opening-context.js) e o resumo automático não o apaga sozinho.
function applyNota(p, c) {
  const campo = p.payload && p.payload.campo;
  if (!campo) return applyNote(p, c);
  if (!FIELDS.has(campo)) throw err('campo desconhecido', 'INVALID');
  const proj = c.store.getProject(p.project_id);
  if (!proj) throw err('projeto não existe mais', 'GONE');
  if (campo === 'where_stopped') c.store.updateProject(p.project_id, { where_stopped: p.text, where_stopped_src: 'approved', where_stopped_at: Date.now() });
  else c.store.updateProject(p.project_id, { next_step: p.text, next_step_src: 'approved' });
  c.onItems(p.project_id);
  return { campo };
}

module.exports = { Approvals, proposeLegacyPendings, STATES, BASE_TYPES, MAX_TEXT, MAX_DETAIL, MAX_OPEN_PER_PROJECT, KEEP_MS, FIELDS };
