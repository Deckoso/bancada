// Dividir tarefa entre agentes (v1.0, E6 "orq", D-9): a IA propõe 2 a 5 partes pela ferramenta MCP `dividir`, a pessoa edita e
// aprova no cartão, e cada parte vira uma Tarefa isolada (git worktree, worktrees.js) com terminal próprio e a instrução colada.
// Juntar cada parte é o "Concluir" da Tarefa isolada (merge local, com revisão): nada aqui faz merge nem push.
// Segurança: o texto da IA só vira ação depois do clique (D-1); a instrução que vai ao terminal passa por limpeza de controles
// (um ESC dentro dela poderia fechar a colagem e virar teclas digitadas); criar/juntar só no computador (LOCAL_ONLY pelo celular).
// Memória: no máximo MAX_ACTIVE partes abertas ao mesmo tempo; UM temporizador (a entrega da instrução) que só existe enquanto
// há instrução esperando o terminal ficar pronto; tabelas limpas ao abrir.
'use strict';
const crypto = require('crypto');
const { resolveProject } = require('./chat-brief');

const MAX_ACTIVE = 5;                 // partes abertas ao mesmo tempo, somando todas as divisões (RAM)
const MIN_PARTES = 2;
const MAX_TITULO = 60;
const MAX_INSTRUCAO = 2000;
const MAX_ARQUIVOS = 8;
const MAX_ARQUIVO = 160;
const MAX_TOTAL = 12000;              // soma de tudo o que a IA manda no cartão
const MAX_PEDIDO = 4000;
const STABLE_MS = 2000;               // a caixa de pedido do Claude está na tela há tanto tempo (a tela dele nunca fica parada: redesenha ~2×/s)
const NON_CLAUDE_MS = 6000;           // Codex/Google: sem marca na tela conhecida; espera a pty existir e um tempo
const GIVE_UP_MS = 10 * 60 * 1000;    // a pessoa pode demorar (o Claude pergunta se confia na pasta nova); depois, botão "Colar instrução"
const TICK_MS = 1000;
const KEEP_MS = 14 * 24 * 3600 * 1000;
const TOKENS = { claude: 'bancada:claude', codex: 'bancada:codex', agy: 'bancada:agy' };
const ENGINE_LABEL = { claude: 'Claude', codex: 'Codex', agy: 'Google (agy)' };

const uid = () => crypto.randomBytes(8).toString('hex');
class OrqError extends Error { constructor(msg, code) { super(msg); this.code = code || 'ERR'; } }

// texto de uma linha (títulos, nomes de arquivo): sem controles, espaços normais
const line = (s, n) => String(s == null ? '' : s).replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// texto de várias linhas (instrução): mantém \n, tira todo o resto dos controles (inclusive ESC)
const block = (s, n) => String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, n);
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// ---------- o Claude está pronto para receber texto? (função pura, sobre o fim da tela da pty) ----------
// O hook SessionStart NÃO serve de sinal (hook.js só imprime o contexto e não grava evento): o único aviso confiável é a própria tela.
// Pronta = a última marca da tela é a da caixa de pedido (rodapé "shift+tab to cycle" / "? for shortcuts" /
// "Try …"), e não a do diálogo "confiar nesta pasta" ("Enter to confirm"). O texto da pty vem sem espaços (movimentos de cursor).
const stripAnsi = (s) => String(s || '').replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]/g, '').replace(/\x1b[()][0-9A-Za-z]/g, '');
function claudeScreenReady(tail) {
  const t = stripAnsi(String(tail || '').slice(-6000)).replace(/\s+/g, '').toLowerCase();
  const main = Math.max(t.lastIndexOf('shift+tabtocycle'), t.lastIndexOf('?forshortcuts'), t.lastIndexOf('try"'), t.lastIndexOf('bypasspermissions'));
  const dialog = Math.max(t.lastIndexOf('entertoconfirm'), t.lastIndexOf('trustthisfolder'), t.lastIndexOf('esctocancel'));
  return main >= 0 && main > dialog;
}

