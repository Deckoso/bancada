// v1.0 win (H1.1): o texto que o recorte (e a imagem colada) escreve no terminal, e o que fazer no Windows para o Claude
// reconhecer a imagem.
//
// POR QUE no Windows o caminho vai com barras normais (C:/Users/...) e não com contrabarras (C:\Users\...):
// o Claude Code (conferido no código da 2.1.333) decide se um texto colado é uma imagem assim:
//   trim → tira UMA aspa de cada ponta (" ou ') → se NÃO for WSL, apaga toda contrabarra que antecede qualquer caractere
//   (replace(/\\(.)/g, '$1'): é o "desescape" de arrastar arquivo no Mac/Linux) → testa a extensão → confere que o arquivo existe.
// Num caminho do Windows com contrabarras, "C:\Users\Ana\a.png" vira "C:UsersAnaa.png": o arquivo "não existe" e o Claude
// trata o texto como texto comum — o print "não chegou" (relato do dono e do pai, 0.8). Com barras normais não há o que
// apagar, o Windows aceita C:/Users/... em qualquer API, e o PowerShell também. Mesmo sem prova num Windows real, não custa
// nada e é a causa mais provável; por garantia, a imagem também vai para a área de transferência (Alt+V no Claude do Windows;
// documentação: https://code.claude.com/docs/en/interactive-mode#general-controls — "Alt+V (Windows and WSL): paste image").
//
// Aspas: o Claude aceita " ou ' em volta do caminho inteiro. No PowerShell, aspas simples são literais (nada expande); só que
// um apóstrofo no nome ("O'Brien") vira '' e o Claude não desfaz isso. Então: sem apóstrofo → aspas simples; com apóstrofo e
// sem nenhum $ ` " → aspas duplas (também literais nesse caso); com tudo junto → aspas simples dobradas (melhor esforço; Alt+V).
'use strict';
const plat = require('./platform');

const ALT_V_HINT = 'Se o Claude não mostrar [Image #1], aperte Alt+V: a imagem também está na área de transferência.';

function forwardSlashes(p) { return String(p).replace(/\\/g, '/'); }

// texto de caminho para colar no terminal (sem o espaço final)
function quote(file, win = plat.IS_WIN) {
  if (!win) return plat.quotePath(file, false);
  const f = forwardSlashes(file);
  if (!/['\u2018\u2019\u201A\u201B]/.test(f)) return `'${f}'`;       // o PowerShell trata ‘ ’ ‚ ‛ como apóstrofo
  if (!/[$`"\u201C\u201D\u201E]/.test(f)) return `"${f}"`;
  return plat.qPs(f);
}

// o que vai ao terminal: caminho + 1 espaço (a pessoa continua digitando); o Claude faz trim antes de olhar
function text(file, win = plat.IS_WIN) { return quote(file, win) + ' '; }

// Espelho do desembrulhar do Claude Code 2.1.333 (função Rws), SÓ para teste: o que o Claude enxerga do texto colado
function claudeUnwrap(pasted, { wsl = false } = {}) {
  let e = String(pasted).trim();
  if ((e.startsWith('"') && e.endsWith('"')) || (e.startsWith("'") && e.endsWith("'"))) e = e.slice(1, -1);
  if (wsl && /^(?:[A-Za-z]:\\|\\\\)/.test(e)) return e;
  return e.replace(/\\(.)/g, '$1');
}

module.exports = { quote, text, forwardSlashes, claudeUnwrap, ALT_V_HINT };
