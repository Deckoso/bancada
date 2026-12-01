// Fontes da fila "Quem precisa de mim" (v0.9, E7/B3 + base do E8): um lugar só que junta, SEM decidir ordem nem desenhar nada,
// tudo o que pede atenção do usuário — a fila em si (ordem, motivo, painel ⌘K) é de outro épico e só lê isto.
//   permissions: pedidos de permissão abertos (perm.js)
//   asks:        cartões de pergunta/lista abertos (asks.js)
//   waiting:     terminais "esperando você" pelos hooks (com o motivo: plano, pergunta, permissão, outro)
//   errors:      limite de uso, login, erro de resposta (StopFailure)
//   unseen:      "terminou" que o usuário ainda não viu (hora do fim > última vez que olhou)
// Terminais arquivados nunca entram. Toda mudança chama `touch()`, que avisa os assinantes (com 80 ms de junção).
// Memória: nada é guardado além do que os módulos de origem já guardam; assinantes com teto.
'use strict';

const MAX_SUBS = 20;
const DEBOUNCE_MS = 80;
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// motivo de um "esperando você" (as mensagens vêm do hooks.js)
function waitingReason(message) {
  const m = String(message || '');
  if (/plano para aprovar/i.test(m)) return 'plan';
  if (/permiss/i.test(m)) return 'permission';
  if (/pergunta|lista para você|pede uma informação|agente em segundo plano/i.test(m)) return 'question';   // v1.0 perm (T3.3): elicitation e agent_needs_input
  return 'other';
}

class AttentionSources {
  // perm · asks · hooks: os módulos de origem · store: db (terminal arquivado, "já vi", projeto) · now: relógio
  constructor({ perm = null, asks = null, hooks = null, store = null, now = Date.now, lembretes = null } = {}) {
    Object.assign(this, { perm, asks, hooks, store, now, lembretes });   // v1.0 retomar: lembretes() → vencidos que esperam a pessoa
    this.subs = new Set(); this.deb = null;
  }

  rowOf(term) { try { return this.store && this.store.getTerminal ? this.store.getTerminal(term) : null; } catch { return null; } }
  projectOf(term, fallback = null) { const r = this.rowOf(term); return r ? r.project_id : fallback; }
  archived(term) { const r = this.rowOf(term); return !!(r && r.archived_at != null); }

  snapshot() {
    const now = this.now();
    const ok = (term) => !this.archived(term);
    const permissions = (this.perm ? this.perm.list() : []).filter(p => ok(p.term))
      .map(p => ({ kind: 'permission', id: p.id, term: p.term, project: p.project, at: p.at, tool: p.tool, text: clip(p.text, 160) }));
    const asks = (this.asks ? this.asks.list() : []).filter(a => ok(a.term))
      .map(a => ({ kind: a.kind === 'lista' ? 'list' : 'question', id: a.id, term: a.term, project: a.project, at: a.at, orphan: !!a.orphan,
        title: clip(a.kind === 'lista' ? a.args.titulo : a.args.pergunta, 160), options: a.kind === 'perguntar' ? a.args.opcoes.length : 0 }));
    const waiting = []; const errors = []; const unseen = [];
    for (const s of (this.hooks ? this.hooks.list() : [])) {
      if (!ok(s.id)) continue;
      const project = this.projectOf(s.id);
      if (s.state === 'waiting') {
        const reason = waitingReason(s.message);
        // pedido de permissão e pergunta que já têm cartão aparecem em permissions/asks: aqui só o que NÃO tem cartão (sem repetir)
        const hasCard = permissions.some(p => p.term === s.id) || asks.some(a => a.term === s.id);
        waiting.push({ kind: 'waiting', term: s.id, project, since: s.since, reason, message: clip(s.message, 160), hasCard });
      } else if (s.state === 'limit' || s.state === 'auth' || s.state === 'error') {
        errors.push({ kind: s.state, term: s.id, project, since: s.since, message: clip(s.message, 160), reset: s.reset || null, resetsAt: (this.hooks.get(s.id) || {}).resetsAt || null });
      } else if (s.state === 'done') {
        if (s.since > this.lastSeen(s.id)) unseen.push({ kind: 'done', term: s.id, project, since: s.since });
      }
    }
    let reminders = []; try { reminders = this.lembretes ? this.lembretes() : []; } catch {}   // v1.0 retomar
    return { at: now, permissions, asks, waiting, errors, unseen, reminders };
  }
  lastSeen(term) { try { return this.store ? this.store.lastSeen(term) : 0; } catch { return 0; } }

  // quem quiser a fila assina aqui; recebe o snapshot a cada mudança (já junto, no máximo 1 a cada 80 ms)
  subscribe(fn) { if (this.subs.size >= MAX_SUBS) return () => {}; this.subs.add(fn); return () => this.subs.delete(fn); }
  touch() {
    if (this.deb || !this.subs.size) return;
    this.deb = setTimeout(() => { this.deb = null; const s = this.snapshot(); for (const f of [...this.subs]) { try { f(s); } catch {} } }, DEBOUNCE_MS);
    if (this.deb.unref) this.deb.unref();
  }
  stop() { clearTimeout(this.deb); this.deb = null; this.subs.clear(); }
}

module.exports = { AttentionSources, waitingReason };
