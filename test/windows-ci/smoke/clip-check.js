'use strict';
// confere o resultado dos passos de clip-steps.txt (CI do Windows, app empacotado)
const r = (require(require('path').resolve(process.argv[2])).log || [])[0] || {};
const bad = [];
if (!r.passos || !r.passos.includes('terminal aberto')) bad.push('terminal não abriu');
if (r.imagemColada !== true) bad.push(`print não colou (${r.imagemErro || 'sem erro'})`);
if (!Array.isArray(r.menu) || r.menu.length !== 3) bad.push('menu do botão direito');
if (r.ctrlC !== true) bad.push(`Ctrl+C não copiou (área de transferência: ${JSON.stringify(r.trecho)})`);
if (!(r.ctrlV >= 1)) bad.push('Ctrl+V não colou no terminal');
if (bad.length) { console.error('copiar/colar FALHOU: ' + bad.join(' · ')); process.exit(1); }
console.log('copiar/colar ok: print colado, Ctrl+C copiou, Ctrl+V colou (' + r.ctrlV + 'x no terminal), menu com ' + r.menu.join(' | '));
