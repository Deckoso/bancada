'use strict';
// v0.9 nível: todo botão principal da tela tem ajuda (data-help) e toda ajuda existe no dicionário único (help-texts.js).
// Mesmo estilo de casa-limpa.test.js / textos-sistema.test.js: varre o HTML/JS da tela e falha apontando arquivo:linha.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const path = require('path');
const dir = path.join(__dirname, '../../app/renderer');
const { build, make, TIPS } = require(path.join(dir, 'help-texts.js'));

const WIN_T = { win: true, host: 'PC', files: 'Explorador', terminal: 'PowerShell', shotKey: 'Ctrl+Shift+R', voiceKey: 'Ctrl+Shift+M', attnKey: 'Ctrl+Shift+P' };
const MAC_T = { win: false, host: 'Mac', files: 'Finder', terminal: 'Terminal do Mac', shotKey: '⌘⇧R', voiceKey: '⌘⇧M', attnKey: '⌘⇧P' };
const dictMac = build(MAC_T), dictWin = build(WIN_T);

const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const lineOf = (src, at) => src.slice(0, at).split('\n').length;

// trechos h('button', …) com parênteses balanceados (respeita aspas simples, duplas e crases)
function buttonCalls(src) {
  const out = []; const re = /h\('button'/g; let m;
  while ((m = re.exec(src))) {
    let i = m.index + 2, d = 1, q = null;
    for (; i < src.length && d > 0; i++) {
      const c = src[i];
      if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === '`') { q = c; continue; }
      if (c === '(') d++; else if (c === ')') d--;
    }
    assert.equal(d, 0, `parênteses não fecham em ${lineOf(src, m.index)}`);
    out.push({ text: src.slice(m.index, i), line: lineOf(src, m.index) });
  }
  return out;
}
const labelOf = (t) => { const m = /,\s*(['`])([^'`]*)\1\)$/.exec(t); return m ? m[2] : null; };

// Botões que NÃO precisam de ajuda própria, com o motivo
const EXEMPT_CLASS = /aurora-btn--text|park-opt|\bask-|\bvp-btn/;     // Cancelar/Fechar/Voltar, opções de lista com texto próprio, cartões do agente, pílula de voz
const EXEMPT_LABEL = /^(Cancelar|Fechar|Voltar|Salvar|Criar|Abrir|Começar|Continuar|Enviar|Entendi|Estacionar|Criar e abrir o Claude|Copiar de novo|Responder|Adicionar)$/;   // confirmação de um cartão que já explica o que vai acontecer
const EXEMPT_FILES = ['office3d.js'];                                  // controles desenhados dentro do Escritório 3D (janela própria)
const EXEMPT_SNIPPET = ['send(v2)'];                                   // opções do cartão de pesquisa de satisfação: o texto do botão é a resposta

test('todo botão principal criado por h(\'button\') tem data-help', () => {
  const bad = [];
  for (const f of fs.readdirSync(dir).filter(x => /\.js$/.test(x) && !EXEMPT_FILES.includes(x))) {
    for (const c of buttonCalls(read(f))) {
      const head = c.text.slice(0, 400);
      if (/data-help/.test(c.text.slice(0, 700))) continue;
      if (EXEMPT_CLASS.test(head.slice(0, 200))) continue;
      if (/onclick: (close|ok)\b/.test(head)) continue;
      if (EXEMPT_SNIPPET.some(s => head.includes(s))) continue;
      if (EXEMPT_LABEL.test(labelOf(c.text) || '')) continue;
      bad.push(`${f}:${c.line}: ${head.replace(/\s+/g, ' ').slice(0, 130)}`);
    }
  }
  assert.deepEqual(bad, [], 'botão sem ajuda: ponha data-help="<id do help-texts.js>" (ou o texto direto)');
});

test('todo <button> e controle do index.html tem data-help', () => {
  const html = read('index.html'); const bad = [];
  for (const m of html.matchAll(/<button\b[^>]*>/g)) if (!/data-help=/.test(m[0])) bad.push(`index.html:${lineOf(html, m.index)}: ${m[0]}`);
  assert.deepEqual(bad, []);
  assert.match(html, /id="shelf-toggle"[^>]*data-help=/);
});

test('todo data-help escrito como id existe no dicionário (o que tem espaço é texto direto)', () => {
  const unknown = []; const used = new Set();
  for (const f of fs.readdirSync(dir).filter(x => /\.(js|html)$/.test(x))) {
    const src = read(f);
    for (const m of src.matchAll(/data-help(?:'|")?(?::\s*|=)(['"])([^'"]+)\1/g)) {
      const v = m[2];
      if (!/^[a-z0-9-]+$/.test(v) || v.endsWith('-')) continue;   // texto solto ou prefixo ('aba-' + k, conferido abaixo)
      used.add(v);
      if (!dictMac[v]) unknown.push(`${f}:${lineOf(src, m.index)}: "${v}"`);
    }
  }
  // 'aba-' + k (abas do painel)
  for (const k of ['project', 'files', 'changes', 'office']) if (!dictMac['aba-' + k]) unknown.push(`aba-${k}`);
  assert.deepEqual(unknown, []);
  assert.ok(used.size > 40, `poucos ids em uso (${used.size})`);
});

test('dicionário: frases curtas, sem restos de código, e as entradas reservadas para a Conversa Simples', () => {
  for (const [id, t] of Object.entries(dictMac)) {
    assert.match(id, /^[a-z0-9-]+$/, `id "${id}"`);
    assert.ok(t.length >= 12 && t.length <= 260, `${id}: ${t.length} caracteres`);
    assert.doesNotMatch(t, /undefined|\[object|\$\{/, id);
    assert.doesNotMatch(t, /--dangerously|\bPTY\b|\bIPC\b|\bcommit\b|\bpush\b|\bclone\b|\btoken\b/i, `${id}: jargão`);
  }
  assert.equal(dictMac['conversa-nova'], 'Abre um chat sem projeto: para tirar dúvida, pesquisar ou começar uma ideia. Se virar projeto, a Bancada cria a pasta para você.');
  assert.ok(dictMac['conversas']);
});

test('dicionário: Windows sem ⌘/Finder/Mac/Safari; Mac sem Explorador/PowerShell/Ctrl+', () => {
  for (const [id, t] of Object.entries(dictWin)) assert.doesNotMatch(t, /⌘|Finder|\bMac\b|Safari|⌥/, `win/${id}: ${t}`);
  for (const [id, t] of Object.entries(dictMac)) assert.doesNotMatch(t, /Explorador|PowerShell|Ctrl\+(Shift|Enter|V)/, `mac/${id}: ${t}`);
  assert.match(dictWin['camera-recorte'], /Ctrl\+Shift\+R/); assert.match(dictMac['camera-recorte'], /⌘⇧R/);
  assert.match(dictWin['novo-terminal'], /Ctrl\+Shift\+T/); assert.match(dictMac['novo-terminal'], /⌘T/);
});

test('dicionário fonte: nenhum ⌘/Finder/Mac fixo fora do T (o textos-sistema.test.js também confere)', () => {
  const src = read('help-texts.js').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter(l => !/^\s*\/\//.test(l));
  for (const l of src) if (/Finder|Safari|\bMac\b|⌘|⌥|Explorador|PowerShell/.test(l) && !/\bT\.|win/.test(l)) assert.fail(`fixo: ${l.trim()}`);
});

test('get(): id conhecido → frase; texto solto → o próprio texto', () => {
  const H = make(dictMac);
  assert.equal(H.get('hoje'), dictMac['hoje']);
  assert.equal(H.get('Texto direto, sem id.'), 'Texto direto, sem id.');
  assert.equal(H.get('constructor'), 'constructor');      // não herda de Object.prototype
  assert.equal(H.get(null), ''); assert.ok(H.has('hoje')); assert.ok(!H.has('nao-existe'));
});

test('balões de primeira vez: ordem fixa, ids válidos, texto no dicionário', () => {
  assert.deepEqual(TIPS.map(t => t.id), ['conversa-nova', 'projetos', 'terminal', 'camera', 'microfone', 'nuvem']);
  for (const t of TIPS) { assert.match(t.id, /^[a-z0-9-]{1,30}$/); assert.ok(dictMac[t.text], t.id); assert.ok(t.anchor && t.title); }
  assert.match(TIPS[0].anchor, /data-tip-anchor="conversa-nova"/);
});

test('help-ui.js: um só elemento de dica, ouvintes delegados, sem disparar eventos próprios', () => {
  const src = read('help-ui.js').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/(^|\s)\/\/.*$/, '')).join('\n');
  assert.doesNotMatch(src, /dispatchEvent|\.click\(\)|new (Mouse|Pointer|Custom)?Event/, 'evento sintético');
  assert.doesNotMatch(src, /setInterval|while\s*\(true\)|for\s*\(;;\)/, 'laço');
  assert.equal((src.match(/createElement|h\('div'/g) || []).length <= 3, true);
  assert.match(src, /document\.addEventListener\('pointerover'/);
  assert.match(src, /document\.addEventListener\('focusin'/);
});
