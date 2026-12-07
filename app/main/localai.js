// IA local (BP-2026-12-04-001): o botão "IA local" abre o agente pi falando com um servidor de IA da sua rede.
//
// Peças: ajustes (kv) · túnel SSH (tunnel.js) ou endereço direto em rede privada · cliente HTTP só de saída
// (/v1/models, /running, /slots) · instalação do pi (2 tarballs do npm com sha512 fixo, rodando no Node do próprio
// Electron) · montagem do terminal (models.json próprio, foco curto, extensão guarda).
//
// Decisões (do blueprint):
// - D-2: a configuração do pi é DA BANCADA (PI_CODING_AGENT_DIR = <dados>/ia-local/pi); nunca toca ~/.pi;
// - D-3/D-4: túnel SSH é o padrão; endereço direto só para IP privado/.local/Tailscale (http) — público exige https;
// - D-5: sem token na 1.1 (o túnel usa a chave SSH; o servidor fica em 127.0.0.1);
// - D-11: --no-context-files por padrão (CLAUDE.md grande estoura 16k), foco curto da Bancada;
// - D-12: "servidor ocupado" pelo /running + /slots. /slots de modelo DESCARREGADO o carregaria (E0): só olha se está rodando.
// Rede: só GET para o servidor configurado; timeout 5 s; resposta até 1 MB; sem seguir redirecionamento.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');
const plat = require('./platform');
const { validHost, validPort } = require('./tunnel');

// versão travada do pi (D-1). Trocar = nova release da Bancada, com os dois hashes conferidos no registro.
const PI = {
  version: '1.8.0',
  url: 'https://registry.npmjs.org/@earendil-works/pi-coding-agent/-/pi-coding-agent-1.8.0.tgz',
  sha512: '0ZsEDc+/Gl/ag6TNpPGecIWfC0DGsaVJonAT/8erGfBbSBwd8y/MQHZ+27uKT6SdWRsNjORQgcOz+dBILLep5g==',
  maxBytes: 30 * 1024 * 1024,
};
// o pi carrega extensões com o jiti (fora do bundle; E0). jiti 2.7.0 não tem dependências.
const JITI = {
  version: '2.7.0',
  url: 'https://registry.npmjs.org/jiti/-/jiti-2.7.0.tgz',
  sha512: 'AC/7JofJvZGrrneWNaEnJeOLUx+JlGt7tNa0wZiRPT4MY1wmfKjt2+6O2p2uz2+skll8OZZmJMNqeke7kKbNgQ==',
  maxBytes: 5 * 1024 * 1024,
};
const DEFAULTS = { mode: 'tunnel', host: '', remotePort: 8080, url: '', model: '', context: 16384, maxTurns: 25, contextFiles: false };
const KV = 'localai_config';
const MAX_BODY = 1024 * 1024;
const HTTP_MS = 5000;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,127}$/;
const GUARD_FILES = ['pi-guarda.js', 'checkpoint.js', 'git-safe.js', 'platform.js'];

function err(msg, code = 'INVALID') { return Object.assign(new Error(msg), { code }); }

