// app-server FALSO do Codex para os testes (stdio, JSON-RPC por linha). Modos por variável de ambiente:
//   FAKE_MODE=ok (padrão) · hang (não responde nada) · crash (sai ao receber a 1ª chamada depois do initialize)
// Escreve cada método recebido em FAKE_LOG (uma linha por chamada), para o teste conferir a ordem.
'use strict';
const fs = require('fs');
const mode = process.env.FAKE_MODE || 'ok';
const log = (m) => { if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, m + '\n'); };
const soon = Math.floor(Date.now() / 1000) + 3600;
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    log(m.method);
    if (mode === 'hang') continue;
    if (m.id == null) continue;       // notificação (initialized)
    if (m.method === 'initialize') { process.stdout.write(JSON.stringify({ id: m.id, result: { userAgent: 'fake', codexHome: '/x' } }) + '\n'); continue; }
    if (mode === 'crash') process.exit(3);
    if (m.method === 'account/rateLimits/read') process.stdout.write(JSON.stringify({ id: m.id, result: { rateLimits: { primary: { usedPercent: 74, windowDurationMins: 300, resetsAt: soon }, secondary: { usedPercent: 12, windowDurationMins: 10080, resetsAt: soon + 86400 }, planType: 'plus', rateLimitReachedType: null } } }) + '\n');
    else if (m.method === 'thread/list') process.stdout.write(JSON.stringify({ id: m.id, result: { data: [{ id: 't1', name: 'Conversa um', cwd: '/proj/a', updatedAt: 1, status: { type: 'notLoaded' }, preview: 'x'.repeat(500) }], nextCursor: null } }) + '\n');
    else process.stdout.write(JSON.stringify({ id: m.id, error: { code: -32601, message: 'método desconhecido' } }) + '\n');
  }
});
process.stdin.on('end', () => process.exit(0));
