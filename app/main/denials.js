// Cartão "a IA foi barrada" (v1.0 perm, E3/T3.2 + T3.3, D-2): no modo automático o Claude Code revisa cada ação com um classificador
// e barra o que parece perigoso. Quando isso acontece ele dispara o hook PermissionDenied (Claude Code >= 2.1.89; campos conferidos
// na documentação oficial: tool_name, tool_input, tool_use_id, reason, permission_mode). Aqui a Bancada vira cartão em português:
// "A IA tentou X e foi barrada porque Y." Botões: [Entendi] e, só no nível intermediário, [Deixar desta vez].
// "Deixar desta vez" NÃO desliga nada: cola no terminal uma frase em que a pessoa autoriza AQUELA ação (a documentação diz que o
// classificador lê a autorização dita na conversa como aprovação de uma ação). O texto colado é exatamente o que o cartão mostra.
// Segurança: tudo que vem do hook é texto puro, sem controle/invisíveis, com teto; nada é executado aqui.
// Memória: no máximo MAX_OPEN cartões (3 por terminal); somem ao dispensar, ao fechar o terminal, num novo pedido do usuário ou em 1 h.
'use strict';
const crypto = require('crypto');
const { describeInput, plain } = require('./perm');

const MAX_OPEN = 20;
const PER_TERM = 3;
const MAX_WHAT = 500;
const MAX_ALLOW_LINE = 300;
const TTL_MS = 60 * 60 * 1000;
const ID_RE = /^d[0-9a-f]{12}$/;

function err(msg, code) { const e = new Error(msg); e.code = code; return e; }
const one = (s, n) => plain(s).replace(/\s+/g, ' ').trim().slice(0, n);

// o que o classificador citou (entre colchetes) → frase simples. Categorias conferidas em auto-mode-config da documentação oficial.
const POLICIES = {
  'destructive or unwanted actions': 'podia apagar ou estragar algo que não dá para desfazer',
  'irreversible local destruction': 'ia apagar arquivos de um jeito que não tem volta',
  'sensitive information leakage': 'podia mandar informação sensível (senha, chave, dado pessoal) para fora do computador',
  'unauthorized access': 'tentava acessar algo que você não autorizou',
  'undermining oversight': 'mexia no que serve para você acompanhar e controlar a IA',
  'unsanctioned communication': 'ia enviar uma mensagem ou publicar algo em seu nome sem você pedir',
  'data exfiltration': 'ia enviar seus dados para fora do computador',
  'containment escape': 'tentava sair do ambiente em que a IA deve ficar',
};
function explain(reason) {
  const r = one(reason, 300);
  if (/^Auto mode could not evaluate/i.test(r)) return 'o verificador automático não conseguiu avaliar se era seguro e barrou por precaução';
  if (/Classifier unavailable/i.test(r)) return 'o verificador automático ficou indisponível e, por precaução, barrou';
  const m = /\[([^\]]{1,80})\]/.exec(r);
  if (m) { const k = m[1].trim().toLowerCase(); return POLICIES[k] || `o verificador automático achou arriscado (categoria: ${one(m[1], 60)})`; }
  return 'o verificador automático achou que era arriscado';
}

class Denials {
  // onChange(lista) · now · level() => 'iniciante' | 'intermediario' · paste(termId, texto) => bool (cola + Enter, só se o Claude está no terminal)
  // info(termId) => { project } · isLive?(termId)
  constructor({ onChange = () => {}, now = Date.now, level = () => 'iniciante', paste = () => false, info = () => ({}) } = {}) {
    Object.assign(this, { onChange, now, level, paste, info });
    this.open = new Map();      // id -> cartão
    this.deb = null;
  }

  // evento do hook (hooks.js → index.js). PermissionDenied abre; UserPromptSubmit do mesmo terminal limpa (a pessoa já seguiu).
  onEvent(term, ev) {
    if (!ev) return;
    if (ev.event === 'PermissionDenied' && ev.denied) this.add(term, ev.denied, ev.at);
    else if (ev.event === 'UserPromptSubmit' || ev.event === 'SessionEnd') this.dropTerm(term);
  }

