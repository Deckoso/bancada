// Resumo da manhã + lembretes com hora (D12). Uma notificação por dia, mais os lembretes que o usuário criou.
// Timers: um setTimeout para a próxima manhã (recalculado a cada disparo) e um intervalo de 30 s para lembretes.
'use strict';

const MAX_TODAY = 3;
const DEFAULT_EXTRA = ['13:00', '17:30'];   // v0.9 atenção: resumo em lote 3×/dia (o 1º é o morning_time; os outros dois são editáveis)
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function nextAt(hhmm, now = new Date()) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = new Date(now); t.setHours(h, m, 0, 0);
  if (t <= now) t.setDate(t.getDate() + 1);
  return t;
}

class Morning {
  // v0.9 atenção: onSummary(hhmm) → resumo em lote ({ empty, body }) · claim(chave) → false se esse horário já disparou · onTick() → a cada 30 s
  constructor({ store, notify, now = () => new Date(), onSummary = null, claim = () => true, onTick = null }) {
    this.store = store; this.notify = notify; this.now = now; this.onSummary = onSummary; this.claim = claim; this.onTick = onTick;
    this.timer = null; this.remTimer = null; this.lastRemCheck = Date.now();
  }

  start() {
    this.schedule();
    this.remTimer = setInterval(() => this.checkReminders(), 30 * 1000);
  }
  stop() { clearTimeout(this.timer); clearInterval(this.remTimer); this.timer = this.remTimer = null; }

  schedule() {
    clearTimeout(this.timer);
    // o próximo horário entre os 3 do resumo (setTimeout aceita no máximo ~24,8 dias; aqui é sempre < 24 h)
    const next = this.times().map(t => ({ t, at: nextAt(t, this.now()) })).sort((a, b) => a.at - b.at)[0];
    this.timer = setTimeout(() => { this.fireSlot(next.t); this.schedule(); }, Math.max(1000, next.at - this.now()));
  }

  // v0.9 atenção: horários do resumo — o da manhã primeiro, depois os dois extras (vazio = desligado)
  times() {
    const first = this.store.kvGet('morning_time', '09:00');
    const extra = this.store.kvGet('summary_extra', DEFAULT_EXTRA);
    return [...new Set([first, ...(Array.isArray(extra) ? extra : [])].filter(t => typeof t === 'string' && HHMM.test(t)))].slice(0, 3);
  }

  // Um disparo por horário e por dia. De manhã: o "hoje" de sempre (+ uma linha do resumo); nos outros, só se houver algo a dizer.
  fireSlot(hhmm) {
    if (!this.claim(`${localDate(this.now())}T${hhmm}`)) return;
    const first = hhmm === this.store.kvGet('morning_time', '09:00');
    let s = null; try { s = this.onSummary ? this.onSummary(hhmm) : null; } catch {}
    const extra = s && !s.empty ? s.body : '';
    if (first) this.fire(extra);
    else if (extra) this.notify('Bancada — resumo', extra);
  }

  // Sugestões: o próximo passo de cada projeto em foco + lembretes de hoje. Nunca mais que 3.
  suggest() {
    const today = localDate(this.now());
    const chosen = this.store.listToday(today);
    const out = [];
    for (const p of this.store.listProjects().filter(p => p.status === 'focus')) {
      if (p.next_step) out.push({ kind: 'step', project_id: p.id, project_name: p.name, text: p.next_step });
    }
    const start = new Date(this.now()); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    for (const r of this.store.dueReminders(start.getTime(), end.getTime())) {
      const p = this.store.getProject(r.project_id);
      out.push({ kind: 'reminder', item_id: r.id, project_id: r.project_id, project_name: p ? p.name : '', text: r.text, remind_at: r.remind_at });
    }
    return { date: today, chosen, suggestions: out.slice(0, 6), max: MAX_TODAY };
  }

  // Define o "Hoje" com até 3 itens. O que estava no Hoje e saiu volta quieto para o projeto (sem culpa).
  setToday(itemIds) {
    const today = localDate(this.now());
    const ids = itemIds.slice(0, MAX_TODAY);
    this.store.db.transaction(() => {
      for (const it of this.store.listToday(today)) if (!ids.includes(it.id)) this.store.updateItem(it.id, { today_date: null });
      for (const id of ids) this.store.updateItem(id, { today_date: today });
    })();
    this.store.kvSet('today_set_on', today);
    return this.store.listToday(today);
  }

  fire(extra = '') {
    const s = this.suggest();
    const list = (s.chosen.length ? s.chosen.map(i => i.text) : s.suggestions.map(x => x.text)).slice(0, MAX_TODAY);
    const body = list.length ? list.map((t, i) => `${i + 1}. ${t.slice(0, 80)}`).join('\n') : 'Abra a Bancada e escolha as 3 coisas de hoje.';
    this.notify('Bancada — hoje', extra ? `${body}\n${extra}` : body);
  }

  checkReminders() {
    const now = Date.now();
    for (const r of this.store.dueReminders(this.lastRemCheck, now)) this.notify('Lembrete', r.text.slice(0, 200));
    this.lastRemCheck = now;
    if (this.onTick) { try { this.onTick(); } catch {} }   // v0.9 atenção: portão do Modo foco usa este mesmo tick
  }
}

module.exports = { Morning, DEFAULT_EXTRA, localDate, nextAt, MAX_TODAY };
