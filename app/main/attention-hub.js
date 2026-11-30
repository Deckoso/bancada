// Cola do E8 no processo principal: junta as fontes (attention-sources) com a ordem (attention.js), sabe os nomes, anota as visitas
// aos projetos, monta o resumo em lote e vigia "agentes demais". Sem timer próprio: tudo roda a partir de eventos e do agendador
// que já existe (morning.js). Estado guardado: kv `proj_visits` (≤ 200 projetos), `visits_since`, `crowd_at`, `summary_fired`.
'use strict';
const A = require('./attention');

const VISIT_WRITE_MS = 5 * 60 * 1000;     // não grava a visita ao mesmo projeto mais de 1× a cada 5 min
const MAX_VISITS = 200;
const MAX_FIRED = 6;

class AttentionHub {
  constructor({ attn, store, hooks, now = Date.now, send = () => {} }) {
    Object.assign(this, { attn, store, hooks, now, send });
    this.card = null; this.visitAt = new Map();
    if (!this.store.kvGet('visits_since', 0)) this.store.kvSet('visits_since', now());
  }

  label(item) {
    try {
      const t = item.term && this.store.getTerminal(item.term);
      const pid = item.project || (t && t.project_id);
      const p = pid && this.store.getProject(pid);
      return { projectName: p ? p.name : '', termName: t ? t.name : '' };
    } catch { return {}; }
  }

  cooling() {
    let projects = []; try { projects = this.store.listProjects(); } catch {}
    return A.coolingProjects(projects, { visits: this.store.kvGet('proj_visits', {}) || {}, since: this.store.kvGet('visits_since', 0), now: this.now() });
  }
  queue() {
    const now = this.now();
    const q = A.buildQueue(this.attn.snapshot(), { now, label: (i) => this.label(i) });
    return { at: now, items: q.items, total: q.total, cooling: this.cooling() };
  }

  recordVisit(pid) {
    if (!pid || pid === 'inbox') return;
    const t = this.now();
    if (t - (this.visitAt.get(pid) || 0) < VISIT_WRITE_MS) return;
    this.visitAt.set(pid, t);
    const v = { ...(this.store.kvGet('proj_visits', {}) || {}), [pid]: t };
    const keys = Object.keys(v);
    if (keys.length > MAX_VISITS) for (const k of keys.sort((a, b) => v[a] - v[b]).slice(0, keys.length - MAX_VISITS)) delete v[k];
    this.store.kvSet('proj_visits', v);
  }

  // resumo em lote: guarda o cartão (para quem abrir o app depois) e manda para a tela; devolve o resumo para a notificação
  summarize(slot) {
    const q = this.queue();
    const s = A.buildSummary(q, q.cooling);
    if (!s.empty) { this.card = { slot, at: this.now(), body: s.body, sections: s.sections }; this.send('attention:summary', this.card); }
    return s;
  }
  dismissSummary() { this.card = null; return true; }

  // faixa "agentes demais": chamado a cada mudança de estado (evento, não laço)
  checkCrowd() {
    const working = this.hooks.list().filter(s => s.state === 'working').length;
    const max = this.store.kvGet('agents_max', A.DEFAULT_MAX_AGENTS);
    const r = A.crowdCheck({ working, max, lastAt: this.store.kvGet('crowd_at', 0), now: this.now() });
    if (!r.show) return null;
    this.store.kvSet('crowd_at', this.now());
    this.send('attention:crowd', { n: r.n, text: r.text });
    return r;
  }

  // não repete o mesmo horário do mesmo dia (reabrir o app, relógio que dispara 2×)
  claimSlot(key) {
    const fired = this.store.kvGet('summary_fired', []) || [];
    if (fired.includes(key)) return false;
    this.store.kvSet('summary_fired', [...fired, key].slice(-MAX_FIRED));
    return true;
  }
}

module.exports = { AttentionHub, VISIT_WRITE_MS };