// ---------- a IA (e não o shell) está em primeiro plano? (função pura; o index.js passa a pty e os hooks) ----------
// A instrução de uma parte é texto escrito pela IA. Colada + Enter num terminal que voltou a ser o shell (a IA saiu, não abriu,
// caiu), $(...) dentro dela roda como comando. Mac/Linux: pelo nome do programa em primeiro plano (o Claude nativo aparece como
// a versão, 2.1.319); Codex/Google: qualquer programa que não seja um shell. Windows: o primeiro plano não é conhecido — só o
// Claude, e só com os hooks dele vivos naquele terminal; Codex/Google no Windows não recebem colagem automática.
const SHELL_FG = /^-?(zsh|bash|sh|dash|fish|ksh|mksh|tcsh|csh|login|pwsh|powershell|cmd)(\.exe)?$/i;
const CLAUDE_FG = (n) => /^claude$/i.test(n) || /^\d+\.\d+\.\d+$/.test(n);
function agentInFront(id, engine, { foreground, alive, hookOf, win = false }) {
  if (!alive(id)) return false;
  if (win) return engine === 'claude' && !!hookOf(id);
  let fg = ''; try { fg = String(foreground(id) || ''); } catch {}
  if (!fg || SHELL_FG.test(fg)) return false;
  return engine === 'claude' ? CLAUDE_FG(fg) : true;
}

// ---------- o que a IA manda: validação (função pura) ----------
function normPartes(args, { min = MIN_PARTES } = {}) {
  args = args && typeof args === 'object' ? args : {};
  const raw = Array.isArray(args.partes) ? args.partes : [];
  if (raw.length < min) throw new OrqError(min > 1 ? `Divida em ${MIN_PARTES} a ${MAX_ACTIVE} partes. Se o pedido cabe numa parte só, não use esta ferramenta: faça direto.` : 'Nenhuma parte.', 'FEW');
  if (raw.length > MAX_ACTIVE) throw new OrqError(`No máximo ${MAX_ACTIVE} partes por vez (cada uma abre uma cópia do projeto e uma IA). Agrupe as menores.`, 'MANY');
  let total = 0;
  const partes = raw.map((p, i) => {
    p = p && typeof p === 'object' ? p : {};
    const titulo = line(p.titulo, MAX_TITULO); const instrucao = block(p.instrucao, MAX_INSTRUCAO);
    if (!titulo) throw new OrqError(`A parte ${i + 1} está sem "titulo".`, 'BAD');
    if (instrucao.length < 10) throw new OrqError(`A parte ${i + 1} ("${titulo}") está sem "instrucao" clara (diga o que fazer, em pelo menos uma frase).`, 'BAD');
    const arquivos = (Array.isArray(p.arquivos) ? p.arquivos : []).map(a => line(a, MAX_ARQUIVO)).filter(Boolean).slice(0, MAX_ARQUIVOS);
    total += titulo.length + instrucao.length + arquivos.join('').length;
    return { idx: i, titulo, instrucao, arquivos };
  });
  if (total > MAX_TOTAL) throw new OrqError('As partes ficaram grandes demais para o cartão. Encurte as instruções (cada parte deve dizer só o que é dela).', 'BIG');
  return partes;
}

// o que vai colado no terminal de cada parte (a pessoa vê e pode editar antes de apertar Enter, no nível iniciante)
// nome de branch vem do repositório (base) e vai num texto colado no terminal: só caracteres comuns (como no resolveText)
const branchName = (b) => String(b || '').replace(/[^A-Za-z0-9._/-]/g, '').slice(0, 80);
function instructionText({ parte, n, total, branch, base, titulo }) {
  branch = branchName(branch) || 'desta tarefa'; base = branchName(base);
  const out = [`Você é a parte ${n} de ${total} de uma tarefa dividida pela Bancada${titulo ? `: "${line(titulo, 80)}"` : ''}.`,
    `Trabalhe SÓ na sua parte, nesta cópia isolada do projeto (branch ${branch}). As outras partes rodam ao mesmo tempo em outras cópias: não mexa no que é delas.`,
    '', `Sua parte: ${parte.titulo}`, parte.instrucao];
  if (parte.arquivos && parte.arquivos.length) out.push('', `Arquivos prováveis: ${parte.arquivos.join(', ')}`);
  out.push('', `Ao terminar: faça commit nesta branch e conte em 3 linhas o que fez. Não faça merge, não faça push${base ? ` e não mexa na branch ${base}` : ''}.`);
  return out.join('\n').slice(0, 4000);
}