// http só em rede privada (o tráfego não sai da rede); fora disso, https
function privateHost(h) {
  const host = String(h || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.ts.net')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    // 100.64/10 (Tailscale) fica fora: é também a faixa de CGNAT da operadora (revisão 07/12, C6). Tailscale: use o nome .ts.net
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return /^(fc|fd)[0-9a-f]{2}:/.test(host) || host === '::1';
}

function normalizeUrl(u) {
  let x; try { x = new URL(String(u || '').trim()); } catch { throw err('endereço inválido (ex.: http://192.168.0.50:8080)'); }
  if (!/^https?:$/.test(x.protocol)) throw err('o endereço precisa começar com http:// ou https://');
  if (x.username || x.password) throw err('não coloque usuário/senha no endereço');
  if ((x.pathname && x.pathname !== '/') || x.search || x.hash) throw err('use só o endereço e a porta, sem caminho (ex.: http://192.168.0.50:8080)');
  if (x.protocol === 'http:' && !privateHost(x.hostname)) throw err('http:// só para endereço da rede local; fora dela use https:// ou o túnel SSH');
  return `${x.protocol}//${x.host}`;
}

function validateConfig(c) {
  const o = { ...DEFAULTS, ...(c && typeof c === 'object' ? c : {}) };
  const out = {};
  out.mode = o.mode === 'direct' ? 'direct' : 'tunnel';
  if (out.mode === 'tunnel') {
    out.host = String(o.host || '').trim();
    if (out.host && !validHost(out.host)) throw err('servidor inválido: use o apelido do ~/.ssh/config (letras, números, ponto, hífen)');
    out.remotePort = Number(o.remotePort);
    if (!validPort(out.remotePort)) throw err('porta inválida');
    out.url = '';
  } else {
    out.url = o.url ? normalizeUrl(o.url) : '';
    out.host = ''; out.remotePort = DEFAULTS.remotePort;
  }
  out.model = String(o.model || '').trim();
  if (out.model && !MODEL_RE.test(out.model)) throw err('nome de modelo inválido');
  out.context = Math.round(Number(o.context));
  if (!(out.context >= 2048 && out.context <= 1048576)) throw err('contexto entre 2048 e 1048576');
  out.maxTurns = Math.round(Number(o.maxTurns));
  if (!(out.maxTurns >= 5 && out.maxTurns <= 60)) throw err('limite de passos entre 5 e 60');
  out.contextFiles = !!o.contextFiles;
  return out;
}

// GET simples: timeout, teto de tamanho, sem redirecionamento
function getJson(base, p, { timeout = HTTP_MS, maxBytes = MAX_BODY } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(p, base);
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(u, { timeout, headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400) { res.resume(); return reject(err('o servidor redirecionou (não seguimos redirecionamento)', 'HTTP')); }
      let size = 0; const chunks = [];
      res.on('data', (d) => { size += d.length; if (size > maxBytes) { req.destroy(); reject(err('resposta grande demais', 'HTTP')); } else chunks.push(d); });
      res.on('end', () => {
        if (size > maxBytes) return;
        const body = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode === 404) return resolve({ status: 404, json: null });
        if (res.statusCode >= 400) return reject(err(`o servidor respondeu ${res.statusCode}`, 'HTTP'));
        try { resolve({ status: res.statusCode, json: JSON.parse(body) }); } catch { reject(err('resposta não é JSON (é mesmo um servidor de IA?)', 'HTTP')); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(err('o servidor não respondeu em 5 s', 'HTTP')); });
    req.on('error', (e) => reject(err(e.code === 'ECONNREFUSED' ? 'o servidor recusou a conexão' : `sem conexão com o servidor (${e.code || e.message})`, 'HTTP')));
  });
}

function download(url, file, { maxBytes, timeout = 120000 }) {
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(file, { mode: 0o600 });
    const h = crypto.createHash('sha512'); let size = 0;
    const req = https.get(url, { timeout }, (res) => {
      if (res.statusCode !== 200) { res.resume(); out.destroy(); return reject(err(`download falhou (${res.statusCode})`, 'DOWNLOAD')); }
      res.on('data', (d) => { size += d.length; if (size > maxBytes) { req.destroy(); out.destroy(); reject(err('download maior que o esperado', 'DOWNLOAD')); return; } h.update(d); out.write(d); });
      res.on('end', () => { if (size > maxBytes) return; out.end(() => resolve(h.digest('base64'))); });
      res.on('error', (e) => { out.destroy(); reject(e); });
    });
    req.on('timeout', () => { req.destroy(); out.destroy(); reject(err('download demorou demais', 'DOWNLOAD')); });
    req.on('error', (e) => { out.destroy(); reject(err(`download falhou (${e.code || e.message})`, 'DOWNLOAD')); });
  });
}

function run(bin, args) {
  return new Promise((resolve, reject) => execFile(bin, args, { timeout: 120000, windowsHide: true }, (e, so, se) => (e ? reject(err(String(se || e.message).slice(0, 300), 'INSTALL')) : resolve(so))));
}

