// Permissão por cartão (v0.9, E7/B1): quando o Claude vai pedir permissão, o hook PermissionRequest (perm.sh no Mac,
// hook.js "PermWait" no Windows) grava o pedido em <hooks>/perm/<terminal>/<id>.req.json (pasta 0700) e ESPERA o arquivo
// <id>.res.json com a decisão. Aqui (processo principal) o PermBroker vigia a pasta, valida, mostra o cartão (Mac e celular)
// e grava a resposta de forma atômica (escreve noutro nome e renomeia). Sem porta, sem socket.
// Provado no E0 (Claude Code 2.1.332): o hook bloqueia o pedido, o diálogo do terminal aparece EM PARALELO e continua
// valendo; sem resposta o script sai calado e o diálogo normal segue. Regra de bloqueio do Claude vem ANTES do pedido.
// Segurança: texto do pedido é mostrado como texto puro (sem controle nem marcas de direção); pedido grande demais para ler
// inteiro NÃO vira cartão (ninguém aprova o que não viu); resposta de pedido que já acabou é ignorada; id e decisão de lista fechada.
// Memória: no máximo MAX_OPEN pedidos abertos, cada arquivo ≤ 256 KB; vigia com fim e varredura de reserva.
'use strict';
const fs = require('fs');
const path = require('path');

const MAX_OPEN = 30;
const MAX_REQ_BYTES = 256 * 1024;
const MAX_SHOW = 20000;                 // caracteres do pedido mostrados (mais que isso: não vira cartão)
const MAX_SUGGESTIONS_BYTES = 8 * 1024;
const SCAN_MS = 1500;
const DEBOUNCE_MS = 40;
const DEFAULT_WAIT_SEC = 600;
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const REQ_RE = /^(p(\d{9,13})-(\d{1,10}))\.req\.json$/;
const PERM_ID_RE = /^[A-Za-z0-9_-]{1,80}~p\d{9,13}-\d{1,10}$/;     // id que a tela e o celular usam: <terminal>~<pedido>
const DECISIONS = ['allow', 'deny', 'always'];
const REMOTE_DECISIONS = ['allow', 'deny'];          // o celular nunca devolve "sempre"
const DENY_MSG = 'O usuário negou este pedido na Bancada.';
// eventos que provam que o pedido acabou (respondido no terminal, interrompido, conversa seguiu)
const END_ALL = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionEnd']);
const END_TOOL = new Set(['PostToolUse', 'PostToolUseFailure', 'PermissionDenied']);

function err(msg, code) { const e = new Error(msg); e.code = code; return e; }
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }

// marcas de direção/invisíveis (Trojan Source) e controle, menos \n e \t — montado por faixas de código
const INVISIBLE = new RegExp('[' + [[0, 8], [0x0b, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2060, 0x2069], [0x00ad, 0x00ad], [0x061c, 0x061c], [0x180e, 0x180e], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff]]
  .map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'g');
const TAGS = /[\u{E0000}-\u{E007F}]/gu;   // revisão v0.9 LOW-7: texto escondido em "tags" Unicode
const plain = (v) => String(v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).replace(/\r\n?/g, '\n').replace(INVISIBLE, '').replace(TAGS, '');

// pentest 2026-11-30: linhas em branco em sequência empurravam o resto do comando para baixo da dobra do cartão (caixa de
// 260 px, rolagem invisível no Mac) — viram um marcador visível; o conteúdo continua inteiro
function foldBlank(t) {
  return t.replace(/\n(?:[ \t]*\n){2,}/g, (m) => `\n[… ${m.split('\n').length - 2} linhas em branco …]\n`);
}
// o que o cartão mostra: o comando/arquivo INTEIRO (texto puro)
function describeInput(tool, input) { return foldBlank(describeRaw(tool, input)); }
function describeRaw(tool, input) {
  const i = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  switch (tool) {
    case 'Bash': return plain(i.command) + (i.description ? `\n\n# ${plain(i.description)}` : '');
    case 'Write': return `${plain(i.file_path)}\n\n${plain(i.content)}`;
    case 'Edit': return `${plain(i.file_path)}\n\n--- trocar\n${plain(i.old_string)}\n--- por\n${plain(i.new_string)}`;
    case 'MultiEdit': return `${plain(i.file_path)}\n\n${(Array.isArray(i.edits) ? i.edits : []).map((e, k) => `--- troca ${k + 1}\n${plain(e && e.old_string)}\n--- por\n${plain(e && e.new_string)}`).join('\n')}`;
    case 'NotebookEdit': return `${plain(i.notebook_path)}\n\n${plain(i.new_source)}`;
    case 'WebFetch': return `${plain(i.url)}${i.prompt ? `\n\n${plain(i.prompt)}` : ''}`;
    case 'Read': return plain(i.file_path);
    default: return plain(JSON.stringify(i, null, 2));
  }
}