function resolveText({ branch, base, files }) {
  const b = branchName(base) || 'a branch principal'; branch = branchName(branch) || 'desta tarefa';
  const f = (files || []).map(x => line(x, 120)).filter(Boolean).slice(0, 10);
  return [`Ao juntar esta tarefa em ${b} houve conflito${f.length ? ` nestes arquivos: ${f.join(', ')}` : ''}.`,
    `Resolva aqui, nesta cópia (branch ${branch}): 1) rode "git merge ${b}" e resolva os conflitos mantendo o que as duas partes querem;`,
    '2) rode os testes, se houver; 3) faça commit. Não mexa fora desta cópia e não faça push.'].join('\n');
}

const dividirPrompt = (pedido) => ['Quero dividir este pedido em tarefas que rodam ao mesmo tempo, cada uma numa cópia isolada do projeto.',
  'Use a ferramenta mcp__bancada__dividir para propor de 2 a 5 partes independentes (título curto, instrução clara e os arquivos prováveis de cada uma; evite partes que mexam nos mesmos arquivos).',
  'Não implemente nada agora: só proponha a divisão e espere eu aprovar o cartão.', '', `Pedido: ${block(pedido, MAX_PEDIDO)}`].join('\n');

// ---------- o serviço ----------
class Orq {
  // engines() → [{ id: 'claude'|'codex'|'agy', label }] instaladas · level() → 'iniciante'|'intermediario'
  // hookState(termId) → estado do Claude naquele terminal | null · ptyAlive(id) · screen(id) → { tail } da pty (ou null)
  // paste(id, texto) · write(id, dados)
  // send(canal, dado) → tela (e celular) · open(payload) → só a tela do computador · closeTerm(id) · newId()
  // programOk(termId, engineId) → a IA (e não o shell) é o programa em primeiro plano daquele terminal. A instrução é texto
  // escrito pela IA (ferramenta dividir): colada + Enter num shell, $(...) dentro dela roda como comando. Na dúvida, não cola.
  constructor({ store, worktrees, engines = () => [{ id: 'claude', label: 'Claude' }], level = () => 'intermediario', hookState = () => null,
    ptyAlive = () => false, screen = () => null, paste = () => false, write = () => false, programOk = () => false, send = () => {}, open = () => {}, closeTerm = () => {}, newId = uid, now = Date.now,
    setI = setInterval, clearI = clearInterval, setT = setTimeout, chatProject = null, projects = null } = {}) {
    Object.assign(this, { store, worktrees, engines, level, hookState, ptyAlive, screen, paste, write, programOk, send, open, closeTerm, newId, now, setI, clearI, setT, chatProject });
    this.projects = projects || (() => store.listProjects());
    this.waiting = new Map();      // termId -> { text, enter, partId, since, sawSession, sawAt, aliveAt }
    this.timer = null; this.pushT = null;
  }
  get db() { return this.store.db; }

  start() {
    const t = this.now();
    // divisões antigas, sem nenhuma parte aberta, saem do banco
    this.db.prepare("DELETE FROM split_parts WHERE split_id IN (SELECT id FROM splits WHERE created_at < ?) AND (task_id IS NULL OR task_id NOT IN (SELECT id FROM tasks WHERE status IN ('active','orphan')))").run(t - KEEP_MS);
    this.db.prepare('DELETE FROM splits WHERE id NOT IN (SELECT split_id FROM split_parts)').run();
    return this;
  }
  stop() { if (this.timer) this.clearI(this.timer); this.timer = null; clearTimeout(this.pushT); this.pushT = null; this.waiting.clear(); }