class LocalAI {
  constructor({ store, tunnel, dataDir, srcDir = __dirname, execPath = process.execPath, getJsonImpl = getJson, downloadImpl = download, tarBin = plat.tarBin(), log = null }) {
    Object.assign(this, { store, tunnel, dataDir, srcDir, execPath, getJsonImpl, downloadImpl, tarBin, log });
    this.job = null;
  }

  config() { const c = this.store.kvGet(KV, null); try { return validateConfig(c || {}); } catch { return { ...DEFAULTS }; } }
  setConfig(c) {
    const v = validateConfig(c);
    this.store.kvSet(KV, v);
    if (v.mode === 'tunnel' && v.host) this.tunnel.configure({ host: v.host, remotePort: v.remotePort });
    return v;
  }
  configured() { const c = this.config(); return c.mode === 'tunnel' ? !!c.host : !!c.url; }

  // endereço base para quem usa (abre o túnel se for o caso; `who` libera depois com done(who))
  async base(who) {
    const c = this.config();
    if (c.mode === 'direct') { if (!c.url) throw err('servidor de IA local não configurado'); return c.url; }
    if (!c.host) throw err('servidor de IA local não configurado');
    this.tunnel.configure({ host: c.host, remotePort: c.remotePort });
    const port = await this.tunnel.acquire(who);
    return `http://127.0.0.1:${port}`;
  }
  done(who) { this.tunnel.release(who); }   // soltar quem não segurava não faz nada (e vale mesmo se o modo mudou)

  async models(base) {
    const r = await this.getJsonImpl(base, '/v1/models');
    const data = r.json && Array.isArray(r.json.data) ? r.json.data : [];
    return data.filter(m => m && typeof m.id === 'string' && MODEL_RE.test(m.id)).slice(0, 100).map(m => ({ id: m.id, name: typeof m.name === 'string' ? m.name.slice(0, 80) : m.id }));
  }

  // { busy: true|false|null, loaded: [ids] } — null = o servidor não diz
  async busy(base, model = null) {
    const run = await this.getJsonImpl(base, '/running').catch(() => ({ status: 404 }));
    if (run.status === 200 && run.json && Array.isArray(run.json.running)) {
      // llama-swap: só consulta /slots de modelo que já está carregado (consultar um descarregado o carregaria)
      const loaded = run.json.running.filter(r => r && typeof r.model === 'string').map(r => r.model);
      const targets = loaded.filter(m => !model || m === model || loaded.length === 1).filter(m => MODEL_RE.test(m));
      for (const m of targets) {
        const s = await this.getJsonImpl(base, `/upstream/${encodeURIComponent(m)}/slots`).catch(() => null);
        if (s && Array.isArray(s.json) && s.json.some(x => x && x.is_processing)) return { busy: true, loaded };
      }
      return { busy: false, loaded };
    }
    const s = await this.getJsonImpl(base, '/slots').catch(() => null);   // llama-server direto
    if (s && Array.isArray(s.json)) return { busy: s.json.some(x => x && x.is_processing), loaded: [] };
    return { busy: null, loaded: [] };
  }

  // botão Testar: abre o túnel (se for o caso), lista os modelos e diz se está livre
  async test() {
    const who = 'testar';
    try {
      const base = await this.base(who);
      const models = await this.models(base);
      const b = await this.busy(base, this.config().model || null);
      return { ok: true, models, busy: b.busy, loaded: b.loaded, pi: this.piStatus() };
    } catch (e) {
      return { ok: false, error: e.message, pi: this.piStatus() };
    } finally { this.done(who); }
  }

  // ---------- pi ----------
  piDir() { return path.join(this.dataDir, `pi-${PI.version}`); }
  piCli() { return path.join(this.piDir(), 'package', 'dist', 'bundle', 'cli.js'); }
  piStatus() {
    const ok = fs.existsSync(this.piCli()) && fs.existsSync(path.join(this.piDir(), 'package', 'node_modules', 'jiti', 'package.json'));
    return { installed: ok, version: ok ? PI.version : null, wanted: PI.version, installing: !!this.job };
  }

