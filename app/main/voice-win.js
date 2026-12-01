// v1.0 win (H1.2): o que é só do Windows na voz, em funções puras (testáveis no Mac).
//  · onde fica o modelo: %LOCALAPPDATA%\Bancada\voz (F-023: 550 MB não vão para %APPDATA%\Roaming, que sincroniza em
//    rede de empresa/OneDrive) + migração do que já foi baixado na pasta antiga, sem baixar de novo;
//  · qual modelo cada computador aguenta (CPU/RAM) e a queda automática para o menor quando a transcrição demora demais;
//  · mensagens de erro em português: o que aconteceu e o que fazer (código de saída do Windows, antivírus, runtime, CPU).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// do mais preciso para o mais leve; a queda automática anda um degrau por vez
const ORDER = ['turbo', 'small', 'base'];

// pasta da voz: Windows → %LOCALAPPDATA%\Bancada\voz (se a variável não existir, fica na de sempre); Mac → <dados>/voz
function voiceDir({ win, userDir, localAppData = process.env.LOCALAPPDATA, home = os.homedir() }) {
  if (!win) return path.join(userDir, 'voz');
  const base = localAppData && path.win32.isAbsolute(localAppData) ? localAppData : path.win32.join(home, 'AppData', 'Local');
  return path.win32.join(base, 'Bancada', 'voz');
}

// Move o que já estava baixado para a pasta nova SEM baixar de novo. O marcador .ok guarda tamanho e data do arquivo:
// rename mantém a data (mesmo disco); entre discos, copia e devolve a data original. Nunca apaga nada que não tenha sido
// copiado inteiro. → { moved: [arquivos], from, to }
function migrateVoiceDir(oldDir, newDir, { fsx = fs } = {}) {
  const res = { moved: [], from: oldDir, to: newDir };
  if (!oldDir || !newDir || path.resolve(oldDir).toLowerCase() === path.resolve(newDir).toLowerCase()) return res;
  let names; try { names = fsx.readdirSync(oldDir); } catch { return res; }
  try { fsx.mkdirSync(newDir, { recursive: true, mode: 0o700 }); } catch { return res; }
  for (const n of names) {
    // só o que é da voz: modelos (.bin), marcador (.ok), parte baixada (.part) e o marcador de aquecimento
    if (!/^(ggml-[a-z0-9_.-]+\.bin(\.ok|\.part)?|aquecido\.txt)$/i.test(n)) continue;
    const from = path.join(oldDir, n), to = path.join(newDir, n);
    try {
      if (fsx.existsSync(to)) continue;                       // já tem na pasta nova: não sobrescreve
      try { fsx.renameSync(from, to); }
      catch {
        const st = fsx.statSync(from);
        fsx.copyFileSync(from, to);
        if (fsx.statSync(to).size !== st.size) { fsx.unlinkSync(to); continue; }
        fsx.utimesSync(to, st.atime, st.mtime);
        fsx.unlinkSync(from);
      }
      res.moved.push(n);
    } catch { /* fica na pasta antiga; o modelo é baixado de novo só se faltar de verdade */ }
  }
  // limpa a pasta antiga se esvaziou (tmp vazio incluso); se sobrou algo, deixa
  try { fsx.rmdirSync(path.join(oldDir, 'tmp')); } catch {}
  try { fsx.rmdirSync(oldDir); } catch {}
  return res;
}

// Modelo inicial por computador. Windows roda só na CPU: <= 4 processadores lógicos ou < 8 GB → "base"; <= 8 ou < 16 GB →
// "small"; senão "turbo". Mac (Metal) fica no "turbo". Quem já escolheu um modelo nos Ajustes não passa por aqui.
function recommendModel({ win, cpus = os.cpus().length, memBytes = os.totalmem() } = {}) {
  if (!win) return 'turbo';
  const gb = memBytes / 1073741824;
  if (cpus <= 4 || gb < 7.5) return 'base';
  if (cpus <= 8 || gb < 15.5) return 'small';
  return 'turbo';
}

function nextSmaller(id) { const i = ORDER.indexOf(id); return i >= 0 && i < ORDER.length - 1 ? ORDER[i + 1] : null; }

// "devagar demais": passou de 15 s e de 2,5× a duração da fala (a frase de ~10 s deveria levar 2–5 s)
function isSlow({ ms, seconds }) { return ms > Math.max(15000, seconds * 2500); }

