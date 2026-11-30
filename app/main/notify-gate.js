// Portão entre "o estado mudou" e "o sistema avisa" (v0.9, E8). Com o Modo foco desligado, tudo passa na hora (como sempre).
// Ligado: as bolinhas continuam acendendo na tela, mas o aviso do sistema espera a próxima PAUSA e sai UM só, em silêncio:
//   pausa = 3 min sem digitar na Bancada OU troca de projeto/terminal (o renderer manda um sinal leve, no máximo 1 a cada 10 s).
//   exceção = o que está bloqueado há mais de 15 min avisa mesmo assim.
// Fila só em memória, teto 200 (descarta os mais velhos). Sem timer próprio: o tick vem do agendador que já existe (morning.js, 30 s).
'use strict';

const PAUSE_MS = 3 * 60 * 1000;
const BLOCKED_MS = 15 * 60 * 1000;
const MAX_QUEUE = 200;

class NotifyGate {
  // focus() → Modo foco ligado? · show(entry, { silent }) → mostra o aviso do sistema · valid(entry) → ainda faz sentido avisar?
  constructor({ focus = () => false, show = () => {}, valid = () => true, now = Date.now, pauseMs = PAUSE_MS, blockedMs = BLOCKED_MS, max = MAX_QUEUE } = {}) {
    Object.assign(this, { focus, show, valid, now, pauseMs, blockedMs, max });
    this.queue = []; this.lastTyped = now();
  }
  get size() { return this.queue.length; }

  // entry: { key, title, body, since, blocking, payload } · key repetida troca a mais antiga (o último estado vale)
  submit(entry) {
    if (!this.focus()) { this.show(entry, { silent: !!entry.silent }); return 'shown'; }
    if (entry.blocking && this.now() - (entry.since || this.now()) > this.blockedMs) { this.show(entry, { silent: false }); return 'shown'; }
    this.queue = this.queue.filter(q => q.key !== entry.key);
    this.queue.push(entry);
    while (this.queue.length > this.max) this.queue.shift();
    return 'queued';
  }

  // sinal do renderer: 'type' (digitou) ou 'switch' (trocou de projeto/terminal = pausa)
  signal(kind) {
    if (kind === 'type') this.lastTyped = this.now();
    else if (kind === 'switch') this.flush();
  }
  paused() { return this.now() - this.lastTyped >= this.pauseMs; }

  tick() {
    if (!this.queue.length) return;
    if (!this.focus()) { this.flush(); return; }
    const t = this.now();
    // exceção: bloqueado há mais de 15 min avisa mesmo no foco (um aviso por item, com som normal)
    const due = this.queue.filter(q => q.blocking && t - (q.since || t) > this.blockedMs);
    if (due.length) {
      this.queue = this.queue.filter(q => !due.includes(q));
      for (const q of due) if (this.valid(q)) this.show(q, { silent: false });
    }
    if (this.paused()) this.flush();
  }

  // tudo que esperava sai agora: 1 aviso se for um, ou um aviso só resumindo se forem vários (sempre em silêncio)
  flush() {
    const list = this.queue.filter(q => this.valid(q)); this.queue = [];
    if (!list.length) return 0;
    if (list.length === 1) { this.show(list[0], { silent: true }); return 1; }
    const first = list[0];
    this.show({ key: 'gate:group', title: 'Bancada', body: `${list.length} avisos esperaram a sua pausa — abra "Quem precisa de mim"`, payload: first.payload, group: true }, { silent: true });
    return list.length;
  }

  clear() { this.queue = []; }
}

module.exports = { NotifyGate, PAUSE_MS, BLOCKED_MS, MAX_QUEUE };
