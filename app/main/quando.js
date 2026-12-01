// Entende "quando" em português do Brasil (v1.0 retomar, T7.3): "amanhã às 10h", "daqui 2 horas", "sexta 15h", "dia 15/12 às 9".
// Parser local, sem rede e sem biblioteca. Função pura: o relógio entra por parâmetro (testes com datas fixas).
// parseWhen(texto, agora) → { ok, at, texto (o que sobra, sem a expressão de tempo), entendido ("terça-feira, 02/12/2026 às 10:00"),
//   ambiguo (true = a Bancada ASSUMIU algo; o cartão pede confirmação), motivo } ou { ok:false, motivo }.
'use strict';

const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const MAX_LEN = 600;
const MAX_AHEAD_MS = 5 * 365 * DAY;
const WEEKDAYS = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const WEEKDAY_LABEL = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30 };
const DEFAULT_HOUR = 9;     // dia sem hora ("amanhã"): 9h, e o cartão avisa que foi suposição

// minúsculas e sem acento, MESMO comprimento do original (cada letra vira uma letra): os índices valem nos dois textos
const FOLD = { 'á': 'a', 'à': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'é': 'e', 'è': 'e', 'ê': 'e', 'í': 'i', 'ì': 'i', 'î': 'i', 'ó': 'o', 'ò': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ú': 'u', 'ù': 'u', 'û': 'u', 'ü': 'u', 'ç': 'c' };
const fold = (s) => String(s).toLowerCase().replace(/[áàâãäéèêíìîóòôõöúùûüç]/g, (c) => FOLD[c] || c);
const pad = (n) => String(n).padStart(2, '0');

function sameDate(d, y, m, day) { return d.getFullYear() === y && d.getMonth() === m && d.getDate() === day; }

function labelOf(d) {
  return `${WEEKDAY_LABEL[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} às ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// apaga os trechos [a,b) do texto original e arruma o que sobra ("me lembra de testar o login")
function leftover(orig, spans) {
  let out = ''; let at = 0;
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) { if (a >= at) { out += orig.slice(at, a) + ' '; at = b; } }
  out += orig.slice(at);
  out = out.replace(/\s+/g, ' ').trim();
  out = out.replace(/^(?:por favor[, ]*)?(?:me\s+)?(?:lembr(?:a|e|ar|em)|avis(?:a|e|ar))(?:\s+(?:de|que|para|pra|do|da))?\s+/i, '')
    .replace(/^lembrete\s*[:\-–]?\s*/i, '');
  out = out.replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, '').replace(/^(?:de|que|para|pra|a|as|às|em|no|na)\s+(?=\S)/i, (m, off) => (out.length > 40 ? m : '')).trim();
  return out.replace(/^[\s,;:.\-–]+|[\s,;:.\-–]+$/g, '').trim();
}

function parseWhen(input, agora = Date.now()) {
  const orig = String(input == null ? '' : input).replace(/[\r\n\t]+/g, ' ').slice(0, MAX_LEN);
  if (!orig.trim()) return { ok: false, motivo: 'vazio' };
  const low = fold(orig);
  const now = new Date(agora);
  const spans = [];
  const take = (re) => { const m = re.exec(low); if (m) spans.push([m.index, m.index + m[0].length]); return m; };
  const num = (s) => (/^\d+$/.test(s) ? Number(s) : NUM_WORDS[s]);

  // 1. relativo: "daqui 2 horas", "em 30 min", "daqui meia hora", "daqui a 3 dias"
  let m = take(/\b(?:daqui(?:\s+a)?|em)\s+(?:(\d{1,3}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|quinze|vinte|trinta)\s*(minutos?|min|horas?|hs?|dias?|semanas?)\b|(meia\s+hora)\b)/);
  if (m) {
    let ms;
    if (m[3]) ms = 30 * MIN;
    else {
      const n = num(m[1]); const u = m[2];
      if (!n || n < 1) return { ok: false, motivo: 'numero' };
      ms = /^min/.test(u) ? n * MIN : /^(h|hs|hora)/.test(u) ? n * HOUR : /^dia/.test(u) ? n * DAY : n * 7 * DAY;
    }
    const at = Math.ceil((agora + ms) / MIN) * MIN;       // sem segundos soltos
    if (at - agora > MAX_AHEAD_MS) return { ok: false, motivo: 'longe-demais' };
    return { ok: true, at, texto: leftover(orig, spans), entendido: labelOf(new Date(at)), ambiguo: false };
  }

  // 2. o dia
  let day = null;          // Date à meia-noite
  let dayKind = null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if ((m = take(/\bdepois\s+de\s+amanha\b/))) { day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2); dayKind = 'rel'; }
  else if ((m = take(/\bamanha\b/))) { day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1); dayKind = 'rel'; }
  else if ((m = take(/\bhoje\b/))) { day = today; dayKind = 'hoje'; }
  else if ((m = take(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?!\d)/))) {
    const d = Number(m[1]), mo = Number(m[2]) - 1; let y = m[3] ? Number(m[3]) : today.getFullYear();
    if (m[3] && m[3].length === 2) y += 2000;
    let cand = new Date(y, mo, d);
    if (!sameDate(cand, y, mo, d)) return { ok: false, motivo: 'data-invalida' };
    if (!m[3] && cand < today) { cand = new Date(y + 1, mo, d); if (!sameDate(cand, y + 1, mo, d)) return { ok: false, motivo: 'data-invalida' }; }
    day = cand; dayKind = 'data';
  } else if ((m = take(/\bdia\s+(\d{1,2})(?!\d|\s*\/)/))) {
    const d = Number(m[1]);
    if (d < 1 || d > 31) return { ok: false, motivo: 'data-invalida' };
    let y = today.getFullYear(), mo = today.getMonth(); let cand = null;
    for (let i = 0; i < 14 && !cand; i++) {          // próximo mês em que esse dia existe e ainda não passou
      const t = new Date(y, mo + i, d);
      if (t.getDate() === d && t >= today) cand = t;
    }
    if (!cand) return { ok: false, motivo: 'data-invalida' };
    day = cand; dayKind = 'data';
  } else if ((m = take(/\b(?:proxim[ao]\s+)?(segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:[\s-]*feira)?(?:\s+que\s+vem)?\b/))) {
    const wd = WEEKDAYS.indexOf(m[1]);
    let add = (wd - today.getDay() + 7) % 7;
    day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + add); dayKind = 'semana'; day.__wd0 = add === 0;
  }

  // 3. a hora
  let hour = null, minute = 0, period = null, explicitH = false;   // explicitH = "10h", "10:30", "10 horas" (a pessoa foi precisa)
  let hm;
  if (take(/\bmeio[\s-]?dia\b/)) { hour = 12; explicitH = true; }
  else if (take(/\bmeia[\s-]?noite\b/)) { hour = 0; period = 'meianoite'; explicitH = true; }
  else if ((hm = take(/(?:\b(?:as|a)\s+)?\b(\d{1,2})\s*(?::\s*(\d{2})|h\s*(\d{2})?|horas?(?:\s+e\s+(meia|\d{2}))?)(?![a-z0-9])/))) {
    hour = Number(hm[1]); minute = Number(hm[2] || hm[3] || (hm[4] === 'meia' ? 30 : hm[4]) || 0); explicitH = true;
  } else if ((hm = take(/\bas\s+(\d{1,2})(?:\s+e\s+(meia|\d{2}))?(?![\d\/])/))) {
    hour = Number(hm[1]); minute = hm[2] === 'meia' ? 30 : Number(hm[2] || 0);
  }
  const pm = /\b(?:da|de|pela|a)\s+(manha|tarde|noite|madrugada)\b/.exec(low);
  if (pm) { spans.push([pm.index, pm.index + pm[0].length]); period = period || pm[1]; }
  if (hour != null && (hour > 23 || minute > 59)) return { ok: false, motivo: 'hora-invalida' };
  let ambiguo = false; let motivo = '';
  if (hour != null && (period === 'tarde' || period === 'noite') && hour < 12) hour += 12;
  else if (hour != null && period === 'manha' && hour === 12) hour = 0;
  else if (hour == null && period && period !== 'meianoite') { hour = { manha: 9, tarde: 15, noite: 20, madrugada: 3 }[period]; ambiguo = true; motivo = `assumi ${hour}h`; }
  else if (hour != null && !period && !explicitH && hour >= 1 && hour <= 6) { hour += 12; ambiguo = true; motivo = `assumi ${hour}h (da tarde)`; }   // "às 3"

  if (day == null && hour == null) return { ok: false, motivo: 'sem-hora' };

  // 4. junta
  let at;
  if (day == null) {                                  // só a hora: hoje, ou amanhã se já passou
    at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute);
    if (period === 'meianoite') at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1, 0, 0);
    if (at.getTime() <= agora) { at = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, at.getHours(), at.getMinutes()); ambiguo = true; motivo = motivo || 'a hora de hoje já passou: assumi amanhã'; }
  } else {
    if (hour == null) { hour = DEFAULT_HOUR; ambiguo = true; motivo = motivo || `sem hora: assumi ${DEFAULT_HOUR}h`; }
    let d = day;
    at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, minute);
    if (dayKind === 'semana' && at.getTime() <= agora) at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7, hour, minute);   // "sexta" dito na sexta, depois da hora
    if (period === 'meianoite') at = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, 0, 0);
    if (at.getTime() <= agora) {
      if (dayKind === 'hoje') { at = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, hour, minute); ambiguo = true; motivo = 'a hora de hoje já passou: assumi amanhã'; }
      else return { ok: false, motivo: 'passado' };
    }
    if (dayKind === 'semana' && day.__wd0 && at.getDate() !== day.getDate()) { ambiguo = true; motivo = motivo || 'o dia da semana é hoje e a hora já passou: assumi a próxima semana'; }
  }
  if (at.getTime() - agora > MAX_AHEAD_MS) return { ok: false, motivo: 'longe-demais' };
  return { ok: true, at: at.getTime(), texto: leftover(orig, spans), entendido: labelOf(at), ambiguo, motivo };
}

module.exports = { parseWhen, labelOf, MAX_AHEAD_MS };