// Códigos de saída de processo do Windows (NTSTATUS), que chegam como número com sinal ou sem
const NT = { 0xC0000135: 'dll', 0xC000007B: 'bits', 0xC0000142: 'dllinit', 0xC0000005: 'crash', 0xC0000409: 'crash', 0xC000001D: 'cpu' };
const ntName = (code) => (typeof code === 'number' ? NT[code >>> 0] : undefined);

// err = erro do execFile (killed/code/signal); stderr = fim do que o motor escreveu. → { code, message, fix }
//   fix: 'vc' (instalar runtime) | 'model' (baixar de novo) | 'antivirus' | 'slow' | null
function explainRunError(err, { win = process.platform === 'win32', stderr = '' } = {}) {
  const e = err || {};
  const tail = String(stderr || '');
  if (e.killed) return { code: 'VOICE_SLOW', fix: 'slow', message: 'A transcrição demorou demais neste computador e foi parada.' };
  if (e.code === 'ENOENT') return { code: 'VOICE_BLOCKED', fix: 'antivirus', message: win
    ? 'O Windows ou o antivírus apagou ou escondeu o motor de voz (whisper-cli.exe). Reinstale a Bancada; se acontecer de novo, libere a pasta da Bancada no antivírus.'
    : 'O motor de voz sumiu da instalação. Reinstale a Bancada.' };
  if (e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'UNKNOWN') return { code: 'VOICE_BLOCKED', fix: 'antivirus', message: win
    ? 'O Windows bloqueou o motor de voz (isso acontece com o Controle Inteligente de Aplicativos ou com o antivírus). Abra Segurança do Windows → Histórico de proteção, libere a Bancada e tente de novo.'
    : 'O sistema não deixou rodar o motor de voz. Abra Ajustes do Sistema → Privacidade e Segurança e permita a Bancada.' };
  const nt = win ? ntName(e.code) : undefined;
  if (nt === 'dll') return { code: 'VOICE_NO_VC', fix: 'vc', message: 'Falta o runtime do Visual C++ da Microsoft neste PC. Em Ajustes → Voz, clique em Instalar runtime e depois em Testar.' };
  if (nt === 'bits' || nt === 'dllinit') return { code: 'VOICE_NO_VC', fix: 'vc', message: 'O motor de voz não conseguiu carregar uma biblioteca do Windows. Instale o runtime do Visual C++ (Ajustes → Voz → Instalar runtime), reinicie o PC e tente de novo.' };
  if (nt === 'cpu') return { code: 'VOICE_CPU', fix: 'slow', message: 'O processador deste PC não tem uma instrução que o motor de voz usa. Troque o modelo para "Rápido" e tente de novo; se continuar, a voz não roda neste PC.' };
  if (nt === 'crash') return { code: 'VOICE_CRASH', fix: 'model', message: 'O motor de voz travou. Pode ser memória cheia ou modelo corrompido: feche programas pesados e tente de novo; se repetir, baixe o modelo outra vez (Ajustes → Voz).' };
  if (/out of memory|alloc|bad_alloc|failed to allocate/i.test(tail)) return { code: 'VOICE_MEMORY', fix: 'slow', message: 'Faltou memória para a voz. Feche programas pesados ou troque o modelo para "Rápido" (Ajustes → Voz).' };
  if (/failed to (open|load|read)|invalid model|bad magic/i.test(tail)) return { code: 'VOICE_MODEL', fix: 'model', message: 'Não consegui abrir o modelo de voz. Baixe de novo em Ajustes → Voz.' };
  return { code: 'VOICE_FAILED', fix: null, message: `O motor de voz falhou${e.code != null ? ` (código ${typeof e.code === 'number' && win ? '0x' + (e.code >>> 0).toString(16).toUpperCase() : e.code})` : ''}. Tente de novo; se repetir, veja Ajustes → Voz → Testar.` };
}

// Permissão de microfone do Windows (e erros do getUserMedia): texto para a tela. kind = nome do erro do navegador ou
// 'denied' (getMediaAccessStatus). Em PT, com o caminho exato nas Configurações.
const MIC_WIN = 'Configurações do Windows → Privacidade e segurança → Microfone: ligue "Acesso ao microfone", "Permitir que aplicativos acessem seu microfone" e, mais abaixo, "Permitir que aplicativos da área de trabalho acessem seu microfone" (a Bancada é um aplicativo da área de trabalho).';
const MIC_MAC = 'Ajustes do Sistema → Privacidade e Segurança → Microfone: ligue a Bancada.';

module.exports = { ORDER, voiceDir, migrateVoiceDir, recommendModel, nextSmaller, isSlow, explainRunError, ntName, MIC_WIN, MIC_MAC };
