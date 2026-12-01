// Fila "Quem precisa de mim" (v0.9, E8): funções PURAS que pegam o que o attention-sources.js junta e decidem a ORDEM, o MOTIVO
// de cada item, o resumo em lote, a faixa "agentes demais" e o "esfriando". Nada aqui toca disco, relógio global ou tela:
// o relógio entra por parâmetro (testes com datas). Tom: sem culpa — nada de "atrasado", nenhuma cor de alarme.
// Memória: a fila tem teto de 50 itens; nada é guardado aqui.
'use strict';

const MAX_QUEUE = 50;
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const COOL_CARD_MS = 24 * HOUR;       // cartão sem resposta há 24 h
const COOL_PROJECT_MS = 48 * HOUR;    // projeto em foco sem visita há 48 h
const CROWD_EVERY_MS = HOUR;          // a faixa "agentes demais" aparece no máximo 1× por hora
const DEFAULT_MAX_AGENTS = 5;

// ordem de importância (menor = mais à frente). Dentro do grupo, o mais antigo primeiro.
const RANK = { permission: 0, options: 1, list: 2, open: 3, plan: 4, error: 5, done: 6 };
const GROUP_LABEL = ['Permissão', 'Pergunta com opções', 'Lista para marcar', 'Pergunta aberta', 'Plano para aprovar', 'Erro ou limite', 'Terminou'];

// "12 min", "3 h", "2 dias" (sem "atrasado", sem contagem regressiva)
function spanText(ms) {
  const m = Math.floor(Math.max(0, ms) / MIN);
  if (m < 1) return 'instantes';
  if (m < 60) return `${m} min`;
  const hh = Math.floor(m / 60);
  if (hh < 48) return `${hh} h`;
  return `${Math.floor(hh / 24)} dias`;
}
function coolText(ms) {
  const d = Math.floor(ms / DAY);
  return d <= 1 ? 'esfriando há 1 dia' : `esfriando há ${d} dias`;
}

