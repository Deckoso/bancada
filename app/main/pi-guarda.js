// Extensão "guarda" do pi, carregada pela Bancada no terminal "IA local" (BP-2026-12-04-001 E4, D-6/D-9).
// Roda DENTRO do processo do pi (cópia em <dados>/ia-local/guarda/, junto com checkpoint.js, git-safe.js e platform.js).
//
// 1. Antes de cada pedido: foto invisível da pasta (checkpoint.js). É o que torna o botão "Desfazer" possível.
// 2. Bloqueia write/edit fora da pasta do projeto (caminho resolvido de verdade, com links). bash NÃO é barreira:
//    no nível intermediário o comando roda — por isso a foto vem antes.
// 3. Limite de passos por pedido (BANCADA_PI_MAX_TURNS): passou, a tarefa para com aviso.
// 4. Estados para a Bancada (trabalhando / esperando / terminou): mesma linha que o hook do Claude grava em
//    <BANCADA_EVENTS_DIR>/<BANCADA_TERM_ID>.log ("<Evento> <ms> <json>"), lida pelo hooks.js.
// Nada aqui abre porta nem fala com a rede. Falha da guarda nunca derruba o pi: só avisa.
'use strict';
const fs = require('fs');
const path = require('path');

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const ROOT = (() => { try { return fs.realpathSync(process.env.BANCADA_PI_ROOT || process.cwd()); } catch { return path.resolve(process.cwd()); } })();
const MAX = Math.max(1, Math.min(200, Number(process.env.BANCADA_PI_MAX_TURNS) || 25));
const EVENTS = process.env.BANCADA_EVENTS_DIR || '';
const TERM = process.env.BANCADA_TERM_ID || '';

function emit(ev, payload = {}) {
  if (!EVENTS || !ID_RE.test(TERM)) return;
  try { fs.appendFileSync(path.join(EVENTS, `${TERM}.log`), `${ev} ${Date.now()} ${JSON.stringify({ hook_event_name: ev, source: 'ia-local', ...payload }).replace(/[\r\n]/g, ' ').slice(0, 8000)}\n`, { mode: 0o600 }); } catch {}
}

// dentro da pasta do projeto? (resolve links da pasta-mãe; arquivo novo ainda não existe)
function inside(p) {
  const abs = path.resolve(ROOT, String(p || ''));
  let dir = path.dirname(abs); const tail = [path.basename(abs)];
  while (!fs.existsSync(dir) && path.dirname(dir) !== dir) { tail.unshift(path.basename(dir)); dir = path.dirname(dir); }
  let real; try { real = path.join(fs.realpathSync(dir), ...tail); } catch { real = abs; }
  return real === ROOT || real.startsWith(ROOT + path.sep);
}

let ck = null;
function checkpoints() {
  if (ck === null) { try { const { Checkpoints } = require('./checkpoint'); ck = new Checkpoints({ gitBin: process.env.BANCADA_GIT || 'git' }); } catch { ck = false; } }
  return ck || null;
}

module.exports = function guarda(pi) {
  let turns = 0;
  let warnedNoGit = false;

  pi.on('before_agent_start', async (ev, ctx) => {
    turns = 0;
    emit('UserPromptSubmit');
    if (ev && ev.messageType && ev.messageType !== 'user') return;
    const c = checkpoints();
    if (!c) return;
    try {
      const r = c.snapshot(ROOT, 'antes do pedido');
      if (!r.git && !warnedNoGit) { warnedNoGit = true; ctx.ui.notify('Esta pasta não tem git: a Bancada não consegue guardar um ponto de volta. Use "Proteger com git" na barra do terminal.', 'warning'); }
    } catch (e) {
      ctx.ui.notify(`Não deu para guardar o ponto de volta (${String(e.message).slice(0, 120)}). Cuidado: o Desfazer não vai cobrir este pedido.`, 'warning');
    }
  });

  pi.on('turn_start', async (_ev, ctx) => {
    turns++;
    if (turns > MAX) {
      ctx.ui.notify(`A IA local chegou ao limite de ${MAX} passos neste pedido e foi parada. Confira as mudanças; dá para continuar com um pedido novo.`, 'warning');
      emit('Stop', { reason: 'limite' });
      ctx.abort();
    }
  });

  pi.on('tool_call', async (ev) => {
    emit('PreToolUse', { tool_name: ev.toolName });
    if ((ev.toolName === 'write' || ev.toolName === 'edit') && ev.input && typeof ev.input.path === 'string' && !inside(ev.input.path)) {
      return { block: true, reason: 'A Bancada só deixa a IA local gravar dentro da pasta do projeto.' };
    }
  });

  pi.on('tool_execution_end', async (ev) => { emit('PostToolUse', { tool_name: ev && ev.toolName }); });
  pi.on('agent_settled', async () => { emit('Stop'); });
  pi.on('session_shutdown', async () => { emit('SessionEnd'); });
};

module.exports.inside = inside;
