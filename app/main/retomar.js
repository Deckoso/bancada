// Retomar (v1.0, E7): "onde parei em 3 linhas", decisões (DECISOES.md) e lembretes com hora.
// D-1: tudo que a IA escreve (decisão, lembrete, "onde parei" feito por IA) nasce `proposto` e só vale depois do cartão.
// PONTO DE TROCA (D-1): `propor` / `aprovar` / `descartar` abaixo são o cartão de aprovação PRÓPRIO desta frente, isolado em 3
// funções pequenas. Quando existir o módulo comum de aprovações (app/main/approvals.js), troque só o corpo delas.
// Memória: um temporizador (o próximo vencimento) · no máximo MAX_ACTIVE lembretes ativos · tabelas limpas ao abrir.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseWhen, labelOf } = require('./quando');
const { cleanContext } = require('./opening-context');

const MAX_ACTIVE = 200;
const MAX_DECISIONS_PER_PROJECT = 500;
const MAX_TIMER_MS = 2 ** 31 - 1;          // setTimeout aceita no máximo ~24,8 dias; depois disso rearma
const LATE_MS = 90 * 1000;                 // venceu há mais que isso quando a Bancada notou = estava fechada/dormindo
const GROUP_AT = 3;                        // mais que 3 vencidos de uma vez viram UM aviso
const KEEP_MS = 90 * 24 * 3600 * 1000;
const SNOOZE = { '1h': 3600000, '3h': 3 * 3600000, amanha: null };   // amanhã = 9h do dia seguinte
const DECISOES_FILE = 'DECISOES.md';
const HEADER = '# Decisões\n\nGuardadas pela Bancada. Cada uma foi aprovada por você antes de entrar aqui.\n';

const uid = () => crypto.randomBytes(8).toString('hex');
const line = (s, n) => cleanContext(String(s == null ? '' : s).replace(/[\r\n]+/g, ' '), n);
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const hhmm = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

class RetomarError extends Error { constructor(msg, code) { super(msg); this.code = code || 'ERR'; } }

// ---------- o cartão de aprovação (D-1) — PONTO DE TROCA ----------
// tipo: 'decisao' | 'lembrete'. Cria o registro como `proposto` e devolve { id, tipo, estado }. extra: { porque, at, source }.
function propor(store, tipo, texto, projeto, extra = {}) {
  const db = store.db; const t = Date.now(); const id = uid();
  const proj = projeto && store.getProject(projeto) ? projeto : 'inbox';
  if (tipo === 'decisao') {
    const n = db.prepare("SELECT COUNT(*) c FROM decisions WHERE project_id=? AND estado IN ('aprovado','proposto')").get(proj).c;
    if (n >= MAX_DECISIONS_PER_PROJECT) throw new RetomarError('Este projeto já tem decisões demais registradas.', 'LIMIT');
    db.prepare("INSERT INTO decisions (id,project_id,text,why,estado,source,created_at) VALUES (?,?,?,?, 'proposto', ?, ?)")
      .run(id, proj, line(texto, 300), line(extra.porque, 600), extra.source === 'usuario' ? 'usuario' : 'ia', t);
  } else if (tipo === 'lembrete') {
    const n = db.prepare("SELECT COUNT(*) c FROM reminders WHERE estado IN ('ativo','proposto')").get().c;
    if (n >= MAX_ACTIVE) throw new RetomarError('Há lembretes demais guardados. Apague alguns antes de criar outro.', 'LIMIT');
    db.prepare("INSERT INTO reminders (id,project_id,text,due_at,estado,source,created_at) VALUES (?,?,?,?, 'proposto', ?, ?)")
      .run(id, proj, line(texto, 300), Number(extra.at), extra.source === 'ia' ? 'ia' : 'usuario', t);
  } else throw new RetomarError('tipo desconhecido');
  return { id, tipo, estado: 'proposto' };
}
// o clique em "aprovar": só aqui o registro passa a valer. edit: o que a pessoa corrigiu no cartão.
function aprovar(store, tipo, id, edit = {}) {
  const db = store.db; const t = Date.now();
  if (tipo === 'decisao') {
    const r = db.prepare("SELECT * FROM decisions WHERE id=? AND estado='proposto'").get(id);
    if (!r) throw new RetomarError('esse cartão já foi respondido', 'GONE');
    db.prepare("UPDATE decisions SET estado='aprovado', decided_at=?, text=?, why=? WHERE id=?")
      .run(t, line(edit.texto != null ? edit.texto : r.text, 300) || r.text, line(edit.porque != null ? edit.porque : r.why, 600), id);
    return db.prepare('SELECT * FROM decisions WHERE id=?').get(id);
  }
  const r = db.prepare("SELECT * FROM reminders WHERE id=? AND estado='proposto'").get(id);
  if (!r) throw new RetomarError('esse cartão já foi respondido', 'GONE');
  db.prepare("UPDATE reminders SET estado='ativo', due_at=?, text=? WHERE id=?")
    .run(Number(edit.at != null ? edit.at : r.due_at), line(edit.texto != null ? edit.texto : r.text, 300) || r.text, id);
  return db.prepare('SELECT * FROM reminders WHERE id=?').get(id);
}
function descartar(store, tipo, id) {
  const tbl = tipo === 'decisao' ? 'decisions' : 'reminders';
  return store.db.prepare(`UPDATE ${tbl} SET estado='descartado' WHERE id=? AND estado='proposto'`).run(id).changes > 0;
}