// sugestões de permissão do próprio Claude (devolvidas como updatedPermissions no "sempre nesta sessão"): só a forma conhecida e
// SÓ as de destino "session" — uma sugestão para userSettings/projectSettings/localSettings gravaria no disco do usuário
// regra só de curinga (Bash(*), Read(**), WebFetch(domain:*)) vale a ferramenta inteira: tratada como regra sem conteúdo
const ONLY_WILDCARD = (c) => /^[\s*.:/\\~]*$/.test(String(c).replace(/^\s*domain:/i, ''));
function okRule(r) { return !!r && typeof r === 'object' && typeof r.toolName === 'string' && typeof r.ruleContent === 'string' && r.ruleContent.trim().length > 0 && !ONLY_WILDCARD(r.ruleContent); }
function okDir(d) {
  if (typeof d !== 'string' || d.length < 2 || plat_isNet(d)) return false;
  const pth = /^[A-Za-z]:[\\/]/.test(d) ? path.win32 : path.posix;
  const r = pth.resolve(d.replace(/^~(?=[\\/]|$)/, require('os').homedir()));
  if (r === pth.parse(r).root) return false;                               // raiz
  const home = pth.resolve(require('os').homedir());
  const rel = pth.relative(r, home);
  return !(rel === '' || (!rel.startsWith('..') && !pth.isAbsolute(rel)));  // a home ou um ancestral dela
}
const plat_isNet = (d) => /^[\\/]{2}/.test(d);
function cleanSuggestions(s) {
  if (!Array.isArray(s) || s.length > 10) return null;
  // revisão v0.9 LOW-6: lista fechada — regras e pastas (nunca a raiz/home inteira); mudar o modo só para aceitar edições
  // pentest 2026-11-30: regra sem conteúdo (ferramenta inteira, ex.: Bash todo) e pasta que é a raiz, a home ou um ancestral
  // dela (com barra final, "." ou "//") também ficam de fora — o cartão não mostra a regra
  const okType = (x) => (x.type === 'addRules' && x.behavior === 'allow' && Array.isArray(x.rules) && x.rules.length > 0 && x.rules.every(okRule))
    || (x.type === 'addDirectories' && Array.isArray(x.directories) && x.directories.length > 0 && x.directories.every(okDir))
    || (x.type === 'setMode' && x.mode === 'acceptEdits');
  const keep = s.filter(x => x && typeof x === 'object' && !Array.isArray(x) && typeof x.type === 'string' && x.type.length <= 40 && x.destination === 'session' && okType(x));
  if (!keep.length) return null;
  const j = JSON.stringify(keep);
  return j.length <= MAX_SUGGESTIONS_BYTES ? JSON.parse(j) : null;
}

function responseBody(decision, suggestions) {
  const d = decision === 'deny' ? { behavior: 'deny', message: DENY_MSG, interrupt: false }
    : decision === 'always' ? { behavior: 'allow', updatedPermissions: suggestions }
    : { behavior: 'allow' };
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } });
}

class PermBroker {
  // dir: pasta dos hooks (a de perm/ fica dentro) · store: db (nome do terminal/projeto) · onChange(list): lista nova
  constructor({ dir, store = null, onChange = () => {}, now = Date.now, alive = pidAlive, scanMs = SCAN_MS }) {
    this.dir = dir; this.root = path.join(dir, 'perm'); this.store = store; this.onChange = onChange; this.now = now; this.alive = alive; this.scanMs = scanMs;
    this.open = new Map();        // id -> entrada (com as sugestões, que NUNCA saem do processo principal)
    this.ignored = new Set();     // pedidos recusados (grandes, inválidos): não reler enquanto o arquivo existir
    this.watcher = null; this.timer = null; this.deb = null; this.sig = '';
  }