  install() {
    if (this.job) return this.job;
    this.job = this._install().finally(() => { this.job = null; });
    return this.job;
  }

  async _install() {
    if (this.piStatus().installed) return this.piStatus();
    fs.mkdirSync(this.dataDir, { recursive: true, mode: 0o700 });
    const tmp = fs.mkdtempSync(path.join(this.dataDir, 'baixando-'));
    const partial = this.piDir() + '.parcial';
    try {
      const piTgz = path.join(tmp, 'pi.tgz'); const jitiTgz = path.join(tmp, 'jiti.tgz');
      const h1 = await this.downloadImpl(PI.url, piTgz, { maxBytes: PI.maxBytes });
      if (h1 !== PI.sha512) throw err('o arquivo baixado do pi não confere (hash diferente): não instalei', 'HASH');
      const h2 = await this.downloadImpl(JITI.url, jitiTgz, { maxBytes: JITI.maxBytes });
      if (h2 !== JITI.sha512) throw err('o arquivo baixado do jiti não confere (hash diferente): não instalei', 'HASH');
      fs.rmSync(partial, { recursive: true, force: true });
      fs.mkdirSync(path.join(partial, 'package', 'node_modules', 'jiti'), { recursive: true, mode: 0o700 });
      await run(this.tarBin, ['-xzf', piTgz, '-C', partial]);
      await run(this.tarBin, ['-xzf', jitiTgz, '-C', path.join(partial, 'package', 'node_modules', 'jiti'), '--strip-components=1']);
      // nada pode ter saído da pasta (tar com ../ ou link): confere que o que importa está onde deve
      if (!fs.existsSync(path.join(partial, 'package', 'dist', 'bundle', 'cli.js'))) throw err('pacote do pi incompleto', 'INSTALL');
      fs.rmSync(this.piDir(), { recursive: true, force: true });
      fs.renameSync(partial, this.piDir());
      if (this.log) this.log.info('localai', `pi ${PI.version} instalado`);
      return this.piStatus();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.rmSync(partial, { recursive: true, force: true });
    }
  }

