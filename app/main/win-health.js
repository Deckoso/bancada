// v1.0 win (H1.3): o que atrapalha instalar/atualizar/rodar a Bancada no Windows, em funções pequenas e testáveis.
//  · Controle Inteligente de Aplicativos (Smart App Control, Windows 11): bloqueia programa sem assinatura SEM oferecer
//    "Executar assim mesmo". Fica no registro: HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy\VerifiedAndReputablePolicyState
//    (0 = desligado · 1 = ligado · 2 = avaliação). Chave ausente = Windows sem esse recurso (Windows 10). Só LEITURA.
//  · winget por caminho absoluto: o nome solto "winget" procuraria na pasta atual primeiro (resíduo do F-005).
'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const SAC_KEY = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\CI\\Policy';
const SAC_VALUE = 'VerifiedAndReputablePolicyState';

// saída do `reg query … /v VerifiedAndReputablePolicyState` → 'on' | 'eval' | 'off' | 'n/a' | 'unknown'
function parseSac(stdout, code = 0) {
  if (code !== 0 && !stdout) return 'n/a';
  const m = new RegExp(`${SAC_VALUE}\\s+REG_DWORD\\s+(0x[0-9a-fA-F]+|\\d+)`).exec(String(stdout || ''));
  if (!m) return code === 0 ? 'unknown' : 'n/a';
  const n = Number(m[1]);
  return n === 1 ? 'on' : n === 2 ? 'eval' : n === 0 ? 'off' : 'unknown';
}

// → Promise<'on'|'eval'|'off'|'n/a'|'unknown'>. Nunca lança; reg.exe é o do sistema (caminho absoluto), sem shell.
function smartAppControl({ win = process.platform === 'win32', systemRoot = process.env.SystemRoot || 'C:\\Windows', exec = execFile } = {}) {
  if (!win) return Promise.resolve('n/a');
  const reg = path.win32.join(systemRoot, 'System32', 'reg.exe');
  return new Promise((resolve) => {
    exec(reg, ['query', SAC_KEY, '/v', SAC_VALUE], { timeout: 8000, windowsHide: true, encoding: 'utf8' }, (err, stdout) => resolve(parseSac(stdout, err ? (typeof err.code === 'number' ? err.code : 1) : 0)));
  });
}

// o que mostrar para cada estado; ok:true = nada a fazer
function sacGuide(state) {
  switch (state) {
    case 'on': return { ok: false, text: 'O Controle Inteligente de Aplicativos do Windows está LIGADO. Ele bloqueia programas sem assinatura, como a Bancada, e não oferece "Executar assim mesmo".',
      hint: 'Sem desligar ele a Bancada não instala nem se atualiza neste PC. Desligar é decisão de quem cuida do PC (Segurança do Windows → Controle de aplicativos e navegador → Controle Inteligente de Aplicativos → Desativado; depois de desligado o Windows não deixa religar sem reinstalar). Veja docs/WINDOWS.md.' };
    case 'eval': return { ok: null, text: 'O Controle Inteligente de Aplicativos está em AVALIAÇÃO: por enquanto aceita a Bancada ("Executar assim mesmo"), mas pode ligar sozinho e passar a bloquear.',
      hint: 'Se ele ligar, a Bancada para de abrir após uma atualização. Veja docs/WINDOWS.md.' };
    case 'off': return { ok: true, text: 'Controle Inteligente de Aplicativos desligado: nada bloqueia a Bancada por assinatura.' };
    case 'n/a': return { ok: true, text: 'Este Windows não tem o Controle Inteligente de Aplicativos.' };
    default: return { ok: null, text: 'Não deu para ler o estado do Controle Inteligente de Aplicativos.', hint: 'Em Segurança do Windows → Controle de aplicativos e navegador dá para ver.' };
  }
}

// winget: só pelo caminho conhecido (alias de execução do app instalador), nunca por nome solto. null = não achei
function wingetPath({ localAppData = process.env.LOCALAPPDATA, exists = fs.existsSync } = {}) {
  if (!localAppData || !path.win32.isAbsolute(localAppData)) return null;
  const p = path.win32.join(localAppData, 'Microsoft', 'WindowsApps', 'winget.exe');
  return exists(p) ? p : null;
}

module.exports = { parseSac, smartAppControl, sacGuide, wingetPath, SAC_KEY, SAC_VALUE };