  setup() {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(this.root, 0o700); } catch {}
    // pedidos de uma abertura anterior não valem mais
    for (const t of safeReaddir(this.root)) { try { fs.rmSync(path.join(this.root, t), { recursive: true, force: true }); } catch {} }
    return this;
  }
  start() {
    try { this.watcher = fs.watch(this.root, { recursive: true }, () => this.kick()); this.watcher.on('error', () => {}); } catch {}
    this.timer = setInterval(() => this.scan(), this.scanMs); if (this.timer.unref) this.timer.unref();   // reserva (fs.watch perde evento) + checa script vivo
    this.scan();
    return this;
  }
  stop() { if (this.watcher) this.watcher.close(); clearInterval(this.timer); clearTimeout(this.deb); this.watcher = null; this.timer = null; this.deb = null; }
  kick() { if (this.deb) return; this.deb = setTimeout(() => { this.deb = null; this.scan(); }, DEBOUNCE_MS); if (this.deb.unref) this.deb.unref(); }

  scan() {
    const seen = new Set();
    for (const t of safeReaddir(this.root, true)) {
      if (!t.isDirectory() || !ID_RE.test(t.name)) continue;      // withFileTypes: link simbólico não é diretório
      const tdir = path.join(this.root, t.name);
      for (const name of safeReaddir(tdir)) {
        const m = REQ_RE.exec(name); if (!m) continue;
        const id = `${t.name}~${m[1]}`; seen.add(id);
        if (this.open.has(id) || this.ignored.has(id)) continue;
        if (this.open.size >= MAX_OPEN) continue;                  // o excesso fica só no terminal (o script sai sozinho no tempo limite)
        const e = this.load(t.name, name, m);
        if (e) this.open.set(id, e); else this.ignored.add(id);
      }
    }
    for (const id of this.ignored) if (!seen.has(id)) this.ignored.delete(id);
    for (const [id, e] of [...this.open]) if (!seen.has(id) || !this.alive(e.pid)) this.drop(e);    // sumiu ou o script morreu = respondido no terminal
    this.emit();
  }

  load(term, name, m) {
    const file = path.join(this.root, term, name);
    let raw;
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile() || st.size > MAX_REQ_BYTES) return null;
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch { return null; }
    if (!raw || typeof raw !== 'object' || (raw.hook_event_name && raw.hook_event_name !== 'PermissionRequest')) return null;
    const tool = typeof raw.tool_name === 'string' ? plain(raw.tool_name).slice(0, 100) : '';
    if (!tool) return null;
    const text = describeInput(tool, raw.tool_input);
    if (text.length > MAX_SHOW) return null;                       // não dá para mostrar inteiro: fica para o terminal
    const row = this.store && this.store.getTerminal ? this.store.getTerminal(term) : null;
    const project = row && this.store.getProject ? this.store.getProject(row.project_id) : null;
    const sug = cleanSuggestions(raw.permission_suggestions);
    const at = m[2].length > 11 ? Number(m[2]) : Number(m[2]) * 1000;
    return { id: `${term}~${m[1]}`, reqId: m[1], term, project: project ? project.id : (row ? row.project_id : null), projectName: project ? project.name : null,
      termName: row ? row.name : null, tool, text, cwd: typeof raw.cwd === 'string' ? plain(raw.cwd).slice(0, 300) : null, at, pid: Number(m[3]),
      canAlways: !!sug, suggestions: sug, file };
  }

  drop(e) {
    this.open.delete(e.id); this.ignored.add(e.id);      // o arquivo pode demorar a sumir: não vira cartão de novo
    for (const f of [e.file, path.join(this.root, e.term, `${e.reqId}.res.json`)]) { try { fs.unlinkSync(f); } catch {} }
  }
  dropTerm(term) { let n = 0; for (const e of [...this.open.values()]) if (e.term === term) { this.drop(e); n++; } if (n) this.emit(); return n; }

  // eventos do Claude que provam que o pedido acabou (o usuário respondeu no próprio terminal)
  onEvent(term, ev) {
    if (!ev || !term) return;
    let n = 0;
    for (const e of [...this.open.values()]) {
      if (e.term !== term) continue;
      if (END_ALL.has(ev.event) || (END_TOOL.has(ev.event) && ev.tool === e.tool && Math.floor(ev.at / 1000) > Math.floor(e.at / 1000))) { this.drop(e); n++; }
    }
    if (n) this.emit();
  }

  list() {
    return [...this.open.values()].sort((a, b) => a.at - b.at)
      .map(({ id, term, project, projectName, termName, tool, text, cwd, at, canAlways }) => ({ id, term, project, projectName, termName, tool, text, cwd, at, canAlways }));
  }
  emit() {
    const l = this.list(); const sig = JSON.stringify(l);
    if (sig === this.sig) return;
    this.sig = sig; try { this.onChange(l); } catch {}
  }

  // resposta da tela (Mac: allow | deny | always) ou do celular (allow | deny — conferido também em remote.js)
  answer(id, decision, { remote = false } = {}) {
    if (typeof id !== 'string' || !PERM_ID_RE.test(id)) throw err('pedido inválido', 'INVALID');
    if (!DECISIONS.includes(decision) || (remote && !REMOTE_DECISIONS.includes(decision))) throw err('decisão inválida', 'INVALID');
    const e = this.open.get(id);
    if (!e) throw err('esse pedido já foi respondido ou acabou', 'GONE');
    if (!this.alive(e.pid) || !exists(e.file)) { this.drop(e); this.emit(); throw err('esse pedido já foi respondido ou acabou', 'GONE'); }   // resposta tardia: ignorada
    if (decision === 'always' && !e.canAlways) throw err('o Claude não ofereceu "sempre" para este pedido', 'INVALID');
    const res = path.join(this.root, e.term, `${e.reqId}.res.json`);
    const tmp = path.join(this.root, e.term, `.${e.reqId}.res.tmp`);
    fs.writeFileSync(tmp, responseBody(decision, e.suggestions), { mode: 0o600 });
    fs.renameSync(tmp, res);
    this.open.delete(id); this.ignored.add(id);          // o hook ainda vai apagar o pedido: não reabrir o cartão enquanto isso
    this.emit();
    return { ok: true };
  }
}

