// v1.0 cel (E9/T9.2): "Pedir tarefa" no celular. O texto vem do ditado do teclado do celular (sem HTTPS, sem microfone web).
// Regra: o celular nunca pode mais do que digitar no terminal. Aqui o texto é validado com rigor, colado no terminal do
// projeto (bracketed paste) e, no nível iniciante, NUNCA recebe Enter. No intermediário o Enter só vale se o botão
// "Enviar já" pedir. Terminal de login das IAs e terminal arquivado nunca são alvo.
'use strict';
const { TOKEN } = require('./ai-main');

const MAX_TASK = 2000;
const QUIET_MS = 1500;        // saída do terminal parada por este tempo = a IA terminou de abrir
const OPEN_WAIT_MS = 12000;   // espera máxima por um terminal recém-aberto
// controles C0 (inclui Enter, Tab, ESC), DEL, C1, separadores de linha/parágrafo, e marcadores bidi que escondem texto
const CONTROL_RE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u202a-\\u202e\\u2066-\\u2069]');
const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;

function bad(msg) { return Object.assign(new Error(msg), { code: 'INVALID' }); }

// devolve o texto limpo ou lança INVALID (mensagem em português simples, para o campo do celular)
function validateTask(text) {
  if (typeof text !== 'string') throw bad('Escreva a tarefa.');
  const t = text.trim();
  if (!t) throw bad('Escreva a tarefa.');
  if (t.length > MAX_TASK) throw bad(`A tarefa passou de ${MAX_TASK} letras. Encurte ou divida em duas.`);
  if (CONTROL_RE.test(t)) throw bad('A tarefa tem quebra de linha ou caractere especial. Escreva em uma linha só.');
  return t;
}

// args vindos do celular: [{ text, projectId?, enter? }]. Qualquer campo a mais é ignorado.
function parseArgs(args) {
  const o = Array.isArray(args) && args.length === 1 && args[0] && typeof args[0] === 'object' ? args[0] : null;
  if (!o) throw bad('Pedido inválido.');
  const text = validateTask(o.text);
  let projectId = null;
  if (o.projectId != null && o.projectId !== 'chat') {
    if (typeof o.projectId !== 'string' || !ID_RE.test(o.projectId)) throw bad('Projeto inválido.');
    projectId = o.projectId;
  }
  return { text, projectId, enter: o.enter === true };
}

// deps: { store, ptys, startPty(row), createChat(), chatTerminals(), level(), newId(), sleep(ms), now() }
function createPedirTarefa(deps) {
  const sleep = deps.sleep || ((ms) => new Promise(r => setTimeout(r, ms)));
  const now = deps.now || Date.now;
  const live = () => new Set(deps.ptys.list().map(t => t.id));
  const usable = (rows, liveSet) => rows.filter(r => !/^ai-login-/.test(r.id) && liveSet.has(r.id));

  async function waitQuiet(id) {
    const t0 = now();
    while (now() - t0 < OPEN_WAIT_MS) {
      await sleep(300);
      const last = deps.ptys.lastOutput(id);
      if (last && now() - last >= QUIET_MS) return true;
    }
    return false;
  }

  return async function pedirTarefa(...args) {
    const { text, projectId, enter } = parseArgs(args);
    // iniciante (ou nível ainda não escolhido): sem Enter, sempre. A pessoa confere no terminal e aperta Enter.
    const sendEnter = enter && deps.level() === 'intermediario';
    const liveSet = live();
    let row = null; let created = false;
    if (projectId) {
      const p = deps.store.getProject(projectId);
      if (!p) throw bad('Projeto não encontrado.');
      row = usable(deps.store.listTerminals(projectId).filter(t => t.startup === 'bancada:claude' || t.startup === 'bancada:codex' || t.startup === 'bancada:agy' || !t.startup), liveSet)[0] || null;
      if (!row) {
        const id = deps.newId();
        const ai = deps.mainAi ? deps.mainAi() : 'claude';   // 1.0.5: IA principal (claude | codex | google)
        deps.store.saveTerminal({ id, project_id: projectId, name: ai, cwd: null, startup: TOKEN[ai] || 'bancada:claude', skip_perms: false });
        row = deps.store.getTerminal(id); created = true;
      }
    } else {
      row = usable(deps.chatTerminals(), liveSet)[0] || null;
      if (!row) { row = deps.createChat(); created = true; }
    }
    if (created) {
      await deps.startPty(row);
      await waitQuiet(row.id);
    }
    if (!deps.ptys.paste(row.id, text)) throw bad('Não consegui colar no terminal. Abra o terminal e tente de novo.');
    if (sendEnter) deps.ptys.write(row.id, '\r');
    return { termId: row.id, projectId: row.project_id, created, enter: sendEnter };
  };
}

module.exports = { validateTask, parseArgs, createPedirTarefa, MAX_TASK };