  // ---------- quantas partes estão abertas ----------
  activeCount() {
    return this.db.prepare("SELECT COUNT(*) c FROM split_parts p JOIN tasks t ON t.id = p.task_id WHERE t.status IN ('active','orphan')").get().c;
  }

  // ---------- o cartão (D-1: nada acontece antes do clique) ----------
  // ctx = { project, term }. Lança erro (o texto vai para o Claude) se o pedido não serve.
  card(kind, args, ctx = {}) {
    if (kind !== 'dividir') throw new OrqError(`ferramenta desconhecida: ${kind}`);
    args = args && typeof args === 'object' ? args : {};
    let pid = ctx.project && ctx.project !== this.chatProject ? ctx.project : null;
    if (args.projeto) { const p = resolveProject(this.projects(), args.projeto); if (p) pid = p.id; else if (!pid) throw new OrqError('Não achei esse projeto. Use mcp__bancada__projetos para ver os nomes.'); }
    const project = pid ? this.store.getProject(pid) : null;
    if (!project || project.system) throw new OrqError('Dividir só funciona dentro de um projeto: diga o "projeto" (use mcp__bancada__projetos para ver os nomes) ou abra o terminal dele.');
    if (!(project.paths || [])[0]) throw new OrqError('Este projeto não tem pasta: a divisão precisa de um repositório git.');
    const term = ctx.term ? this.store.getTerminal(ctx.term) : null;
    if (term && term.cwd && this.store.taskByPath(term.cwd)) throw new OrqError('Este terminal já é uma parte de uma tarefa dividida: não divida de novo por aqui. Termine a sua parte.');
    const livre = MAX_ACTIVE - this.activeCount();
    if (livre < MIN_PARTES) throw new OrqError(`Já há ${MAX_ACTIVE - livre} partes abertas (o máximo é ${MAX_ACTIVE} ao mesmo tempo). Peça à pessoa para juntar ou descartar alguma antes.`, 'LIMIT');
    const partes = normPartes(args);
    if (partes.length > livre) throw new OrqError(`Só cabem mais ${livre} partes agora (máximo ${MAX_ACTIVE} abertas ao mesmo tempo). Reduza a divisão para ${livre} ou menos.`, 'LIMIT');
    const eng = this.engines().filter(e => TOKENS[e.id]);
    const fromTerm = term && Object.entries(TOKENS).find(([, tk]) => tk === term.startup);
    const engine = fromTerm && eng.some(e => e.id === fromTerm[0]) ? fromTerm[0] : (eng.some(e => e.id === 'claude') ? 'claude' : (eng[0] && eng[0].id) || 'claude');
    return { svc: 'orq', acao: 'dividir', args: { projeto: { id: project.id, nome: line(project.name, 80) }, titulo: line(args.titulo, 80) || 'Tarefa dividida', partes,
      engines: eng.map(e => ({ id: e.id, label: e.label || ENGINE_LABEL[e.id] })), engine, nivel: this.level(), max: MAX_ACTIVE, livre } };
  }