// ---------- DECISOES.md ----------
// Só depois de aprovada. Nunca segue link simbólico (um repositório baixado poderia apontar o arquivo para fora da pasta).
function appendDecisionFile(dir, row) {
  let root; try { root = fs.realpathSync(dir); if (!fs.statSync(root).isDirectory()) return { ok: false, motivo: 'sem-pasta' }; } catch { return { ok: false, motivo: 'sem-pasta' }; }
  const file = path.join(root, DECISOES_FILE);
  try { const st = fs.lstatSync(file); if (!st.isFile()) return { ok: false, motivo: 'arquivo-estranho' }; } catch (e) { if (e.code !== 'ENOENT') return { ok: false, motivo: 'erro' }; }
  const entry = `\n## ${dayOf(row.decided_at || Date.now())} · ${row.text.replace(/^#+\s*/, '')}\n\n**Porquê:** ${row.why || '(não informado)'}\n`;
  try {
    const exists = fs.existsSync(file);
    const flags = fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_CREAT | (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(file, flags, 0o644);
    try { fs.writeSync(fd, (exists ? '' : HEADER) + entry); } finally { fs.closeSync(fd); }
    return { ok: true, file };
  } catch (e) { return { ok: false, motivo: 'erro', detalhe: e.message }; }
}

// decisões aprovadas de um projeto (para o contexto de abertura e para a aba)
function approvedDecisions(store, pid, limit = 5) {
  try { return store.db.prepare("SELECT * FROM decisions WHERE project_id=? AND estado='aprovado' ORDER BY decided_at DESC LIMIT ?").all(pid, limit); } catch { return []; }
}

// ---------- D-1 para "onde parei" / "próximo passo" escritos por IA ----------
const apKey = (pid) => `ctx_ok:${pid}`;
function aiApproval(store, project) {
  const ok = store.kvGet(apKey(project.id), null) || {};
  const where = project.where_stopped_src === 'ai' && !!project.where_stopped;
  const next = project.next_step_src === 'ai' && !!project.next_step;
  return { whereOk: !where || ok.w === project.where_stopped, nextOk: !next || ok.n === project.next_step, pending: (where && ok.w !== project.where_stopped) || (next && ok.n !== project.next_step) };
}
function approveAiContext(store, project) {
  store.kvSet(apKey(project.id), { w: project.where_stopped || null, n: project.next_step || null });
  return true;
}

// ---------- "onde parei em 3 linhas" (T7.1) ----------
// Vem do resumo da última sessão (onde parei) + pendências + último commit. Função pura.
function ondeLines({ project, pendings = [], last = null, now = Date.now() }) {
  const feito = [];
  if (project.where_stopped) feito.push(line(project.where_stopped, 220));
  if (last && last.subject) feito.push(`último commit: ${line(last.subject, 80)}`);
  const falta = pendings.length
    ? `${pendings.length} ${pendings.length === 1 ? 'pendência' : 'pendências'}: ${pendings.slice(0, 2).map(p => line(p.text != null ? p.text : p, 70)).join(' · ')}${pendings.length > 2 ? ` · e mais ${pendings.length - 2}` : ''}`
    : '';
  const prox = project.next_step ? line(project.next_step, 200) : (pendings[0] ? line(pendings[0].text != null ? pendings[0].text : pendings[0], 200) : '');
  const lines = [
    { rotulo: 'Feito', texto: feito.join(' — ') || 'Ainda sem registro do que foi feito.' },
    { rotulo: 'Falta', texto: falta || 'Nenhuma pendência anotada.' },
    { rotulo: 'Próximo passo', texto: prox || 'Nada combinado ainda.' },
  ];
  const empty = !feito.length && !falta && !prox;
  return { lines, empty };
}

// ---------- o serviço ----------
class Retomar {
  // notify(titulo, corpo, payload) → aviso do sistema · send(canal, dado) → tela (e celular) · onChange() → avisa a fila de atenção
  constructor({ store, now = Date.now, notify = () => {}, send = () => {}, onChange = () => {}, setT = setTimeout, clearT = clearTimeout } = {}) {
    Object.assign(this, { store, now, notify, send, onChange, setT, clearT });
    this.timer = null; this.nextAt = null;
  }
  get db() { return this.store.db; }

  start() {
    const t = this.now();
    this.db.prepare("UPDATE decisions SET estado='descartado' WHERE estado='proposto'").run();   // cartões da abertura anterior não valem mais
    this.db.prepare("UPDATE reminders SET estado='descartado' WHERE estado='proposto'").run();
    this.db.prepare("DELETE FROM reminders WHERE estado IN ('feito','descartado') AND created_at < ?").run(t - KEEP_MS);
    this.db.prepare("DELETE FROM decisions WHERE estado='descartado' AND created_at < ?").run(t - 30 * 24 * 3600 * 1000);
    this.tick();           // o que venceu com a Bancada fechada avisa agora
    return this;
  }
  stop() { if (this.timer) this.clearT(this.timer); this.timer = null; this.nextAt = null; }

  // ---- agenda: UM temporizador, o do próximo vencimento ----
  arm() {
    if (this.timer) this.clearT(this.timer);
    this.timer = null; this.nextAt = null;
    const r = this.db.prepare("SELECT MIN(due_at) d FROM reminders WHERE estado='ativo'").get();
    if (!r || r.d == null) return null;
    this.nextAt = r.d;
    const delay = Math.min(Math.max(r.d - this.now(), 0) + 50, MAX_TIMER_MS);
    this.timer = this.setT(() => { this.timer = null; this.tick(); }, delay);
    if (this.timer && this.timer.unref) this.timer.unref();
    return r.d;
  }

  // dispara o que venceu (também chamado ao acordar o Mac e ao abrir o app) e rearma
  tick() {
    const t = this.now();
    const due = this.db.prepare("SELECT * FROM reminders WHERE estado='ativo' AND due_at <= ? ORDER BY due_at LIMIT 50").all(t);
    if (due.length) {
      const up = this.db.prepare("UPDATE reminders SET estado='disparado', fired_at=?, late=? WHERE id=?");
      this.db.transaction(() => { for (const r of due) { r.late = t - r.due_at > LATE_MS ? 1 : 0; up.run(t, r.late, r.id); } })();
      this.announce(due);
      this.changed();
    }
    this.arm();
    return due.length;
  }

  announce(rows) {
    const proj = (r) => { const p = this.store.getProject(r.project_id); return p && r.project_id !== 'inbox' ? p.name : ''; };
    if (rows.length > GROUP_AT) {
      this.notify('Lembretes', `${rows.length} lembretes venceram${rows.some(r => r.late) ? ' (alguns com a Bancada fechada)' : ''}. Abra a fila "Quem precisa de mim".`, null);
    } else {
      for (const r of rows) {
        this.notify(r.late ? `Lembrete perdido (era ${hhmm(r.due_at)})` : 'Lembrete', `${r.text}${proj(r) ? ` — ${proj(r)}` : ''}`, { projectId: r.project_id === 'inbox' ? null : r.project_id });
      }
    }
    this.send('lembretes:disparou', rows.slice(0, 10).map(r => ({ id: r.id, texto: r.text, projeto: r.project_id, late: !!r.late })));
  }

  changed() { try { this.send('retomar:changed', { at: this.now() }); } catch {} try { this.onChange(); } catch {} }

  // ---- lembretes ----
  parse(texto) { return parseWhen(texto, this.now()); }

  // criado pelo usuário (campo/atalho): já vale. at vem confirmado da tela; o texto vem sem a expressão de tempo.
  criarLembrete({ texto, projeto, at }) {
    const when = Number(at); const t = this.now();
    if (!Number.isFinite(when) || when <= t) throw new RetomarError('Essa hora já passou.', 'PAST');
    if (when - t > 5 * 365 * 86400000) throw new RetomarError('Essa data é longe demais.', 'FAR');
    const txt = line(texto, 300); if (!txt) throw new RetomarError('Escreva do que lembrar.', 'EMPTY');
    const p = propor(this.store, 'lembrete', txt, projeto, { at: when, source: 'usuario' });
    const row = aprovar(this.store, 'lembrete', p.id);       // quem escreveu foi a pessoa: não precisa de segundo cartão
    this.arm(); this.changed();
    return this.view(row);
  }

  view(r) {
    const p = this.store.getProject(r.project_id);
    return { id: r.id, texto: r.text, projeto: r.project_id, projeto_nome: p ? p.name : '', quando: r.due_at, quando_texto: labelOf(new Date(r.due_at)), estado: r.estado, atrasado: !!r.late, origem: r.source };
  }
  // abertos = ainda por vir (ativo) + vencidos que a pessoa ainda não resolveu (disparado)
  listLembretes({ projeto = null } = {}) {
    const rows = projeto
      ? this.db.prepare("SELECT * FROM reminders WHERE estado IN ('ativo','disparado') AND project_id=? ORDER BY due_at LIMIT 200").all(projeto)
      : this.db.prepare("SELECT * FROM reminders WHERE estado IN ('ativo','disparado') ORDER BY due_at LIMIT 200").all();
    return rows.map(r => this.view(r));
  }
  lembreteFeito(id) {
    const n = this.db.prepare("UPDATE reminders SET estado='feito' WHERE id=? AND estado IN ('ativo','disparado')").run(String(id)).changes;
    if (n) { this.arm(); this.changed(); }
    return n > 0;
  }
  lembreteAdiar(id, quando) {
    const r = this.db.prepare("SELECT * FROM reminders WHERE id=? AND estado IN ('ativo','disparado')").get(String(id));
    if (!r) throw new RetomarError('esse lembrete não existe mais', 'GONE');
    const t = this.now(); let at;
    if (quando === 'amanha') { const d = new Date(t); at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9, 0).getTime(); }
    else if (SNOOZE[quando]) at = t + SNOOZE[quando];
    else throw new RetomarError('adiar: use 1h, 3h ou amanha', 'BAD');
    this.db.prepare("UPDATE reminders SET estado='ativo', due_at=?, fired_at=NULL, late=0 WHERE id=?").run(at, r.id);
    this.arm(); this.changed();
    return this.view(this.db.prepare('SELECT * FROM reminders WHERE id=?').get(r.id));
  }
  lembreteApagar(id) {
    const n = this.db.prepare("UPDATE reminders SET estado='descartado' WHERE id=? AND estado IN ('ativo','disparado')").run(String(id)).changes;
    if (n) { this.arm(); this.changed(); }
    return n > 0;
  }
  // para a fila de atenção: vencidos que esperam a pessoa
  atencao() {
    return this.db.prepare("SELECT * FROM reminders WHERE estado='disparado' ORDER BY due_at LIMIT 20").all()
      .map(r => ({ id: r.id, project: r.project_id === 'inbox' ? null : r.project_id, at: r.due_at, title: line(r.text, 160), late: !!r.late }));
  }

  // ---- decisões ----
  listDecisoes({ projeto = null, busca = '' } = {}) {
    const q = line(busca, 80).toLowerCase();
    const rows = projeto
      ? this.db.prepare("SELECT * FROM decisions WHERE estado='aprovado' AND project_id=? ORDER BY decided_at DESC LIMIT 500").all(projeto)
      : this.db.prepare("SELECT * FROM decisions WHERE estado='aprovado' ORDER BY decided_at DESC LIMIT 500").all();
    return rows.filter(r => !q || `${r.text} ${r.why}`.toLowerCase().includes(q)).slice(0, 200).map(r => {
      const p = this.store.getProject(r.project_id);
      return { id: r.id, texto: r.text, porque: r.why, projeto: r.project_id, projeto_nome: p ? p.name : '', quando: r.decided_at, origem: r.source };
    });
  }
  // decisão escrita pela PESSOA na aba: vale na hora (D-1 só fala do que a IA escreve) e também vai para o DECISOES.md
  criarDecisao({ texto, porque, projeto }) {
    const txt = line(texto, 300); if (!txt) throw new RetomarError('Escreva a decisão.', 'EMPTY');
    if (!projeto || !this.store.getProject(projeto)) throw new RetomarError('Escolha um projeto.', 'BAD');
    const p = propor(this.store, 'decisao', txt, projeto, { porque, source: 'usuario' });
    const row = aprovar(this.store, 'decisao', p.id);
    const f = this.writeFile(row);
    this.changed();
    return { id: row.id, arquivo: f.ok };
  }
  apagarDecisao(id) {
    const n = this.db.prepare("UPDATE decisions SET estado='descartado' WHERE id=? AND estado='aprovado'").run(String(id)).changes;   // o DECISOES.md é histórico: não é reescrito
    if (n) this.changed();
    return n > 0;
  }
  writeFile(row) {
    const p = this.store.getProject(row.project_id); const dir = p && (p.paths || [])[0];
    return dir ? appendDecisionFile(dir, row) : { ok: false, motivo: 'sem-pasta' };
  }

  // ---- onde parei ----
  onde(pid, last = null) {
    const project = this.store.getProject(pid);
    if (!project || project.system || pid === 'inbox') return null;
    const today = dayOf(this.now());
    const closed = this.store.kvGet(`onde_fechado:${pid}`, null) === today;
    const pendings = this.store.listItems(pid).filter(i => i.type === 'pending' && i.state === 'active');
    const r = ondeLines({ project, pendings, last, now: this.now() });
    const ap = aiApproval(this.store, project);
    return { projeto: pid, nome: project.name, fechado: closed, vazio: r.empty, linhas: r.lines, precisaAprovar: ap.pending };
  }
  ondeFechar(pid) { if (!this.store.getProject(pid)) return false; this.store.kvSet(`onde_fechado:${pid}`, dayOf(this.now())); return true; }
  ondeAprovar(pid) { const p = this.store.getProject(pid); if (!p) return false; approveAiContext(this.store, p); return true; }

  // ---- cartões vindos do MCP (asks.js chama card/confirm/dismissed, como faz com o agente central) ----
  // ctx = { project, term }. Lança erro (texto vai para o Claude) se o pedido não serve.
  card(kind, args, ctx = {}) {
    args = args && typeof args === 'object' ? args : {};
    const pid = ctx.project && this.store.getProject(ctx.project) ? ctx.project : null;
    if (kind === 'decisao') {
      if (!pid || pid === 'inbox') throw new RetomarError('Este terminal não pertence a um projeto da Bancada: decisões são guardadas por projeto.');
      const texto = line(args.decisao, 300); if (!texto) throw new RetomarError('Diga a decisão em "decisao".');
      const prop = propor(this.store, 'decisao', texto, pid, { porque: args.porque, source: 'ia' });
      const p = this.store.getProject(pid);
      return { svc: 'retomar', acao: 'decisao', args: { id: prop.id, projeto: { id: pid, nome: line(p.name, 80), temPasta: !!(p.paths || [])[0] }, texto, porque: line(args.porque, 600) } };
    }
    if (kind === 'lembrete') {
      const texto = line(args.texto, 300); if (!texto) throw new RetomarError('Diga do que lembrar em "texto".');
      const quando = String(args.quando == null ? '' : args.quando).slice(0, 200);
      let w = parseWhen(quando, this.now());
      if (!w.ok && /^\d{4}-\d{2}-\d{2}/.test(quando.trim())) {          // ISO que o Claude montou
        const ms = Date.parse(quando.trim());
        if (Number.isFinite(ms) && ms > this.now()) w = { ok: true, at: ms, entendido: labelOf(new Date(ms)), ambiguo: false, motivo: '' };
      }
      if (!w.ok) throw new RetomarError(`Não entendi o "quando" (${w.motivo}). Use por exemplo "amanhã às 10h", "daqui 2 horas", "sexta 15h" ou "15/12 às 9h".`);
      const prop = propor(this.store, 'lembrete', texto, pid || 'inbox', { at: w.at, source: 'ia' });
      const p = pid ? this.store.getProject(pid) : null;
      return { svc: 'retomar', acao: 'lembrete', args: { id: prop.id, projeto: { id: pid || 'inbox', nome: p ? line(p.name, 80) : '' }, texto, at: w.at, entendido: w.entendido, ambiguo: !!w.ambiguo, motivo: w.motivo || '', quando } };
    }
    throw new RetomarError(`ferramenta desconhecida: ${kind}`);
  }

  // o clique. Retorna { ok, text } ou { retry:true, text } (a tela corrige e tenta de novo)
  confirm(card, payload) {
    payload = payload && typeof payload === 'object' ? payload : {};
    const tipo = card.acao; const id = card.args.id;
    if (payload.acao !== 'confirmar') {
      descartar(this.store, tipo, id); this.changed();
      return { ok: true, text: tipo === 'decisao' ? 'A pessoa NÃO aprovou guardar esta decisão. Não insista.' : 'A pessoa NÃO quis este lembrete. Não insista.' };
    }
    if (tipo === 'decisao') {
      const row = aprovar(this.store, 'decisao', id, { texto: payload.texto, porque: payload.porque });
      const f = this.writeFile(row);
      this.changed();
      const onde = f.ok ? `DECISOES.md do projeto "${card.args.projeto.nome}"` : f.motivo === 'sem-pasta' ? 'a Bancada (o projeto não tem pasta, então não há DECISOES.md)' : 'a Bancada (não deu para escrever o DECISOES.md)';
      return { ok: true, text: `Decisão aprovada e guardada em ${onde}: ${row.text}` };
    }
    let at = card.args.at;
    if (payload.quando != null && String(payload.quando).trim() && String(payload.quando).trim() !== String(card.args.quando || '').trim()) {
      const w = parseWhen(String(payload.quando).slice(0, 200), this.now());
      if (!w.ok) return { ok: false, retry: true, text: 'Não entendi essa hora. Tente "amanhã às 10h" ou "daqui 2 horas".' };
      at = w.at;
    }
    if (at <= this.now()) return { ok: false, retry: true, text: 'Essa hora já passou. Escolha uma hora que ainda vem.' };
    const row = aprovar(this.store, 'lembrete', id, { at, texto: payload.texto });
    this.arm(); this.changed();
    return { ok: true, text: `Lembrete criado para ${labelOf(new Date(row.due_at))}: ${row.text}` };
  }

  // o cartão sumiu sem resposta (Esc no Claude, "Fechar sem responder", app reaberto): a proposta morre
  dismissed(card) { try { descartar(this.store, card.acao, card.args.id); } catch {} this.changed(); }
}

module.exports = { Retomar, RetomarError, propor, aprovar, descartar, appendDecisionFile, approvedDecisions, aiApproval, approveAiContext, ondeLines,
  DECISOES_FILE, MAX_ACTIVE };
