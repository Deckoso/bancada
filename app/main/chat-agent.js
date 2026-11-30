// Texto do agente central (v0.9 conversa, E5-T5.2): AGENTE.md (Claude, passado por --append-system-prompt-file quando há
// motor) e CLAUDE.md/AGENTS.md da pasta fixa "Conversa Simples" (quando não há motor; Codex e agy leem AGENTS.md).
// O nível da pessoa entra no texto. Os modelos ficam em templates/*.tpl (e não .md: o empacotador tira todo .md do app).
'use strict';
const fs = require('fs');
const path = require('path');

const LEVELS = ['iniciante', 'intermediario'];
const NIVEL_ROTULO = { iniciante: 'iniciante', intermediario: 'intermediário' };
const NIVEL_REGRAS = {
  iniciante: [
    '- Fale sem jargão. Se precisar de um termo técnico, explique em uma frase simples.',
    '- Antes de fazer qualquer coisa, diga o que vai fazer e por quê. Um passo por vez; não despeje listas longas.',
    '- Quando a pessoa disser que deu erro, peça um print (botão 📷 no topo do terminal) ou que cole a mensagem. Se ela tiver dificuldade para digitar, lembre que dá para falar (botão 🎤).',
    '- Nunca peça para abrir o terminal, instalar ou rodar comandos por conta própria: você mesmo faz, com a permissão dela.',
  ].join('\n'),
  intermediario: [
    '- Seja direto e curto. Não explique o básico nem conduza passo a passo: ofereça o caminho e deixe a pessoa decidir.',
    '- Pergunte só o que bloqueia. Se a pessoa já sabe usar agentes de programação, trate como colega.',
  ].join('\n'),
};

function normLevel(level) { return LEVELS.includes(level) ? level : 'intermediario'; }

function template(name) { return fs.readFileSync(path.join(__dirname, 'templates', name), 'utf8'); }

function fill(text, vars) {
  // um passo só (sem reprocessar o que foi inserido): o nome do projeto pode ter qualquer caractere
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
}

function levelVars(level) {
  const l = normLevel(level);
  return { NIVEL: NIVEL_ROTULO[l], NIVEL_REGRAS: NIVEL_REGRAS[l] };
}

// papel do agente central; dataDir = <dados>/chat (onde ficam PROJETOS.md e resumos/)
function renderAgent({ level, dataDir }) {
  return fill(template('agente.tpl'), { ...levelVars(level), PASTA_DADOS: dataDir });
}

function renderProjectInstructions({ name, level }) {
  return fill(template('projeto.tpl'), { ...levelVars(level), NOME: String(name).replace(/[\r\n]+/g, ' ').slice(0, 100) });
}
function renderProjectReadme({ name }) {
  return fill(template('projeto-readme.tpl'), { NOME: String(name).replace(/[\r\n]+/g, ' ').slice(0, 100) });
}

module.exports = { renderAgent, renderProjectInstructions, renderProjectReadme, normLevel, LEVELS, NIVEL_REGRAS };