  // o clique. Retorna { ok, text } ou { retry:true, text } (a tela mostra o aviso e o cartão continua aberto)
  async confirm(card, payload, termId, { remote = false } = {}) {
    payload = payload && typeof payload === 'object' ? payload : {};
    if (payload.acao !== 'confirmar') return { ok: true, text: 'A pessoa NÃO aprovou a divisão. Não insista: siga por aqui, sem dividir, ou pergunte o que ela prefere.' };
    if (remote) throw Object.assign(new Error('Criar as tarefas só se confirma no computador (cada parte abre uma cópia do projeto e uma IA).'), { code: 'LOCAL_ONLY' });
    const a = card.args;
    const project = this.store.getProject(a.projeto.id);
    if (!project) return { ok: false, text: 'O projeto não existe mais.' };
    // o que a pessoa editou: só título e instrução de partes que já existiam no cartão; remover = não mandar a parte
    const sent = Array.isArray(payload.partes) ? payload.partes : [];
    const chosen = [];
    for (const s of sent.slice(0, MAX_ACTIVE)) {
      const orig = a.partes.find(p => p.idx === (s && s.idx));
      if (!orig || chosen.some(c => c.idx === orig.idx)) continue;
      const titulo = line(s.titulo, MAX_TITULO) || orig.titulo; const instrucao = block(s.instrucao, MAX_INSTRUCAO) || orig.instrucao;
      chosen.push({ idx: orig.idx, titulo, instrucao, arquivos: orig.arquivos });
    }
    if (!chosen.length) return { ok: true, text: 'A pessoa removeu todas as partes: nada foi criado. Pergunte o que ela prefere.' };
    if (chosen.length > MAX_ACTIVE - this.activeCount()) return { ok: false, retry: true, text: `Só cabem mais ${MAX_ACTIVE - this.activeCount()} partes agora (máximo ${MAX_ACTIVE} abertas). Remova partes do cartão ou junte alguma tarefa antes.` };
    const eng = this.engines().filter(e => TOKENS[e.id]);
    const engineId = TOKENS[payload.engine] && eng.some(e => e.id === payload.engine) ? payload.engine : a.engine;
    if (!eng.some(e => e.id === engineId)) return { ok: false, retry: true, text: 'Nenhuma IA instalada para abrir as partes. Instale uma em Ajustes → Assistentes de IA.' };
    const created = [];
    try {
      for (const [i, parte] of chosen.entries()) {
        const base = `${slug(parte.titulo).slice(0, 24) || 'parte'}-${i + 1}`.slice(0, 40);
        let r;
        try { r = await this.worktrees.create(project, { name: base, copyEnv: true }); }
        catch (e) { if (e.code !== 'EXISTS') throw e; r = await this.worktrees.create(project, { name: `${base.slice(0, 34)}-${uid().slice(0, 4)}`, copyEnv: true }); }
        created.push({ parte, task: r.task });
      }
    } catch (e) {
      for (const c of created) { try { await this.worktrees.discard(c.task.id, { beforeRemove: (t) => this.closeTaskTerms(t) }); } catch {} }
      this.push();
      return { ok: false, retry: true, text: String(e.message || e).replace(/^\[[A-Z_]+\]\s*/, '').slice(0, 400) };
    }
    const enter = this.level() === 'intermediario';
    const splitId = uid(); const t = this.now(); const termIds = [];
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO splits (id,project_id,title,engine,enter,created_at) VALUES (?,?,?,?,?,?)').run(splitId, project.id, a.titulo, engineId, enter ? 1 : 0, t);
      created.forEach(({ parte, task }, i) => {
        const tid = this.newId();
        this.store.saveTerminal({ id: tid, project_id: project.id, name: line(`parte ${i + 1} · ${parte.titulo}`, 40), cwd: task.path, startup: TOKENS[engineId] });
        this.db.prepare('INSERT INTO split_parts (id,split_id,idx,title,instruction,files,task_id,term_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(uid(), splitId, i, parte.titulo, parte.instrucao, JSON.stringify(parte.arquivos), task.id, tid, t);
        termIds.push(tid);
      });
    })();
    const parts = this.db.prepare('SELECT * FROM split_parts WHERE split_id=? ORDER BY idx').all(splitId);
    for (const p of parts) this.queueInstruction(p, { enter, engineId, split: { id: splitId, title: a.titulo }, total: parts.length });
    this.open({ projectId: project.id, termIds, splitId });
    this.send('data:changed', { kind: 'tasks', project_id: project.id });
    this.push();
    const nomes = created.map(c => `${c.task.branch}`).join(', ');
    return { ok: true, text: `A pessoa aprovou. Criei ${created.length} tarefa(s) isolada(s) (${nomes}), cada uma com um terminal de ${ENGINE_LABEL[engineId]} próprio e a instrução da parte ${enter ? 'enviada' : 'colada, esperando ela conferir e apertar Enter'}. Não faça o trabalho das partes por aqui: elas rodam nos outros terminais e a pessoa acompanha no painel "Tarefa dividida". Avise isso em uma frase.` };
  }
  dismissed() { /* nada foi gravado antes do clique */ }

  closeTaskTerms(task) { for (const t of this.store.terminalsByCwd(task.path)) this.closeTerm(t.id); }

  // ---------- entregar a instrução quando o terminal ficar pronto ----------
  queueInstruction(part, { enter, engineId, split, total }) {
    const task = this.store.getTask(part.task_id);
    if (!task) return;
    const text = instructionText({ parte: { titulo: part.title, instrucao: part.instruction, arquivos: safeJson(part.files, []) }, n: part.idx + 1, total, branch: task.branch, base: task.base_branch, titulo: split && split.title });
    this.wait(part.term_id, { text, enter, partId: part.id, claude: engineId === 'claude', engine: engineId });
  }
  wait(termId, o) {
    this.waiting.set(termId, { ...o, since: this.now(), aliveAt: 0, readyAt: 0 });
    if (!this.timer) { this.timer = this.setI(() => this.tick(), TICK_MS); if (this.timer && this.timer.unref) this.timer.unref(); }
  }
  tick() {
    const t = this.now();
    for (const [termId, w] of [...this.waiting]) {
      if (t - w.since > GIVE_UP_MS) { this.waiting.delete(termId); this.push(); continue; }   // o painel oferece "Colar instrução"
      const alive = this.ptyAlive(termId);
      if (alive && !w.aliveAt) w.aliveAt = t;
      let ready = false;
      if (alive) { if (w.claude) { const sc = this.screen(termId); if (sc && claudeScreenReady(sc.tail)) { if (!w.readyAt) w.readyAt = t; ready = t - w.readyAt >= STABLE_MS; } else w.readyAt = 0; } else ready = t - w.aliveAt >= NON_CLAUDE_MS; }
      if (!ready) continue;
      this.waiting.delete(termId);
      // a IA saiu (o terminal voltou a ser o shell): não cola. O painel oferece "Colar instrução" depois que ela for aberta de novo
      if (!this.programOk(termId, w.engine || (w.claude ? 'claude' : null))) { this.push(); continue; }
      this.deliver(termId, w.text, w.enter, w.partId, w.engine || (w.claude ? 'claude' : null));
    }
    if (!this.waiting.size && this.timer) { this.clearI(this.timer); this.timer = null; }
  }
  deliver(termId, text, enter, partId, engine = null) {
    const ok = this.programOk(termId, engine) && !!this.paste(termId, text);
    if (ok && partId) this.db.prepare('UPDATE split_parts SET delivered=1 WHERE id=?').run(partId);
    // Enter 120 ms depois, como as outras colagens da Bancada (a TUI precisa terminar de ler a colagem) — e só se a IA
    // continua em primeiro plano (conferido de novo: ela pode ter saído entre a colagem e o Enter)
    if (ok && enter) { const x = this.setT(() => { if (this.ptyAlive(termId) && this.programOk(termId, engine)) this.write(termId, '\r'); }, 120); if (x && x.unref) x.unref(); }
    this.push();
    return ok;
  }

  // ---------- estado de cada parte ----------
  touch() { this.push(); }
  push() {
    if (this.pushT) return;
    this.pushT = this.setT(() => { this.pushT = null; try { this.send('orq:changed', { at: this.now() }); } catch {} }, 250);
    if (this.pushT && this.pushT.unref) this.pushT.unref();
  }

  view(p, split) {
    const task = p.task_id ? this.store.getTask(p.task_id) : null;
    const term = this.store.getTerminal(p.term_id);
    const st = this.hookState(p.term_id);
    const conflict = safeJson(p.conflict, null);
    let estado; let nota = '';
    if (!task || task.status === 'discarded') estado = 'descartada';
    else if (task.status === 'done') estado = 'juntada';
    else if (task.status === 'orphan') { estado = 'sem-pasta'; nota = 'A pasta desta tarefa sumiu. Só dá para descartar o registro.'; }
    else {
      const started = !!p.started || (!!st && st !== 'idle');
      if (started && !p.started) this.db.prepare('UPDATE split_parts SET started=1 WHERE id=?').run(p.id);
      if (conflict) { estado = 'conflito'; nota = 'A parte mexe nos mesmos trechos que a branch principal. Nada foi alterado.'; }
      else if (!started) {
        if (p.delivered) { estado = 'esperando'; nota = split.enter ? 'A instrução foi enviada.' : 'A instrução está colada no terminal: confira e aperte Enter para a IA começar.'; }
        else if (this.waiting.has(p.term_id)) { estado = 'preparando'; nota = 'Abrindo a IA…'; }
        else { estado = 'esperando'; nota = 'A instrução ainda não foi colada. Use "Colar instrução".'; }
      } else if (st === 'working' || st === 'background') estado = 'trabalhando';
      else if (st === 'waiting' || st === 'auth' || st === 'limit' || st === 'error') { estado = 'esperando'; nota = st === 'waiting' ? 'A IA parou esperando uma resposta sua.' : st === 'limit' ? 'Limite de uso atingido.' : st === 'auth' ? 'Precisa entrar de novo (login).' : 'Erro na resposta da IA.'; }
      else estado = 'pronta';
    }
    return { id: p.id, n: p.idx + 1, titulo: p.title, instrucao: p.instruction, arquivos: safeJson(p.files, []), estado, nota, hook: st || null,
      taskId: p.task_id, branch: task ? task.branch : null, base: task ? task.base_branch : null, path: task && task.status === 'active' ? task.path : null,
      termId: term ? p.term_id : null, conflito: conflict, aberta: !!task && (task.status === 'active' || task.status === 'orphan') };
  }

  // projectId opcional. Só entram divisões com parte aberta (as terminadas somem sozinhas do painel).
  list({ projectId = null } = {}) {
    const rows = projectId ? this.db.prepare('SELECT * FROM splits WHERE project_id=? ORDER BY created_at DESC LIMIT 20').all(projectId)
      : this.db.prepare('SELECT * FROM splits ORDER BY created_at DESC LIMIT 20').all();
    const out = [];
    for (const s of rows) {
      const parts = this.db.prepare('SELECT * FROM split_parts WHERE split_id=? ORDER BY idx').all(s.id).map(p => this.view(p, s));
      if (!parts.some(p => p.aberta)) continue;
      const proj = this.store.getProject(s.project_id);
      out.push({ id: s.id, projeto: s.project_id, projeto_nome: proj ? proj.name : '', titulo: s.title, engine: s.engine, enter: !!s.enter, nivel: this.level(), criada: s.created_at, partes: parts });
    }
    return out;
  }

  partOf(partId) {
    const p = this.db.prepare('SELECT * FROM split_parts WHERE id=?').get(String(partId));
    if (!p) throw new OrqError('essa parte não existe mais', 'GONE');
    const s = this.db.prepare('SELECT * FROM splits WHERE id=?').get(p.split_id);
    return { p, s, task: p.task_id ? this.store.getTask(p.task_id) : null };
  }

  // reenvia a instrução (sem Enter): para quando a entrega não aconteceu ou a pessoa fechou o terminal e reabriu
  pasteInstruction(partId) {
    const { p, s, task } = this.partOf(partId);
    if (!task || task.status !== 'active') throw new OrqError('essa tarefa não está mais aberta', 'GONE');
    if (!this.ptyAlive(p.term_id)) throw new OrqError('abra o terminal desta parte primeiro (botão "Ver terminal")', 'NO_TERM');
    if (!this.programOk(p.term_id, s.engine)) throw new OrqError('a IA não está aberta neste terminal: abra a IA nele primeiro (a instrução não é colada no shell)', 'NO_AGENT');
    const total = this.db.prepare('SELECT COUNT(*) c FROM split_parts WHERE split_id=?').get(s.id).c;
    const text = instructionText({ parte: { titulo: p.title, instrucao: p.instruction, arquivos: safeJson(p.files, []) }, n: p.idx + 1, total, branch: task.branch, base: task.base_branch, titulo: s.title });
    if (!this.paste(p.term_id, text)) throw new OrqError('não consegui colar no terminal', 'NO_TERM');
    this.db.prepare('UPDATE split_parts SET delivered=1 WHERE id=?').run(p.id);
    this.push();
    return true;
  }

  // conflito: pede à IA da parte para resolver (texto colado, SEM Enter: a pessoa lê e aperta)
  askResolve(partId) {
    const { p, s, task } = this.partOf(partId);
    if (!task || task.status !== 'active') throw new OrqError('essa tarefa não está mais aberta', 'GONE');
    if (!this.ptyAlive(p.term_id)) throw new OrqError('abra o terminal desta parte primeiro (botão "Ver terminal")', 'NO_TERM');
    if (!this.programOk(p.term_id, s && s.engine)) throw new OrqError('a IA não está aberta neste terminal: abra a IA nele primeiro (o pedido não é colado no shell)', 'NO_AGENT');
    const c = safeJson(p.conflict, null);
    if (!this.paste(p.term_id, resolveText({ branch: task.branch, base: task.base_branch, files: c && c.files }))) throw new OrqError('não consegui colar no terminal', 'NO_TERM');
    return true;
  }

  // o "Concluir" da Tarefa isolada acabou (index.js chama): guarda o conflito para o painel explicar
  afterConclude(taskId, r) {
    const p = this.db.prepare('SELECT * FROM split_parts WHERE task_id=?').get(String(taskId));
    if (!p) return;
    if (r && r.conflict) this.db.prepare('UPDATE split_parts SET conflict=? WHERE id=?').run(JSON.stringify({ files: (r.files || []).slice(0, 30).map(f => line(f, 200)), at: this.now() }), p.id);
    else if (r && (r.merged || r.empty)) this.db.prepare('UPDATE split_parts SET conflict=NULL WHERE id=?').run(p.id);
    this.push();
  }
  // a pessoa tentou de novo depois de resolver: limpa o aviso antigo (o próximo "Juntar" decide)
  clearConflict(partId) { this.db.prepare('UPDATE split_parts SET conflict=NULL WHERE id=?').run(String(partId)); this.push(); return true; }

  // "Dividir em tarefas" no projeto: abre um terminal do Claude com o pedido que manda usar a ferramenta
  startDivide({ projectId, pedido }) {
    const project = this.store.getProject(projectId);
    if (!project || project.system) throw new OrqError('projeto não existe', 'INVALID');
    if (!(project.paths || [])[0]) throw new OrqError('este projeto não tem pasta', 'NO_DIR');
    const txt = block(pedido, MAX_PEDIDO); if (txt.length < 10) throw new OrqError('Descreva o pedido (pelo menos uma frase).', 'EMPTY');
    if (!this.engines().some(e => e.id === 'claude')) throw new OrqError('A divisão usa o Claude, que não está instalado. Instale em Ajustes → Assistentes de IA.', 'NO_CLAUDE');
    const termId = this.newId();
    this.store.saveTerminal({ id: termId, project_id: project.id, name: 'dividir', cwd: null, startup: TOKENS.claude });
    this.wait(termId, { text: dividirPrompt(txt), enter: this.level() === 'intermediario', partId: null, claude: true });
    this.open({ projectId: project.id, termIds: [termId], splitId: null });
    return { termId };
  }

  // tira da lista uma divisão que a pessoa não quer mais ver (não apaga tarefas: isso é o Descartar da Tarefa isolada)
  forget(splitId) {
    const open = this.db.prepare("SELECT COUNT(*) c FROM split_parts p JOIN tasks t ON t.id=p.task_id WHERE p.split_id=? AND t.status IN ('active','orphan')").get(String(splitId)).c;
    if (open) throw new OrqError('ainda há partes abertas: junte ou descarte cada uma', 'OPEN');
    this.db.prepare('DELETE FROM split_parts WHERE split_id=?').run(String(splitId));
    this.db.prepare('DELETE FROM splits WHERE id=?').run(String(splitId));
    this.push();
    return true;
  }
}

function safeJson(s, def) { try { const v = JSON.parse(s); return v == null ? def : v; } catch { return def; } }

module.exports = { Orq, OrqError, agentInFront, SHELL_FG, claudeScreenReady, normPartes, instructionText, resolveText, dividirPrompt, MAX_ACTIVE, MIN_PARTES, TOKENS };
