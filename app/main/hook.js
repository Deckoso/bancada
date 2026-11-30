// Registro de evento do Claude para o Windows (v0.8, hooks leves). Roda FORA do app: a Bancada copia este arquivo para
// <pasta de dados>/hooks/hook.js e o hook.cmd ao lado o executa com o próprio executável da Bancada em modo Node
// (ELECTRON_RUN_AS_NODE=1; o fuse runAsNode está ligado). Sem dependências: só fs e path.
// Faz o mesmo que o emit.ps1 fazia: lê a entrada (JSON do evento), confere o id do terminal e o nome do evento, corta o
// payload (até 8000 bytes inteiro; maior, começo 2000 + " ... " + fim 6000) e grava UMA linha "Evento <ms> <payload>"
// em events/<BANCADA_TERM_ID>.log. Nunca escreve no stdout (no UserPromptSubmit viraria contexto do Claude); sai sempre 0.
'use strict';
const fs = require('fs');
const path = require('path');

const CLIP_MAX = 8000, CLIP_HEAD = 2000, CLIP_TAIL = 6000, CLIP_SEP = ' ... ';
const MAX_IN = 4 * 1024 * 1024;     // entrada maior que isso é descartada além do teto (memória limitada)

function clip(raw) {
  const b = Buffer.from(String(raw).replace(/[\r\n]/g, ''), 'utf8');
  if (b.length <= CLIP_MAX) return b.toString('utf8');
  return b.subarray(0, CLIP_HEAD).toString('utf8') + CLIP_SEP + b.subarray(b.length - CLIP_TAIL).toString('utf8');
}

function line(ev, payload, now = Date.now()) { return `${ev} ${now} ${clip(payload)}\n`; }

function valid(id, ev) { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id) && typeof ev === 'string' && /^[A-Za-z]{1,40}$/.test(ev); }

// grava com algumas tentativas (no Windows outro hook pode estar segurando o arquivo por um instante)
function append(file, text) {
  for (let i = 0; i < 8; i++) {
    try { fs.appendFileSync(file, text, { mode: 0o600 }); return true; } catch {
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); } catch {}
    }
  }
  return false;
}

// v0.9 sinais (A3): SessionStart não registra nada — imprime o contexto de abertura deste terminal (context/<id>.txt, escrito
// pela Bancada antes de abrir o terminal), no formato que o Claude espera. Sem arquivo ou sem texto: não imprime nada.
const CTRL = /[\x00-\x09\x0b-\x1f\x7f]/g;
function contextJson(dir, id) {
  if (!valid(id, 'SessionStart')) return null;
  try {
    const t = fs.readFileSync(path.join(dir, 'context', `${id}.txt`)).subarray(0, 6000).toString('utf8').replace(CTRL, '');
    return t.trim() ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: t } }) : null;
  } catch { return null; }
}

// v0.9 permissão (B1): "PermWait" = o hook PermissionRequest do Windows leve (o mesmo papel do perm.sh do Mac). Grava o pedido em
// perm/<terminal>/<id>.req.json (pasta ao lado), espera <id>.res.json a cada 100 ms e imprime a decisão. Sem resposta no
// tempo limite (perm.json ao lado, padrão 600), sai calado: o diálogo do terminal segue valendo. O formato espelha o de perm.js.
const MAX_REQ = 256 * 1024;
// tempo limite: <pasta>/perm.json {"waitSec":N} (escrito pela Bancada ao gerar os hooks); 1 s a 1 h, padrão 600
function permWaitSec(dir) {
  try { const n = Number(JSON.parse(fs.readFileSync(path.join(dir, 'perm.json'), 'utf8')).waitSec); if (n >= 1 && n <= 3600) return Math.round(n); } catch {}
  return 600;
}
function permWait(dir, id, payload, waitSec = 600, hooks = {}) {
  if (!valid(id, 'PermWait') || payload.length > MAX_REQ) return Promise.resolve(null);
  const d = path.join(dir, 'perm', id);
  const reqId = `p${Date.now()}-${process.pid}`;
  const req = path.join(d, `${reqId}.req.json`), res = path.join(d, `${reqId}.res.json`), tmp = path.join(d, `.${reqId}.tmp`);
  const clean = () => { for (const f of [tmp, req, res]) { try { fs.unlinkSync(f); } catch {} } };
  try { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.writeFileSync(tmp, payload, { mode: 0o600 }); fs.renameSync(tmp, req); } catch { clean(); return Promise.resolve(null); }
  if (hooks.onClean) hooks.onClean(clean);
  return new Promise((resolve) => {
    const t0 = Date.now(); const every = hooks.every || 100;
    const iv = setInterval(() => {
      let out = null;
      try { if (fs.existsSync(res)) out = fs.readFileSync(res, 'utf8'); } catch {}
      if (out != null) { clearInterval(iv); clean(); return resolve(out); }
      if (!fs.existsSync(req) || Date.now() - t0 > waitSec * 1000) { clearInterval(iv); clean(); resolve(null); }
    }, every);
  });
}

function main() {
  const ev = process.argv[2];
  const id = process.env.BANCADA_TERM_ID;
  const chunks = []; let size = 0;
  // segurança: se a entrada nunca fechar, sai mesmo assim (não deixa processo pendurado)
  // (o PermWait espera a decisão do usuário: o guarda dele é o tempo limite próprio)
  const guard = ev === 'PermWait' ? null : setTimeout(() => process.exit(0), 8000); if (guard) guard.unref();
  process.stdin.on('data', (c) => { if (size < MAX_IN) { chunks.push(c); size += c.length; } });
  process.stdin.on('error', () => process.exit(0));
  process.stdin.on('end', () => {
    if (ev === 'PermWait') {
      let cleanup = () => {};
      const stop = () => { cleanup(); process.exit(0); };
      process.on('SIGTERM', stop); process.on('SIGINT', stop); process.on('SIGHUP', stop);
      const wait = permWaitSec(__dirname);
      permWait(__dirname, id, Buffer.concat(chunks).toString('utf8'), wait, { onClean: (f) => { cleanup = f; } })
        .then((out) => { if (out) process.stdout.write(out + '\n', () => process.exit(0)); else process.exit(0); });
      return;
    }
    if (ev === 'SessionStart') {
      const out = contextJson(__dirname, id);
      if (out) { process.stdout.write(out + '\n', () => process.exit(0)); return; }
      process.exit(0);
    }
    if (valid(id, ev)) append(path.join(__dirname, 'events', `${id}.log`), line(ev, Buffer.concat(chunks).toString('utf8')));
    process.exit(0);
  });
}

if (require.main === module) main();
module.exports = { clip, line, valid, contextJson, permWait, permWaitSec };
