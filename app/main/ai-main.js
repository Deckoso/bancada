'use strict';
// 1.0.5: IA principal. A pessoa escolhe em Ajustes qual IA abre por padrão (Nova conversa, terminal novo do projeto,
// botão rápido da barra de abas, "Pedir tarefa" do celular). 'auto' = o comportamento de antes: Claude, senão Codex,
// senão Google (o que estiver instalado). Escolha de IA que não está instalada não trava nada: cai no automático.
const CHOICES = ['auto', 'claude', 'codex', 'google'];
const TOKEN = { claude: 'bancada:claude', codex: 'bancada:codex', google: 'bancada:agy' };
const CHAT_ENGINE = { claude: 'claude', codex: 'codex', google: 'agy' };

// pref: valor guardado; has(id): a IA está instalada? → 'claude' | 'codex' | 'google'
function pickMain(pref, has) {
  if (pref && pref !== 'auto' && TOKEN[pref] && has(pref)) return pref;
  return has('claude') || (!has('codex') && !has('google')) ? 'claude' : has('codex') ? 'codex' : 'google';
}

module.exports = { CHOICES, TOKEN, CHAT_ENGINE, pickMain };
