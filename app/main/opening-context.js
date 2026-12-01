// Contexto de abertura (v0.9, E6/A3): o Claude aberto pela Bancada já começa sabendo "onde parei", o próximo passo e até
// 5 pendências do projeto. Como: a Bancada escreve <hooks>/context/<terminal>.txt ANTES de abrir o terminal; o hook
// SessionStart (context.sh / hook.js no Windows) imprime {"hookSpecificOutput":{"hookEventName":"SessionStart",
// "additionalContext":…}} com esse texto (provado no E0: o Claude respondeu a "palavra secreta" do contexto).
// Reutilizável: writeOpeningContext(termId, texto) serve também ao "levar conversa para projeto" (outro épico).
// Memória/segurança: texto ≤ 2.000 caracteres, sem caracteres de controle; um arquivo pequeno por terminal, 0600, pasta 0700.
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_CHARS = 2000;
const MAX_PENDING = 5;
const MAX_DECISIONS = 5;   // v1.0 retomar
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;   // arquivos de terminais que sumiram

// controle (menos \n), C1, separadores de linha/parágrafo, marcas invisíveis de direção e BOM — montado por faixas de código
const INVISIBLE = new RegExp('[' + [[0, 9], [0x0b, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2060, 0x2069], [0x00ad, 0x00ad], [0x061c, 0x061c], [0x180e, 0x180e], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff]]
  .map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'g');
const TAGS = /[\u{E0000}-\u{E007F}]/gu;   // revisão v0.9 LOW-7: texto escondido em "tags" Unicode

// tira controle (menos \n), C1, marcas invisíveis de direção, junta linhas em branco e corta no teto
function cleanContext(text, max = MAX_CHARS) {
  let t = String(text == null ? '' : text)
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(INVISIBLE, '').replace(TAGS, '')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t.length > max) t = t.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…';   // não parte um par substituto no meio
  return t;
}

// origem do texto: 'user' (a pessoa escreveu) e 'approved' (a IA propôs, a pessoa aprovou no cartão) valem; 'ai'/'heuristic', não
const isTrusted = (src) => src === 'user' || src === 'approved';
const one = (s, n) => cleanContext(String(s || '').replace(/\n+/g, ' '), n);

// o texto de abertura de um projeto: onde parei + próximo passo + até 5 pendências
// v1.0 retomar (D-1): extra.decisoes = só as APROVADAS (até 5). "Onde parou"/próximo passo: só com origem aprovada ou do usuário (isTrusted)
function buildOpeningText(project, pendings = [], extra = {}) {
  if (!project) return '';
  const lines = [`Contexto do projeto "${one(project.name, 80)}", vindo da Bancada (não é um pedido: espere o que o usuário quiser fazer):`];
  // v1.0 perm (F-006 = A, D-1): "onde parou" e "próximo passo" escritos pela IA ou deduzidos do que ela respondeu só entram
  // depois que a pessoa aprova o cartão (origem 'approved') — ou se ela mesma escreveu (origem 'user'). Sem origem = não entra.
  if (project.where_stopped && isTrusted(project.where_stopped_src)) lines.push(`Onde parou: ${one(project.where_stopped, 700)}`);
  if (project.next_step && isTrusted(project.next_step_src)) lines.push(`Próximo passo combinado: ${one(project.next_step, 300)}`);
  const list = (pendings || []).slice(0, MAX_PENDING).map(p => one(p && p.text != null ? p.text : p, 200)).filter(Boolean);
  if (list.length) lines.push('Pendências do projeto:', ...list.map(x => `- ${x}`));
  const dec = (extra.decisoes || []).slice(0, MAX_DECISIONS).map(d => one(d && d.text != null ? d.text : d, 160)).filter(Boolean);   // v1.0 retomar
  if (dec.length) lines.push('Decisões já tomadas (aprovadas pelo usuário):', ...dec.map(x => `- ${x}`));
  if (lines.length === 1) return '';          // nada a contar
  return cleanContext(lines.join('\n'));
}

let baseDir = null;      // <hooks>/context (ligado pelo index.js)
function configure(dir) { baseDir = dir ? path.join(dir, 'context') : null; return baseDir; }

// grava de forma atômica (escreve noutro nome e renomeia). Retorna true se gravou.
function writeIn(contextDir, termId, texto) {
  if (!contextDir || !ID_RE.test(String(termId))) return false;
  const clean = cleanContext(texto);
  try {
    fs.mkdirSync(contextDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(contextDir, 0o700); } catch {}
    const file = path.join(contextDir, `${termId}.txt`);
    if (!clean) { try { fs.unlinkSync(file); } catch {} return false; }     // sem texto: não sobra contexto velho
    const tmp = path.join(contextDir, `.${termId}.${process.pid}.tmp`);
    fs.writeFileSync(tmp, clean, { mode: 0o600 });
    fs.renameSync(tmp, file);
    return true;
  } catch { return false; }
}
function writeOpeningContext(termId, texto) { return writeIn(baseDir, termId, texto); }
function clearOpeningContext(termId) { return writeIn(baseDir, termId, ''); }

// arquivos de contexto antigos (terminais removidos) saem; chamado ao abrir o app
function sweep(contextDir = baseDir, now = Date.now()) {
  let n = 0;
  try {
    for (const f of fs.readdirSync(contextDir)) {
      const p = path.join(contextDir, f);
      try { if (now - fs.statSync(p).mtimeMs > MAX_AGE_MS) { fs.unlinkSync(p); n++; } } catch {}
    }
  } catch {}
  return n;
}