const exists = (f) => { try { fs.accessSync(f); return true; } catch { return false; } };
function safeReaddir(d, types = false) { try { return fs.readdirSync(d, types ? { withFileTypes: true } : undefined); } catch { return []; } }

// ---- perm.sh (Mac): grava o pedido e espera a decisão ----
function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function permScript(permDir, waitSec = DEFAULT_WAIT_SEC) {
  const n = Math.max(1, Math.min(3600, Math.round(Number(waitSec) || DEFAULT_WAIT_SEC))) * 10;   // verificações de 100 ms
  return `#!/bin/sh
# Bancada: pede a decisão de permissão pelo cartão da Bancada (hook PermissionRequest). Gerado automaticamente; pode apagar (é recriado).
# Sem resposta no tempo limite, sai calado: o diálogo normal do terminal segue valendo (ele aparece em paralelo).
umask 077
[ -n "$BANCADA_TERM_ID" ] || { cat >/dev/null; exit 0; }
case "$BANCADA_TERM_ID" in *[!A-Za-z0-9_-]*) cat >/dev/null; exit 0;; esac
d=${q(permDir)}/"$BANCADA_TERM_ID"
mkdir -p "$d" 2>/dev/null; chmod 700 "$d" 2>/dev/null
[ -d "$d" ] && [ ! -L "$d" ] || { cat >/dev/null; exit 0; }
id="p$(date +%s)-$$"
tmp="$d/.$id.tmp"
trap 'rm -f "$tmp" "$d/$id.req.json" "$d/$id.res.json"; exit 0' TERM INT HUP
head -c ${MAX_REQ_BYTES + 1} > "$tmp" 2>/dev/null
[ "$(wc -c < "$tmp" 2>/dev/null | tr -d ' ')" -le ${MAX_REQ_BYTES} ] || { rm -f "$tmp"; exit 0; }
mv "$tmp" "$d/$id.req.json" 2>/dev/null || { rm -f "$tmp"; exit 0; }
i=0
while [ "$i" -lt ${n} ]; do
  if [ -f "$d/$id.res.json" ]; then cat "$d/$id.res.json"; rm -f "$d/$id.req.json" "$d/$id.res.json"; exit 0; fi
  [ -f "$d/$id.req.json" ] || exit 0
  sleep 0.1
  i=$((i+1))
done
rm -f "$d/$id.req.json" "$d/$id.res.json"
exit 0
`;
}

module.exports = { PermBroker, permScript, describeInput, cleanSuggestions, responseBody, plain, PERM_ID_RE, REMOTE_DECISIONS, DECISIONS, DEFAULT_WAIT_SEC, MAX_SHOW, MAX_REQ_BYTES, DENY_MSG };
