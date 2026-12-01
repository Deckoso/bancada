// Compatibilidade com a versão do Claude Code (v1.0 perm, E3/T3.4 — risco R1 do levantamento). A Bancada só declara, nos
// hooks que passa por --settings, os eventos que a versão INSTALADA conhece, e só liga o modo automático onde ele existe:
// um evento desconhecido faz as versões novas avisarem ("Unknown hook event ... was ignored") e, nas antigas, pode derrubar
// o arquivo de ajustes inteiro (e com ele TODOS os hooks da Bancada: estado, cartão de permissão, contexto de abertura).
//
// Fonte da tabela: CHANGELOG oficial do Claude Code (github.com/anthropics/claude-code, conferido em 01/12/2026) e a página
// de hooks da documentação. A coluna "desde" é a versão em que o evento ENTROU. Onde o changelog não registra a entrada
// (PostToolUseFailure), a versão é conservadora e está marcada como "não confirmada".
//   PreCompact 1.0.48 · SessionStart 1.0.62 · SessionEnd 1.0.85 · SubagentStart 2.0.43 · PermissionRequest 2.0.45
//   TaskCompleted 2.1.33 · PostCompact 2.1.76 · StopFailure 2.1.78 · TaskCreated 2.1.84 · PermissionDenied 2.1.89
//   modo `auto` por --permission-mode sem --enable-auto-mode: 2.1.111
// Versão desconhecida (não detectada, `claude --version` falhou) = conjunto MÍNIMO SEGURO: só o que existe desde a 1.0.85.
'use strict';
const { execFile } = require('child_process');
const fs = require('fs');

// evento -> versão em que entrou ('1.0.0' = anterior ao que o changelog guarda)
const EVENT_SINCE = Object.freeze({
  UserPromptSubmit: '1.0.0', PreToolUse: '1.0.0', PostToolUse: '1.0.0', Notification: '1.0.0', Stop: '1.0.0', SubagentStop: '1.0.0',
  PreCompact: '1.0.48', SessionStart: '1.0.62', SessionEnd: '1.0.85',
  SubagentStart: '2.0.43', PermissionRequest: '2.0.45',
  PostToolUseFailure: '2.1.0',   // não confirmada no changelog: conservadora
  TaskCompleted: '2.1.33', PostCompact: '2.1.76', StopFailure: '2.1.78', TaskCreated: '2.1.84', PermissionDenied: '2.1.89',
});
// tipos do Notification (campo notification_type) -> versão em que a Bancada pode contar com eles
const NOTIFICATION_SINCE = Object.freeze({
  permission_prompt: '2.0.37', idle_prompt: '2.0.37', auth_success: '2.0.37',
  elicitation_dialog: '2.1.76', quota_auto_resume_fired: '2.1.234', quota_auto_resume_stale: '2.1.234', quota_auto_resume_disabled: '2.1.234',
  agent_needs_input: '2.1.198', elicitation_url_dialog: '2.1.287', auth_storage_failure: '2.1.288',
});
const AUTO_MODE_SINCE = '2.1.111';
const MINIMAL_MAX = '1.0.85';          // versão desconhecida: só eventos que existem desde aqui

function parseVersion(text) {
  const m = /(\d{1,3})\.(\d{1,3})\.(\d{1,5})/.exec(String(text == null ? '' : text));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
function cmp(a, b) { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; } return 0; }
const atLeast = (v, since) => !!v && cmp(v, parseVersion(since)) >= 0;

// versão: texto ("2.1.333 (Claude Code)") | [maj,min,patch] | null/'' (desconhecida)
function normalize(version) {
  if (Array.isArray(version)) return version.length === 3 && version.every(Number.isInteger) ? version : null;
  return parseVersion(version);
}
// eventos que esta versão conhece. Desconhecida = mínimo seguro.
function eventsFor(version) {
  const v = normalize(version);
  const limit = v || parseVersion(MINIMAL_MAX);
  return Object.keys(EVENT_SINCE).filter(ev => atLeast(limit, EVENT_SINCE[ev]));
}
function notificationTypesFor(version) {
  const v = normalize(version);
  if (!v) return ['permission_prompt', 'idle_prompt', 'auth_success'];
  return Object.keys(NOTIFICATION_SINCE).filter(t => atLeast(v, NOTIFICATION_SINCE[t]));
}
// o modo automático só é pedido onde se sabe que ele existe (versão desconhecida = não pede: o Claude pergunta como sempre)
const supportsAutoMode = (version) => atLeast(normalize(version), AUTO_MODE_SINCE);
const versionKey = (version) => { const v = normalize(version); return v ? v.join('.') : 'desconhecida'; };

// ---- detecção: `claude --version` (execFile com array, sem shell), com tempo limite e cache por arquivo (caminho+tamanho+data) ----
const cache = new Map();          // chave -> versão ([a,b,c] ou null); no máximo 8 entradas
async function detectVersion(bin, { run = null, exec = execFile, timeoutMs = 5000, stat = fs.statSync } = {}) {
  if (process.env.BANCADA_CLAUDE_VERSION) return parseVersion(process.env.BANCADA_CLAUDE_VERSION);   // injeção para teste/prova
  if (!bin || typeof bin !== 'string') return null;
  let key = bin;
  try { const st = stat(bin); key = `${bin}|${st.size}|${Math.round(st.mtimeMs)}`; } catch {}
  if (cache.has(key)) return cache.get(key);
  // run(bin, args, { timeout }) => { code, out }: o executor do ai-tools (já cuida do Windows); sem ele, execFile direto
  const v = run ? await Promise.resolve(run(bin, ['--version'], { timeout: timeoutMs })).then((r) => (r && r.code === 0 ? parseVersion(r.out) : null), () => null) : await new Promise((resolve) => {
    try {
      const child = exec(bin, ['--version'], { timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 }, (e, out) => resolve(e ? null : parseVersion(out)));
      if (child && child.stdin) child.stdin.end();
    } catch { resolve(null); }
  });
  if (cache.size >= 8) cache.delete(cache.keys().next().value);
  cache.set(key, v);
  return v;
}

module.exports = { EVENT_SINCE, NOTIFICATION_SINCE, AUTO_MODE_SINCE, MINIMAL_MAX, parseVersion, normalize, eventsFor, notificationTypesFor, supportsAutoMode, versionKey, detectVersion, atLeast, cmp };