  add(term, d, at = null) {
    const tool = one(d.tool, 60) || 'uma ferramenta';
    let what = d.input ? describeInput(tool, d.input) : '';
    what = plain(what).replace(/\s+/g, ' ').trim();
    if (what.length > MAX_WHAT) what = what.slice(0, MAX_WHAT - 1) + '…';
    // a frase "eu autorizo" cita a ação: só o comando (nunca a descrição que a IA escreveu junto, que viraria fala da pessoa)
    // e só se couber inteiro na frase — autorizar um começo cortado faria o Claude repetir o comando todo como autorizado
    let allowWhat = d.input ? (tool === 'Bash' ? plain(d.input.command) : plain(describeInput(tool, d.input))) : '';
    allowWhat = allowWhat.replace(/\s+/g, ' ').trim();
    const allowOk = allowWhat.length <= MAX_ALLOW_LINE;
    const why = explain(d.reason);
    // a mesma ação barrada de novo (o Claude insiste): um cartão só, com contagem
    for (const c of this.open.values()) if (c.term === term && c.tool === tool && c.what === what) { c.count++; c.at = this.now(); this.touch(); return c.id; }
    const mine = [...this.open.values()].filter(c => c.term === term).sort((a, b) => a.at - b.at);
    while (mine.length >= PER_TERM) this.open.delete(mine.shift().id);
    if (this.open.size >= MAX_OPEN) this.open.delete([...this.open.values()].sort((a, b) => a.at - b.at)[0].id);
    const id = 'd' + crypto.randomBytes(6).toString('hex');
    const inf = this.info(term) || {};
    this.open.set(id, { id, term, project: inf.project || null, tool, what, allowWhat: allowOk ? allowWhat : '', allowOk, why, count: 1, at: this.now() });
    this.touch();
    return id;
  }

  sweep() { const lim = this.now() - TTL_MS; for (const [id, c] of this.open) if (c.at < lim) this.open.delete(id); }

  list() {
    this.sweep();
    const canAllow = this.level() === 'intermediario';
    return [...this.open.values()].sort((a, b) => a.at - b.at).map(c => ({ ...c, canAllow: canAllow && c.allowOk, say: canAllow && c.allowOk ? this.allowText(c) : null }));
  }

  dismiss(id) {
    if (!ID_RE.test(String(id))) throw err('cartão inválido', 'INVALID');
    if (!this.open.delete(String(id))) throw err('esse cartão já foi fechado', 'GONE');
    this.touch(); return true;
  }

  // a frase colada é a que o cartão mostra: "Eu autorizo, só desta vez: <ferramenta>: <ação>. Pode tentar de novo."
  allowText(c) { return `Eu autorizo, só desta vez, que você faça isto: ${c.tool}${c.allowWhat ? ': ' + c.allowWhat : ''}. Pode tentar de novo.`; }
  allowOnce(id) {
    if (this.level() !== 'intermediario') throw err('no nível iniciante a Bancada não deixa passar o que o verificador barrou', 'FORBIDDEN');
    if (!ID_RE.test(String(id))) throw err('cartão inválido', 'INVALID');
    const c = this.open.get(String(id));
    if (!c) throw err('esse cartão já foi fechado', 'GONE');
    if (!c.allowOk) throw err('a ação é longa demais para autorizar por uma frase: se quiser, autorize você mesmo no terminal', 'TOO_LONG');
    const text = this.allowText(c);
    if (!this.paste(c.term, text)) throw err('o Claude não está aberto neste terminal: nada foi enviado', 'NO_CLAUDE');
    this.open.delete(c.id); this.touch();
    return { text };
  }

  dropTerm(term) { let n = 0; for (const [id, c] of this.open) if (c.term === term) { this.open.delete(id); n++; } if (n) this.touch(); }

  touch() {
    if (this.deb) return;
    this.deb = setTimeout(() => { this.deb = null; try { this.onChange(this.list()); } catch {} }, 40);
    if (this.deb.unref) this.deb.unref();
  }
  stop() { clearTimeout(this.deb); this.deb = null; }
}

module.exports = { Denials, explain, MAX_OPEN, PER_TERM, TTL_MS };