  // ---------- terminal ----------
  // copia a extensão guarda + o que ela usa para fora do app (o pi lê arquivo comum; no app empacotado estão no asar)
  guardDir() {
    const dir = path.join(this.dataDir, 'guarda');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const f of GUARD_FILES) fs.writeFileSync(path.join(dir, f), fs.readFileSync(path.join(this.srcDir, f)), { mode: 0o600 });
    return path.join(dir, 'pi-guarda.js');
  }

  writeModels(base, models, model) {
    const c = this.config();
    const agentDir = path.join(this.dataDir, 'pi');
    fs.mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    const ids = [...new Set([model, ...models.map(m => m.id)].filter(Boolean))];
    const cfg = { providers: { 'bancada-local': { name: 'IA local', baseUrl: `${base}/v1`, api: 'openai-completions', apiKey: 'local',
      compat: { maxTokensField: 'max_tokens', supportsDeveloperRole: false, supportsReasoningEffort: false },
      models: ids.map(id => ({ id, name: id, contextWindow: c.context, maxTokens: 4096, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })) } } };
    fs.writeFileSync(path.join(agentDir, 'models.json'), JSON.stringify(cfg, null, 2), { mode: 0o600 });
    return agentDir;
  }

  focusText(project, dir, { bash = false } = {}) {
    return [
      `Você trabalha no projeto "${String(project.name || '').slice(0, 80)}", na pasta ${dir}.`,
      'Responda sempre em português do Brasil.',
      // prova 07/12: sem bash e com "rode para testar" no pedido, o modelo entrava em laço reescrevendo arquivos até o limite
      ...(bash ? [] : ['Você NÃO consegue rodar comandos nem programas aqui: só ler, criar e editar arquivos. Se o pedido mandar rodar ou testar, não tente: termine o código e diga em uma linha qual comando a pessoa deve rodar para testar.']),
      'Só crie ou altere os arquivos que o pedido precisa. Nunca sobrescreva um arquivo que já existe só para testar: para testar, crie um arquivo novo com nome próprio.',
      'Antes de editar um arquivo que já existe, leia esse arquivo.',
      'Ao terminar, diga em 1 a 3 frases o que mudou e em quais arquivos. Não invente números: se não contou, não diga.',
    ].join('\n');
  }

  // monta o comando do terminal "IA local": devolve { cwd, exec, warning } para o pty
  async launch({ terminal, project, level = 'intermediario', eventsDir, win = plat.IS_WIN }) {
    const projDir = (project.paths || [])[0] || null;
    if (!projDir) return { cwd: terminal.cwd || os.homedir(), exec: null, warning: 'Este projeto não tem pasta: a IA local precisa de uma pasta para gravar.' };
    if (!this.piStatus().installed) return { cwd: projDir, exec: null, warning: 'A IA local ainda não está instalada: Ajustes → IA local (servidor) → Instalar.' };
    if (!this.configured()) return { cwd: projDir, exec: null, warning: 'Configure o servidor: Ajustes → IA local (servidor).' };
    const c = this.config();
    const model = (terminal.local_model && MODEL_RE.test(terminal.local_model) ? terminal.local_model : '') || c.model;
    let base;
    try { base = await this.base(terminal.id); } catch (e) { return { cwd: projDir, exec: null, warning: `IA local: ${e.message}` }; }
    let models = [];
    try { models = await this.models(base); } catch (e) { this.done(terminal.id); return { cwd: projDir, exec: null, warning: `IA local: ${e.message}` }; }
    const chosen = model || (models[0] && models[0].id);
    if (!chosen) { this.done(terminal.id); return { cwd: projDir, exec: null, warning: 'IA local: o servidor não tem nenhum modelo.' }; }
    try { return this._spec({ terminal, project, level, eventsDir, win, c, base, models, chosen, projDir }); }
    catch (e) { this.done(terminal.id); throw e; }
  }

  _spec({ terminal, project, level, eventsDir, win, c, base, models, chosen, projDir }) {
    const agentDir = this.writeModels(base, models, chosen);
    const focusDir = path.join(this.dataDir, 'foco'); fs.mkdirSync(focusDir, { recursive: true, mode: 0o700 });
    const focusFile = path.join(focusDir, `${terminal.id}.md`);
    
    const guard = this.guardDir();
    const tools = level === 'intermediario' ? 'read,edit,write,bash' : 'read,edit,write';   // D-10: iniciante sem bash
    fs.writeFileSync(focusFile, this.focusText(project, projDir, { bash: level === 'intermediario' }), { mode: 0o600 });
    // variáveis vão pelo ambiente do pty (extraEnv), não pela linha de comando: caminhos com espaço ("Application Support")
    const env = { PI_CODING_AGENT_DIR: agentDir, BANCADA_PI_MAX_TURNS: String(c.maxTurns), BANCADA_PI_ROOT: projDir };
    if (eventsDir) env.BANCADA_EVENTS_DIR = eventsDir;
    const tokens = [{ v: this.execPath, quote: true }, { v: this.piCli(), quote: true },
      { v: '--offline' }, { v: '--no-approve' }, { v: '--provider' }, { v: 'bancada-local' }, { v: '--model' }, { v: chosen, quote: true },
      ...(c.contextFiles ? [] : [{ v: '--no-context-files' }]),
      { v: '--append-system-prompt' }, { v: focusFile, quote: true }, { v: '--tools' }, { v: tools }, { v: '-e' }, { v: guard, quote: true }];
    return { cwd: projDir, exec: plat.renderCommand({ env: [['ELECTRON_RUN_AS_NODE', '1']], tokens }, win), env, model: chosen, base };
  }
}

module.exports = { LocalAI, validateConfig, normalizeUrl, privateHost, getJson, PI, JITI, DEFAULTS, KV, GUARD_FILES };
