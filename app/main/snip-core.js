// Recorte próprio (v0.9, E1): contas e regras PURAS, sem Electron — por isso testáveis.
//  · physicalRect: retângulo arrastado na tela (px de CSS da janela do overlay) → retângulo em pixels FÍSICOS da imagem
//    congelada. A razão vem do que a janela mostra (view) × o que a captura tem (thumb), então vale para qualquer escala
//    do Windows (100/125/150/200%) e para monitor com origem negativa (as coordenadas são locais à janela do monitor).
//  · fitMaxSide: teto do lado maior (3840 px).
//  · pickTarget: o recorte cai no terminal guardado no clique, nunca no que está em foco ao soltar.
//  · UndoLog: regra do "Desfazer" (backspaces do tamanho exato, só se nada mais foi digitado depois).
'use strict';

const MAX_SIDE = 3840;
const MIN_SIDE_PX = 4;            // arrastou menos que isso (em px de tela) = clique, não recorte
const UNDO_MS = 5000;             // o toast dura 5 s
const UNDO_GRACE_MS = 1500;       // folga de rede/atraso do clique no botão
const MAX_UNDO = 4;

const num = (n) => typeof n === 'number' && Number.isFinite(n);

// sel = { x, y, w, h } em px de CSS locais à janela · view = { w, h } tamanho da janela (CSS) · thumb = { width, height } da captura
// → { x, y, width, height } inteiros dentro da imagem, ou null se for pequeno demais / inválido
function physicalRect(sel, view, thumb) {
  if (!sel || !view || !thumb) return null;
  if (![sel.x, sel.y, sel.w, sel.h, view.w, view.h, thumb.width, thumb.height].every(num)) return null;
  if (view.w <= 0 || view.h <= 0 || thumb.width <= 0 || thumb.height <= 0) return null;
  const sx = thumb.width / view.w, sy = thumb.height / view.h;
  // normaliza (arrastar para cima/esquerda dá w/h negativos) e prende dentro da janela
  let x0 = Math.min(sel.x, sel.x + sel.w), x1 = Math.max(sel.x, sel.x + sel.w);
  let y0 = Math.min(sel.y, sel.y + sel.h), y1 = Math.max(sel.y, sel.y + sel.h);
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(view.w, x1); y1 = Math.min(view.h, y1);
  if (x1 - x0 < MIN_SIDE_PX || y1 - y0 < MIN_SIDE_PX) return null;
  // arredonda as BORDAS (não largura e posição separadas): soma dos erros ≤ 1 px
  const px0 = Math.round(x0 * sx), py0 = Math.round(y0 * sy);
  const px1 = Math.min(thumb.width, Math.round(x1 * sx)), py1 = Math.min(thumb.height, Math.round(y1 * sy));
  if (px1 <= px0 || py1 <= py0) return null;
  return { x: px0, y: py0, width: px1 - px0, height: py1 - py0 };
}

// tamanho final com o lado maior limitado a max (nunca amplia)
function fitMaxSide(width, height, max = MAX_SIDE) {
  const big = Math.max(width, height);
  if (big <= max) return { width, height, scaled: false };
  const k = max / big;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), scaled: true };
}

// tamanho FÍSICO de um monitor (o que se pede ao desktopCapturer)
function physicalSize(display) {
  const f = display.scaleFactor || 1;
  return { width: Math.max(1, Math.round(display.size.width * f)), height: Math.max(1, Math.round(display.size.height * f)) };
}

// qual captura é de qual monitor: pelo display_id; sem id, pela ordem
// v1.0 win: no Windows o display_id às vezes vem numa numeração que não bate com a de screen.getAllDisplays() (placa de vídeo,
// área de trabalho remota). Se NENHUM id da captura casa com NENHUM monitor, a ordem decide, em vez de desistir e cair na
// Ferramenta de Captura sem aviso. `displays` é opcional (quem não passa mantém o comportamento antigo).
function sourceFor(sources, display, index, displays = null) {
  const byId = sources.find(s => s.display_id && String(s.display_id) === String(display.id));
  if (byId) return byId;
  const anyId = sources.some(s => s.display_id);
  if (!anyId) return sources[index] || null;
  if (displays && !sources.some(s => s.display_id && displays.some(d => String(d.id) === String(s.display_id)))) return sources[index] || null;
  return null;
}

// alvo do recorte: o guardado no clique, se ainda existe; senão ninguém (o arquivo fica salvo e a tela avisa)
function pickTarget(savedTermId, isAlive) {
  if (!savedTermId) return null;
  try { return isAlive(savedTermId) ? savedTermId : null; } catch { return null; }
}

// entrada que NÃO é digitação de gente: relatórios de foco (ESC [ I / O), respostas do terminal (posição do cursor,
// atributos do dispositivo, OSC/DCS) e relatórios de mouse. Só a digitação de verdade invalida o Desfazer.
function isTyping(data) {
  if (typeof data !== 'string' || !data.length) return false;
  if (/^\x1b\[[IO]$/.test(data)) return false;
  if (/^\x1b\[[<>?]?[\d;:]*[cRnt]$/.test(data)) return false;
  if (/^\x1b\[<\d+;\d+;\d+[Mm]$/.test(data)) return false;
  if (/^\x1b\[M[\s\S]{3}$/.test(data)) return false;
  if (/^\x1b[\]P][\s\S]*(\x07|\x1b\\)$/.test(data)) return false;
  return true;
}

class UndoLog {
  constructor({ now = Date.now, seq = () => require('crypto').randomUUID() } = {}) {
    this.now = now; this.seq = seq;
    this.typed = new Map();      // termId → quantas entradas de digitação já passaram
    this.items = new Map();      // id → { termId, len, typedAt, at, file }
  }
  // a cada escrita no terminal (digitação, voz, fila…): chamar DEPOIS de colar o recorte não conta a própria colagem
  noteInput(termId, data) { if (isTyping(data)) this.typed.set(termId, (this.typed.get(termId) || 0) + 1); }
  // text = exatamente o que foi digitado no terminal (conta em caracteres, não em bytes)
  record(termId, text, file) {
    this._expire();
    const id = this.seq();
    this.items.set(id, { termId, len: Array.from(text).length, typedAt: this.typed.get(termId) || 0, at: this.now(), file });
    while (this.items.size > MAX_UNDO) this.items.delete(this.items.keys().next().value);
    return id;
  }
  // → { ok:true, termId, data:'\x7f…', file } | { ok:false, reason:'expired'|'typed'|'unknown' }  (uso único)
  take(id) {
    const it = this.items.get(id);
    if (!it) return { ok: false, reason: 'unknown' };
    this.items.delete(id);
    if (this.now() - it.at > UNDO_MS + UNDO_GRACE_MS) return { ok: false, reason: 'expired' };
    if ((this.typed.get(it.termId) || 0) !== it.typedAt) return { ok: false, reason: 'typed' };
    return { ok: true, termId: it.termId, data: '\x7f'.repeat(it.len), file: it.file };
  }
  _expire() { const t = this.now(); for (const [id, it] of this.items) if (t - it.at > UNDO_MS + UNDO_GRACE_MS) this.items.delete(id); }
}

module.exports = { physicalRect, fitMaxSide, physicalSize, sourceFor, pickTarget, isTyping, UndoLog, MAX_SIDE, MIN_SIDE_PX, UNDO_MS };