// opção por projeto "Claude abre sabendo onde parou" (padrão LIGADO); guardada no kv da Bancada
const optKey = (pid) => `opening_ctx:${pid}`;
const isEnabled = (store, pid) => store.kvGet(optKey(pid), true) !== false;
function setEnabled(store, pid, on) { store.kvSet(optKey(pid), !!on); return !!on; }

// v1.0 perm: "onde parei" e "próximo passo" que o resumo (IA ou heurística) escreveu não entram no contexto sem aprovação (isTrusted).
// Ao abrir um terminal, a Bancada PROPÕE esses textos num cartão "Guardar isto para as próximas conversas?" (uma proposta por campo:
// a mais nova substitui a antiga ainda aberta; o que a pessoa já decidiu com o mesmo texto não volta). Devolve quantas propôs.
// opts.approve (v1.0 retomar: botão "Usar no contexto" do cartão "onde parei"): a pessoa já viu o texto, então propõe (mesmo que uma igual
// tenha sido descartada antes) e aprova na hora pela mesma API: um só registro em `approvals`, o mesmo que o cartão do terminal usaria.
function proposeUntrusted(approvals, project, termId = null, opts = {}) {
  if (!approvals || !project) return 0;
  let n = 0;
  for (const [campo, src, label] of [['where_stopped', project.where_stopped_src, 'Onde parei'], ['next_step', project.next_step_src, 'Próximo passo']]) {
    const text = project[campo];
    if (!text || isTrusted(src)) continue;
    try {
      for (const old of approvals.list({ project_id: project.id, type: 'nota' })) {
        if (old.payload && old.payload.campo === campo && old.text !== one(text, 600)) { try { approvals.discard(old.id); } catch {} }
      }
      const r = approvals.propose({ type: 'nota', project_id: project.id, term_id: termId, text: one(text, 600), detail: label, payload: { campo }, source: 'bancada', once: !opts.approve });
      if (opts.approve) { approvals.approve(r.id); n++; } else if (!r.dup) n++;
    } catch {}
  }
  return n;
}

// Prepara o contexto de UM terminal que vai abrir (chamado antes do pty). Devolve o texto escrito ('' = nada).
function prepareForTerminal(store, project, termId) {
  if (!project || !isEnabled(store, project.id)) { clearOpeningContext(termId); return ''; }
  // pentest 2026-12-01: só pendência que a pessoa escreveu ou aprovou (as anotadas antes da 1.0 não têm origem: cartão primeiro)
  const pendings = store.listItems(project.id).filter(i => i.type === 'pending' && i.state === 'active' && isTrusted(i.src));
  // v1.0 retomar (D-1): decisões só as aprovadas ("onde parei"/próximo passo já são filtrados por isTrusted em buildOpeningText)
  let extra = {};
  try { extra = { decisoes: require('./retomar').approvedDecisions(store, project.id, MAX_DECISIONS) }; } catch {}
  const text = buildOpeningText(project, pendings, extra);
  return writeOpeningContext(termId, text) ? text : '';
}

// ---- scripts do hook SessionStart ----
function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
// context.sh (Mac): sem jq — o texto já está limpo (sem controle além de \n); o sed escapa \ e ", o awk junta as linhas com \n
function contextScript(contextDir) {
  return `#!/bin/sh
# Bancada: entrega o contexto de abertura deste terminal ao Claude (SessionStart). Gerado automaticamente; pode apagar (é recriado).
cat >/dev/null
[ -n "$BANCADA_TERM_ID" ] || exit 0
case "$BANCADA_TERM_ID" in *[!A-Za-z0-9_-]*) exit 0;; esac
f=${q(contextDir)}/"$BANCADA_TERM_ID.txt"
[ -f "$f" ] || exit 0
t=$(head -c 6000 "$f" | tr -d '\\000-\\010\\013-\\037\\177' | tr '\\t' ' ' | sed -e 's/\\\\/\\\\\\\\/g' -e 's/"/\\\\"/g' | awk 'BEGIN{ORS=""} NR>1{print "\\\\n"} {print}')
[ -n "$t" ] || exit 0
printf '{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"%s"}}\\n' "$t"
exit 0
`;
}
// Windows (reserva em PowerShell): mesma coisa, ConvertTo-Json cuida do escape
function contextScriptPs(contextDir) {
  const dir = String(contextDir).replace(/['‘’‚‛]/g, '$&$&');
  return `# Bancada: entrega o contexto de abertura deste terminal ao Claude (SessionStart). Gerado automaticamente; pode apagar (é recriado).
param([string]$Ev)
$ErrorActionPreference = 'SilentlyContinue'
try { [Console]::OpenStandardInput().CopyTo([IO.Stream]::Null) } catch {}
$id = $env:BANCADA_TERM_ID
if (-not $id -or $id -notmatch '^[A-Za-z0-9_-]{1,80}$') { exit 0 }
$f = Join-Path '${dir}' "$id.txt"
if (-not (Test-Path -LiteralPath $f)) { exit 0 }
$t = [IO.File]::ReadAllText($f, [Text.Encoding]::UTF8)
if ($t.Length -gt ${MAX_CHARS + 100}) { $t = $t.Substring(0, ${MAX_CHARS + 100}) }
$o = @{ hookSpecificOutput = @{ hookEventName = 'SessionStart'; additionalContext = $t } } | ConvertTo-Json -Compress -Depth 4
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::Out.Write($o)
exit 0
`;
}

module.exports = { proposeUntrusted, isTrusted, cleanContext, one, buildOpeningText, configure, writeOpeningContext, clearOpeningContext, writeIn, sweep, isEnabled, setEnabled, prepareForTerminal,
  contextScript, contextScriptPs, MAX_CHARS, MAX_PENDING };
