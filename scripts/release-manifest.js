// Campos opcionais que entram no latest*.yml ANTES de assinar (a assinatura cobre o texto inteiro, então eles são "assinados"):
//   stagingPercentage: N  → só N% das máquinas recebem pela busca automática (o botão "Buscar atualizações" ignora)
//   validUntil: AAAA-MM-DD → depois dessa data o app recusa este manifesto (protege contra um latest.yml velho reposto)
// Sem nenhum dos dois o texto sai igual ao que o electron-builder gerou (compatível com manifestos já assinados).
'use strict';
function setTopLevel(text, key, value) {
  const line = `${key}: ${value}`;
  const re = new RegExp(`^${key}:.*$`, 'm');
  if (re.test(text)) return text.replace(re, line);
  return `${text}${text.endsWith('\n') ? '' : '\n'}${line}\n`;
}
function addManifestFields(text, { staging = null, validDays = null, now = Date.now() } = {}) {
  let out = text;
  if (staging != null) {
    if (!Number.isInteger(staging) || staging < 0 || staging > 100) throw new Error(`--staging precisa ser um número inteiro de 0 a 100 (veio ${staging})`);
    out = setTopLevel(out, 'stagingPercentage', staging);
  }
  if (validDays != null) {
    if (!Number.isInteger(validDays) || validDays < 1 || validDays > 3650) throw new Error(`--validade precisa ser um número de dias de 1 a 3650 (veio ${validDays})`);
    out = setTopLevel(out, 'validUntil', new Date(now + validDays * 86400000).toISOString().slice(0, 10));
  }
  return out;
}
// lê "--nome N" / "--nome=N" de argv; null se ausente; NaN se mal formado
function intArg(argv, name) {
  const i = argv.findIndex(a => a === name || a.startsWith(`${name}=`));
  if (i < 0) return null;
  const raw = argv[i].includes('=') ? argv[i].split('=')[1] : argv[i + 1];
  return /^\d+$/.test(String(raw)) ? Number(raw) : NaN;
}
module.exports = { addManifestFields, intArg };
