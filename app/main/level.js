'use strict';
// v0.9 nível: "iniciante" (tudo visível, com explicações) × "intermediário" (a tela enxuta de antes).
// Quem já usava a Bancada (onboarded) e nunca escolheu entra como intermediário, mas na primeira abertura da 0.9 aparece
// um cartão único perguntando o nível (level_ask); a resposta grava `level` e `level_chosen`.
const LEVELS = ['iniciante', 'intermediario'];
const TIP_ID = /^[a-z0-9-]{1,30}$/;

// kvGet(k, def) do banco → o que a tela precisa saber
function levelState(kvGet) {
  const onboarded = !!kvGet('onboarded', false);
  const chosen = !!kvGet('level_chosen', false);
  const saved = kvGet('level', null);
  const level = LEVELS.includes(saved) ? saved : (onboarded ? 'intermediario' : null);
  const tips = kvGet('seen_tips', []);
  return {
    level,
    level_ask: onboarded && !chosen,
    seen_tips: Array.isArray(tips) ? tips.filter(t => typeof t === 'string' && TIP_ID.test(t)).slice(0, 30) : [],
    tips_off: !!kvGet('tips_off', false),
  };
}

module.exports = { LEVELS, TIP_ID, levelState };