// snap = attention-sources.snapshot() · label(item) → { projectName, termName } (quem chama conhece os nomes)
function buildQueue(snap, { now = Date.now(), label = () => ({}) } = {}) {
  const out = [];
  const push = (rank, kind, o) => {
    const age = now - (o.since || now);
    const lb = label(o) || {};
    const it = { key: `${kind}:${o.id || o.term}`, rank, kind, term: o.term || null, project: o.project || null, since: o.since || now,
      title: o.title || '', projectName: lb.projectName || '', termName: lb.termName || '', reason: o.reason, cooling: false, coolText: null };
    if (rank <= RANK.plan && age >= COOL_CARD_MS) { it.cooling = true; it.coolText = coolText(age); }
    out.push(it);
    return age;
  };
  const waitReason = (age) => `esperando há ${spanText(age)}`;
  for (const p of snap.permissions || []) push(RANK.permission, 'permission', { ...p, since: p.at, title: p.text || p.tool || 'Pedido de permissão',
    reason: 'toque único' });
  for (const a of snap.asks || []) {
    const rank = a.kind === 'list' ? RANK.list : a.options > 0 ? RANK.options : RANK.open;
    push(rank, a.kind === 'list' ? 'list' : 'question', { ...a, since: a.at, title: a.title, reason: waitReason(now - a.at) });
  }
  for (const w of snap.waiting || []) {
    if (w.hasCard) continue;   // já aparece como cartão (permissão/pergunta): não repete
    const rank = w.reason === 'permission' ? RANK.permission : w.reason === 'plan' ? RANK.plan : RANK.open;
    push(rank, 'waiting', { ...w, id: w.term, title: w.message || (w.reason === 'plan' ? 'Plano para aprovar' : 'Esperando você'),
      reason: rank === RANK.permission ? 'toque único' : waitReason(now - w.since) });
  }
  for (const e of snap.errors || []) {
    const what = e.kind === 'limit' ? 'limite de uso' : e.kind === 'auth' ? 'precisa entrar de novo' : 'erro na resposta';
    const when = e.kind === 'limit' && (e.reset || e.resetsAt) ? ` · zera às ${e.reset || hhmm(e.resetsAt)}` : '';
    push(RANK.error, e.kind, { ...e, id: e.term, title: e.message || what, reason: what + when });
  }
  // v1.0 retomar: lembrete que venceu e a pessoa ainda não resolveu entra como "pergunta aberta" (sem culpa: sem 'atrasado')
  for (const r of snap.reminders || []) push(RANK.open, 'reminder', { ...r, since: r.at, title: r.title, reason: r.late ? `lembrete (a Bancada estava fechada) · ${spanText(now - r.at)}` : `lembrete · ${spanText(now - r.at)}` });
  for (const d of snap.unseen || []) push(RANK.done, 'done', { ...d, id: d.term, title: 'Terminou', reason: `terminou há ${spanText(now - d.since)}` });
  out.sort((a, b) => a.rank - b.rank || a.since - b.since || (a.key < b.key ? -1 : 1));
  return { items: out.slice(0, MAX_QUEUE), total: out.length };
}
const hhmm = (sec) => { const d = new Date(sec * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// projetos em foco sem visita há 48 h. visits = { projectId: ms } · since = quando a Bancada começou a anotar visitas
// (sem isso, todo projeto antigo nasceria "esfriando" no primeiro dia).
function coolingProjects(projects, { visits = {}, since = 0, now = Date.now() } = {}) {
  const out = [];
  for (const p of projects || []) {
    if (p.status !== 'focus') continue;
    const last = Math.max(visits[p.id] || 0, p.last_touched_at || 0, since || 0);
    if (!last) continue;
    const age = now - last;
    if (age >= COOL_PROJECT_MS) out.push({ project: p.id, name: p.name, since: last, text: coolText(age) });
  }
  return out.sort((a, b) => a.since - b.since);
}

// Resumo em lote: UMA notificação + um cartão. lines = o que mostrar no cartão (até 4 por grupo).
function buildSummary(queue, cooling = []) {
  const items = queue.items || queue;
  const by = (f) => items.filter(f);
  const done = by(i => i.kind === 'done'), waiting = by(i => i.rank <= RANK.plan), errors = by(i => i.rank === RANK.error);
  const limit = errors.filter(i => i.kind === 'limit');
  const parts = [];
  if (done.length) parts.push(`terminou ${done.length}`);
  if (waiting.length) parts.push(`${waiting.length} ${waiting.length === 1 ? 'espera você' : 'esperam você'}`);
  const other = errors.length - limit.length;
  if (other) parts.push(`${other} com erro`);
  if (limit.length) parts.push(`limite de uso em ${limit.length}`);
  if (cooling.length) parts.push(`${cooling.length} esfriando`);
  const line = (i) => ({ term: i.term, project: i.project, text: [i.projectName, i.termName].filter(Boolean).join(' · ') + (i.projectName || i.termName ? ' — ' : '') + i.reason });
  const section = (title, list) => (list.length ? { title, lines: list.slice(0, 4).map(line), more: Math.max(0, list.length - 4) } : null);
  const sections = [section('Terminaram', done), section('Esperam você', waiting), section('Erro ou limite', errors),
    cooling.length ? { title: 'Esfriando', lines: cooling.slice(0, 4).map(c => ({ term: null, project: c.project, text: `${c.name} — ${c.text}` })), more: Math.max(0, cooling.length - 4) } : null].filter(Boolean);
  const body = parts.length ? parts.join(' · ') : '';
  return { empty: !parts.length, body, sections, counts: { done: done.length, waiting: waiting.length, errors: errors.length, limit: limit.length, cooling: cooling.length } };
}

// Faixa "agentes demais": mais que `max` trabalhando ao mesmo tempo, no máximo 1× por hora, nunca bloqueia.
function crowdCheck({ working, max = DEFAULT_MAX_AGENTS, lastAt = 0, now = Date.now() }) {
  if (!(working > max)) return { show: false };
  if (lastAt && now - lastAt < CROWD_EVERY_MS) return { show: false };
  return { show: true, n: working, text: `${working} agentes ao mesmo tempo — a pesquisa mostra queda de qualidade acima de ~${max}` };
}

module.exports = { buildQueue, buildSummary, coolingProjects, crowdCheck, spanText, coolText, RANK, GROUP_LABEL, MAX_QUEUE,
  COOL_CARD_MS, COOL_PROJECT_MS, CROWD_EVERY_MS, DEFAULT_MAX_AGENTS };
