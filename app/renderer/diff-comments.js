// v1.0 diff (E5-T5.2): leitura do diff por linha + montagem do pedido único com os comentários.
// Funções puras (testadas em test/unit/diff-comentarios.test.js); nenhuma toca no DOM.
'use strict';
(function () {
  const MAX_COMMENTS = 40, MAX_TEXT = 400, MAX_CODE = 80;
  const clean = (s, n) => { s = String(s == null ? '' : s).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

  // texto do `git diff` → uma entrada por linha, com o número no arquivo novo (newNo) e no antigo (oldNo)
  // kind: head | hunk | add | del | ctx | meta
  function parseDiff(text) {
    const out = []; let o = 0, n = 0, inHunk = false;
    for (const l of String(text || '').split('\n')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
      if (m) { o = Number(m[1]); n = Number(m[2]); inHunk = true; out.push({ kind: 'hunk', text: l }); continue; }
      if (/^(diff |index |--- |\+\+\+ |new file|deleted file|similarity|rename |Binary )/.test(l) && !inHunk) { out.push({ kind: 'head', text: l }); continue; }
      if (/^(diff )/.test(l)) { inHunk = false; out.push({ kind: 'head', text: l }); continue; }
      if (!inHunk) { out.push({ kind: 'meta', text: l }); continue; }
      if (l.startsWith('+')) out.push({ kind: 'add', text: l, newNo: n++ });
      else if (l.startsWith('-')) out.push({ kind: 'del', text: l, oldNo: o++ });
      else if (l.startsWith('\\')) out.push({ kind: 'meta', text: l });
      else if (l === '' ) out.push({ kind: 'meta', text: l });
      else out.push({ kind: 'ctx', text: l, oldNo: o++, newNo: n++ });
    }
    return out;
  }
  // arquivo novo mostrado inteiro pela Bancada ("+++ b/x" sem @@): linhas "+" numeradas a partir de 1
  function parseNewFile(text) {
    const out = []; let n = 1; let body = false;
    for (const l of String(text || '').split('\n')) {
      if (!body) { out.push({ kind: 'head', text: l }); if (l.startsWith('+++ ')) body = true; continue; }
      out.push({ kind: 'add', text: l, newNo: n++ });
    }
    return out;
  }

  const keyOf = (c) => `${c.path}\0${c.side}${c.line}`;
  // lista de comentários com teto; mesma linha = substitui
  function addComment(list, c) {
    const text = clean(c.text, MAX_TEXT);
    const item = { path: clean(c.path, 300), side: c.side === 'old' ? 'old' : 'new', line: Math.max(1, Math.floor(Number(c.line) || 1)), code: clean(String(c.code || '').replace(/^[+\- ]/, ''), MAX_CODE), text };
    const k = keyOf(item); const i = list.findIndex(x => keyOf(x) === k);
    if (!text) { if (i >= 0) list.splice(i, 1); return list; }
    if (i >= 0) list[i] = item; else if (list.length < MAX_COMMENTS) list.push(item);
    return list;
  }

  // UM pedido só, para colar no terminal SEM Enter
  function buildRequest(list) {
    const items = (list || []).slice(0, MAX_COMMENTS);
    if (!items.length) return '';
    const byFile = new Map();
    for (const c of items) { if (!byFile.has(c.path)) byFile.set(c.path, []); byFile.get(c.path).push(c); }
    const lines = ['Revisei as suas mudanças e tenho estes comentários. Resolva cada um, sem mexer no resto:'];
    for (const [f, cs] of byFile) {
      for (const c of cs.sort((a, b) => a.line - b.line)) {
        const onde = c.side === 'old' ? `${f} (linha ${c.line} da versão antiga, já removida)` : `${f}:${c.line}`;
        lines.push(`- ${onde}${c.code ? ` [${c.code.replace(/`/g, "'")}]` : ''}: ${c.text}`);
      }
    }
    return lines.join('\n');
  }

  // pedido do botão "Está certo?": conferir, nunca consertar sozinho
  const CONFERIR = 'Confira o que você acabou de mudar: rode os testes se existirem, procure erros ou algo esquecido e me diga, em português simples, se está tudo certo. Não mude nada ainda; só me explique.';

  const api = { parseDiff, parseNewFile, addComment, buildRequest, CONFERIR, MAX_COMMENTS, MAX_TEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.DiffComments = api;
})();
