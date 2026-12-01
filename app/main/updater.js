// Atualização automática (v0.8).
//  · Autoria: latest.yml e latest-mac.yml são ASSINADOS (Ed25519) por quem gera a Release (scripts/release.js, chave
//    privada fora do repositório). A chave pública está fixa aqui (UPDATE_PUBLIC_KEY). O app baixa o manifesto e o .sig
//    por conta própria e confere ANTES de aceitar qualquer versão; sem .sig válido não atualiza (falha fechada, no
//    registro). O SHA-512 que vale é o do manifesto assinado — quem só consegue publicar na Release não instala nada.
//  · Windows: electron-updater (Release pública do GitHub Deckoso/bancada, sem token), só para baixar: a versão e o
//    SHA-512 que ele anuncia têm de ser os do manifesto assinado; terminado o download, o SHA-512 do arquivo baixado é
//    conferido de novo contra o manifesto assinado e, só então, instala AO SAIR (quitAndInstall no before-quit, com
//    nova conferência do arquivo). Divergiu → apaga e não instala. Sem certificado de código do Windows
//    (verifyUpdateCodeSignature → null): a assinatura do manifesto + o hash são a garantia.
//  · Mac: atualizador nosso (o Squirrel.Mac exige assinatura paga). Lê latest-mac.yml (assinado) da Release, baixa o .zip
//    universal para <dados>/atualizacao/, confere SHA-512 e tamanho, extrai com ditto para staging, confere
//    codesign --verify --deep --strict e que o designated requirement (DR) do app novo é IGUAL ao do instalado; troca
//    ao sair com um script destacado (aguarda a Bancada fechar, guarda o antigo em atualizacao/anterior, põe o novo,
//    confere de novo e reabre). NUNCA reassina: a chave de assinatura não existe na máquina de quem recebe.
//    Instalado com assinatura local (ad-hoc) ou desconhecida → não troca; mostra "baixe pelo site".
//  · v0.9: "Buscar atualizações" à vista (topo dos Ajustes, menu do app, bandeja) e "Atualizar agora" (installNow): reinicia e
//    instala na hora, com as MESMAS conferências (hash do arquivo no Windows; CDHash/DR no script do Mac). Nada disso afrouxa
//    a segurança: a fonte continua sendo a Release assinada, nunca um branch.
//  · Os dois: 1 checagem por dia (+ botão "Buscar atualizações"), desligável; versão menor ou igual é
//    recusada (sem downgrade); rede só HTTPS de SAÍDA para os hosts do GitHub abaixo, redirecionamento conferido a cada
//    salto; nenhuma porta. Tudo no registro (log.js).
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { spawn, execFile } = require('child_process');

const OWNER = 'Deckoso', REPO = 'bancada';
const BASE = `https://github.com/${OWNER}/${REPO}/releases`;
const ALLOWED_HOSTS = new Set(['github.com', 'api.github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const DAY_MS = 24 * 3600 * 1000;
const FIRST_MS = 90 * 1000;          // 1ª checagem 90 s depois de abrir (não disputa com a abertura)
const TICK_MS = 3600 * 1000;         // de hora em hora vê se já passou 1 dia (um único temporizador)
const MAX_HOPS = 5;
const MAX_YML = 64 * 1024;
const MAX_ZIP = 1024 * 1048576;      // 1 GB: muito acima do zip real (~230 MB); só barra resposta absurda
const BUNDLE_ID = 'com.mcpp.bancada';
const MAX_SIG = 1024;

// chave pública Ed25519 (SPKI, DER em base64) de quem assina os manifestos; a privada nunca está no repositório
const UPDATE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAcoJA62Iza2DmegSPrXQyt4qzxa/A9MrlzeuTz9V2HKM=';

const bad = (msg, code) => Object.assign(new Error(msg), { code });

// ---------- versão ----------
// só X.Y.Z (sem pré-lançamento): o canal é a Release estável
function parseVersion(v) { const m = /^(\d{1,4})\.(\d{1,5})\.(\d{1,6})$/.exec(String(v || '').trim()); return m ? m.slice(1).map(Number) : null; }
function cmpVersion(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) throw bad(`versão inválida: ${!x ? a : b}`, 'VERSION');
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

// ---------- latest*.yml (formato do electron-builder; parser mínimo, sem dependência) ----------
function unq(s) { s = String(s).trim(); if ((s[0] === "'" && s.endsWith("'")) || (s[0] === '"' && s.endsWith('"'))) s = s.slice(1, -1); return s; }
function parseLatestYml(text) {
  if (typeof text !== 'string' || text.length > MAX_YML) throw bad('latest.yml inválido', 'YML');
  const out = { files: [] }; let cur = null; let inFiles = false;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    let m;
    if ((m = /^([A-Za-z0-9_]+):\s*(.*)$/.exec(raw))) {
      inFiles = m[1] === 'files'; cur = null;
      if (!inFiles) out[m[1]] = unq(m[2]);
    } else if (inFiles && (m = /^\s+-\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(raw))) {
      cur = { [m[1]]: unq(m[2]) }; out.files.push(cur);
    } else if (inFiles && cur && (m = /^\s+([A-Za-z0-9_]+):\s*(.*)$/.exec(raw))) {
      cur[m[1]] = unq(m[2]);
    }
  }
  if (!parseVersion(out.version)) throw bad(`latest.yml sem versão válida (${out.version || 'nada'})`, 'YML');
  for (const f of out.files) if (f.size != null) f.size = Number(f.size);
  // v1.0 update: campos opcionais DENTRO do manifesto assinado (a assinatura cobre o texto inteiro; manifestos antigos, sem eles, seguem valendo)
  if (out.stagingPercentage != null) {
    if (!/^\d{1,3}$/.test(out.stagingPercentage) || Number(out.stagingPercentage) > 100) throw bad(`latest.yml com stagingPercentage inválido (${String(out.stagingPercentage).slice(0, 20)})`, 'YML');
    out.stagingPercentage = Number(out.stagingPercentage);
  }
  if (out.validUntil != null) {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(out.validUntil);
    const t = Date.parse(out.validUntil);
    if (!(dateOnly || /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(out.validUntil)) || Number.isNaN(t)) throw bad('latest.yml com validUntil inválido', 'YML');
    out.validUntilMs = dateOnly ? t + 86400000 - 1 : t;   // só a data = vale até o fim desse dia (UTC)
  }
  return out;
}

// arquivo do Mac na Release: o .zip universal da MESMA versão do yml, com SHA-512 e tamanho
function macAsset(info) {
  const want = `Bancada-${info.version}-universal-mac.zip`;
  const f = info.files.find(x => x.url === want);
  if (!f) throw bad(`latest-mac.yml sem ${want}`, 'YML');
  if (!/^[A-Za-z0-9+/]{86}==$/.test(f.sha512 || '')) throw bad('SHA-512 ausente ou malformado no latest-mac.yml', 'YML');
  if (!(f.size > 0 && f.size <= MAX_ZIP)) throw bad('tamanho do zip ausente ou absurdo no latest-mac.yml', 'YML');
  return { name: want, sha512: f.sha512, size: f.size, url: `${BASE}/download/v${info.version}/${want}` };
}

// ---------- assinatura do manifesto (Ed25519) ----------
// a mensagem assinada amarra o NOME do manifesto: a assinatura do latest.yml não serve para o latest-mac.yml
function manifestMessage(name, bytes) { return Buffer.concat([Buffer.from(`bancada-atualizacao-v1\n${name}\n`, 'utf8'), Buffer.from(bytes)]); }
function verifyManifest(name, bytes, sigText, publicKey = UPDATE_PUBLIC_KEY) {
  try {
    const b64 = String(sigText || '').trim();
    if (!/^[A-Za-z0-9+/]{86}==$/.test(b64)) return false;              // 64 bytes
    const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519') return false;
    return crypto.verify(null, manifestMessage(name, bytes), key, Buffer.from(b64, 'base64'));
  } catch { return false; }
}
// baixa <name> da última Release e o <name>.sig DA MESMA versão; só devolve o manifesto se a assinatura conferir
// opts.pinned: versão exata (lê da tag dela, não da "última"); opts.now: relógio (validade dentro do manifesto assinado, I-4)
async function fetchSignedManifest(name, transport, publicKey = UPDATE_PUBLIC_KEY, { now = Date.now, pinned = null } = {}) {
  const res = await open(pinned ? `${BASE}/download/v${pinned}/${name}` : `${BASE}/latest/download/${name}`, transport);
  const bytes = await readSmallBuf(res.body, MAX_YML);
  const info = parseLatestYml(bytes.toString('utf8'));   // só para saber a versão (o .sig vem da mesma tag)
  let sigText;
  try { const s = await open(`${BASE}/download/v${info.version}/${name}.sig`, transport); sigText = (await readSmallBuf(s.body, MAX_SIG)).toString('utf8'); }
  catch (e) { if (e.code === 'NOTFOUND') throw bad(`${name} da versão ${info.version} sem assinatura (.sig): atualização recusada`, 'SIG'); throw e; }
  if (!verifyManifest(name, bytes, sigText, publicKey)) throw bad(`assinatura do ${name} (versão ${info.version}) não confere: atualização recusada`, 'SIG');
  if (pinned && info.version !== pinned) throw bad(`${name} da tag v${pinned} diz ${info.version}: recusado`, 'SIG');
  // só depois de a assinatura conferir: um manifesto velho (congelamento) vencido não vale mais
  if (info.validUntilMs && now() > info.validUntilMs) throw bad(`o ${name} (versão ${info.version}) venceu em ${info.validUntil}: atualização recusada`, 'SIG');
  return info;
}
// SHA-512 (base64) de um arquivo, em fluxo
function fileSha512(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512'); const s = fs.createReadStream(file);
    s.on('data', (c) => h.update(c)); s.on('error', reject); s.on('end', () => resolve(h.digest('base64')));
  });
}
function fileSha512Sync(file) {
  const h = crypto.createHash('sha512'); const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(4 * 1048576);
  try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest('base64');
}
// instalador do Windows no manifesto assinado: o .exe da MESMA versão, com SHA-512 e tamanho
function winAsset(info) {
  const want = `Bancada-Setup-${info.version}-windows-x64.exe`;
  const f = info.files.find(x => x.url === want);
  if (!f) throw bad(`latest.yml sem ${want}`, 'YML');
  if (!/^[A-Za-z0-9+/]{86}==$/.test(f.sha512 || '')) throw bad('SHA-512 ausente ou malformado no latest.yml', 'YML');
  return { name: want, sha512: f.sha512, size: f.size || null };
}

// ---------- atualização em etapas (staging) ----------
// id aleatório por máquina (guardado no kv, nunca dado pessoal) → balde 0..99 estável: quem está no balde < N% recebe primeiro,
// e subir de 10% para 50% só ACRESCENTA gente (nunca tira quem já recebeu)
function stagingBucket(id) { return crypto.createHash('sha256').update(`bancada-staging-v1\n${id}`).digest().readUInt32BE(0) % 100; }
function stagingAllows(id, pct) { return pct == null || pct >= 100 || stagingBucket(id) < pct; }

function hostAllowed(url) {
  let u; try { u = new URL(url); } catch { return false; }
  return u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname) && !u.username && !u.password && (u.port === '' || u.port === '443');
}

// ---------- rede (só saída HTTPS; redirecionamento seguido aqui, conferindo o host a cada salto) ----------
// transport(url) → Promise<{ status, headers, body: Readable }>. O padrão usa https sem seguir redirecionamento.
function httpsTransport(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Bancada-atualizador', Accept: '*/*' }, timeout: 30000 }, (res) => resolve({ status: res.statusCode, headers: res.headers, body: res }));
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')));
    req.on('error', reject);
  });
}
async function open(url, transport) {
  let cur = url;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    if (!hostAllowed(cur)) throw bad(`endereço fora da lista permitida: ${safeHost(cur)}`, 'HOST');
    const r = await transport(cur);
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const loc = r.headers && (r.headers.location || r.headers.Location);
      drain(r.body);
      if (!loc) throw bad('redirecionamento sem destino', 'HTTP');
      cur = new URL(loc, cur).href; continue;
    }
    if (r.status !== 200) { drain(r.body); throw bad(`HTTP ${r.status}`, r.status === 404 ? 'NOTFOUND' : 'HTTP'); }
    return r;
  }
  throw bad('redirecionamentos demais', 'HTTP');
}
function drain(body) { try { if (body && body.resume) body.resume(); } catch {} }
function safeHost(u) { try { return new URL(u).hostname || '?'; } catch { return '?'; } }
function readSmallBuf(body, max) {
  return new Promise((resolve, reject) => {
    const parts = []; let n = 0;
    body.on('data', (c) => { n += c.length; if (n > max) { body.destroy(); reject(bad('resposta grande demais', 'HTTP')); } else parts.push(c); });
    body.on('end', () => resolve(Buffer.concat(parts))); body.on('error', reject);
  });
}
// grava em arquivo calculando o SHA-512 ao passar (nada inteiro na memória); confere tamanho e hash
function download(body, file, { size, sha512, onProgress }) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha512'); let n = 0; let lastPct = -1; let failed = false;
    const out = fs.createWriteStream(file, { mode: 0o600 });
    const fail = (e) => { if (failed) return; failed = true; body.destroy && body.destroy(); out.destroy(); try { fs.rmSync(file, { force: true }); } catch {} reject(e); };
    body.on('data', (c) => {
      n += c.length;
      if (n > size) return fail(bad('o arquivo baixado é maior que o anunciado', 'SIZE'));
      h.update(c);
      const pct = Math.floor((n / size) * 100); if (pct !== lastPct && onProgress) { lastPct = pct; onProgress(pct); }
    });
    body.on('error', fail); out.on('error', fail);
    body.on('end', () => out.end());
    out.on('finish', () => {
      if (failed) return;
      if (n !== size) return fail(bad(`tamanho não confere (${n} de ${size} bytes)`, 'SIZE'));
      const got = h.digest('base64');
      if (got !== sha512) return fail(bad('SHA-512 não confere com o latest-mac.yml assinado', 'HASH'));
      resolve({ bytes: n });
    });
    body.pipe(out, { end: false });
  });
}

// ---------- ferramentas do Mac (injetáveis nos testes) ----------
function execTool(cmd, args) {
  return new Promise((resolve) => execFile(cmd, args, { timeout: 120000, maxBuffer: 4 * 1048576 }, (err, stdout, stderr) =>
    resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') })));
}
// designated requirement de um .app ("designated => …"), ou null
async function designatedReq(exec, app) {
  const r = await exec('/usr/bin/codesign', ['-d', '-r-', app]);
  const m = /^designated => (.+)$/m.exec(`${r.stdout}\n${r.stderr}`);
  return r.code === 0 && m ? m[1].trim() : null;
}
// CDHash do objeto conferido (amarra "conferir" e "trocar" ao MESMO app: outra Bancada assinada, até mais velha, não serve)
async function cdHash(exec, app) {
  const r = await exec('/usr/bin/codesign', ['-dvvv', app]);
  const m = /^CDHash=([0-9a-f]{40,64})$/m.exec(`${r.stdout}\n${r.stderr}`);
  return r.code === 0 && m ? m[1] : null;
}
// DR que serve para comparar: identidade de certificado (não ad-hoc/cdhash)
function stableDr(dr) { return !!dr && /certificate leaf\s*=\s*H"[0-9a-f]{40}"/i.test(dr) && !/\bcdhash\b/.test(dr) && dr.includes(`identifier "${BUNDLE_ID}"`); }

// .app que está rodando, a partir do executável (…/Bancada.app/Contents/MacOS/Bancada)
function bundleOf(execPath) { const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(execPath || ''); return m ? m[1] : null; }
// onde a troca não pode acontecer (Gatekeeper "translocou" o app, ou ele roda de dentro do .dmg)
function placeProblem(app) {
  if (!app) return 'não achei o app instalado';
  if (/\/AppTranslocation\//.test(app)) return 'a Bancada está rodando de um lugar temporário do macOS: arraste-a para Aplicativos';
  if (/^\/Volumes\//.test(app)) return 'a Bancada está rodando de dentro do disco (.dmg): arraste-a para Aplicativos';
  try { fs.accessSync(path.dirname(app), fs.constants.W_OK); } catch { return 'sem permissão para trocar o app nessa pasta'; }
  return null;
}

// aspas simples seguras para sh
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
// script da troca (roda destacado, depois que a Bancada fecha)
function swapScript({ pid, staged, app, backup, dr, logFile, reopen = true, version = '', cdhash = '' }) {
  const LSREG = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  return `#!/bin/sh
# Bancada — troca da versão ao sair (gerado pela própria Bancada; não reassina nada)
PID=${Number(pid) || 0}
NEW=${q(staged)}
APP=${q(app)}
OLD=${q(backup)}
DR=${q(dr)}
VER=${q(parseVersion(version) ? version : '0.0.0')}
CDH=${q(/^[0-9a-f]{40,64}$/.test(cdhash) ? cdhash : 'nenhum')}
exec >>${q(logFile)} 2>&1
echo "[$(date)] esperando a Bancada fechar para trocar"
i=0
while kill -0 "$PID" 2>/dev/null; do i=$((i+1)); if [ "$i" -gt 240 ]; then echo "desisti: a Bancada continuou aberta"; exit 0; fi; sleep 0.5; done
sleep 1
/usr/bin/codesign --verify --deep --strict "$NEW" || { echo "recusado: assinatura do app novo"; exit 1; }
GOT=$(/usr/bin/codesign -d -r- "$NEW" 2>&1 | /usr/bin/sed -n 's/^designated => //p')
[ "$GOT" = "$DR" ] || { echo "recusado: identidade (DR) do app novo diferente"; exit 1; }
# o MESMO app que a Bancada conferiu (CDHash) e a versão que ela conferiu — nada trocado no meio do caminho
GOTH=$(/usr/bin/codesign -dvvv "$NEW" 2>&1 | /usr/bin/sed -n 's/^CDHash=//p')
[ "$GOTH" = "$CDH" ] || { echo "recusado: não é o app que foi conferido (CDHash diferente)"; exit 1; }
GOTV=$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$NEW/Contents/Info.plist" 2>/dev/null)
[ "$GOTV" = "$VER" ] || { echo "recusado: versão do app novo ($GOTV) diferente da conferida ($VER)"; exit 1; }
/bin/rm -rf "$OLD"
/bin/mkdir -p "$(/usr/bin/dirname "$OLD")"
/bin/mv "$APP" "$OLD" || { echo "não consegui tirar o app antigo"; exit 1; }
if ! /bin/mv "$NEW" "$APP"; then echo "não consegui pôr o app novo; voltando"; /bin/rm -rf "$APP"; /bin/mv "$OLD" "$APP"; exit 1; fi
if ! /usr/bin/codesign --verify --deep --strict "$APP"; then echo "app novo não confere no lugar; voltando"; /bin/rm -rf "$APP"; /bin/mv "$OLD" "$APP"; exit 1; fi
GOTH=$(/usr/bin/codesign -dvvv "$APP" 2>&1 | /usr/bin/sed -n 's/^CDHash=//p')
if [ "$GOTH" != "$CDH" ]; then echo "o app no lugar não é o conferido; voltando"; /bin/rm -rf "$APP"; /bin/mv "$OLD" "$APP"; exit 1; fi
${LSREG} -f "$APP" 2>/dev/null
echo "[$(date)] trocada"
${reopen ? '/usr/bin/open "$APP"' : 'true'}
`;
}

// ---------- Mac ----------
class MacUpdater {
  // dir: <dados>/atualizacao · app: .app instalado · currentVersion · transport/exec: injetáveis (testes)
  constructor({ dir, app, currentVersion, transport = httpsTransport, exec = execTool, log = null, spawnSwap = null, publicKey = UPDATE_PUBLIC_KEY, now = () => Date.now() }) {
    this.dir = dir; this.app = app; this.current = currentVersion; this.transport = transport; this.exec = exec; this.log = log; this.publicKey = publicKey; this.now = now;
    this.spawnSwap = spawnSwap || ((script) => { const c = spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' }); c.unref(); });
    this.ready = null;   // { version, staged, dr }
  }
  get stageDir() { return path.join(this.dir, 'nova'); }
  // versão já preparada numa abertura anterior (baixou e conferiu, mas a Bancada não fechou ainda)
  async restore() {
    const staged = path.join(this.stageDir, 'Bancada.app');
    if (!fs.existsSync(staged)) return null;
    try {
      const ver = await this.plist(staged, 'CFBundleShortVersionString');
      if (cmpVersion(ver, this.current) <= 0) { this.clean(); return null; }
      const installedDr = await this.installedDr();
      const r = await this.verifyApp(staged, ver, installedDr);
      // I-3: a versão preparada tem de ser a que o manifesto ASSINADO de agora anuncia (senão é sobra velha/trocada)
      let info;
      try { info = await fetchSignedManifest('latest-mac.yml', this.transport, this.publicKey, { now: this.now }); }
      catch (e) { this.warn(`versão preparada guardada, mas sem conferir o manifesto agora (${e.message}); a próxima procura confere`); return null; }   // sem rede: não apaga 230 MB à toa; check() reaproveita
      if (info.version !== ver) { this.warn(`versão preparada (${ver}) não é a do manifesto assinado (${info.version}): descartada`); this.clean(); return null; }
      this.ready = { version: ver, staged, dr: r.dr, cdhash: r.cdhash };
      return this.ready;
    } catch (e) { this.warn(`versão preparada descartada: ${e.message}`); this.clean(); return null; }
  }
  // v1.0: a cópia preparada de uma abertura anterior serve se confere agora contra a versão que o manifesto assinado anuncia
  async reuseStaged(version, installedDr) {
    const staged = path.join(this.stageDir, 'Bancada.app');
    if (!fs.existsSync(staged)) return null;
    try { const r = await this.verifyApp(staged, version, installedDr); return { staged, dr: r.dr, cdhash: r.cdhash }; } catch { return null; }
  }
  // ----- versão anterior (T2.2) -----
  // A Bancada guarda o app instalado ANTES de trocar: grava (versão, CDHash, DR) em anterior-pendente.json na hora de preparar a
  // atualização; depois da troca (abriu numa versão maior e anterior/Bancada.app é aquele app, com o mesmo CDHash) o registro vira
  // anterior/anterior.json. "Voltar" só aceita o app que bate com esse registro, e o script de troca confere tudo de novo.
  get prevApp() { return path.join(this.dir, 'anterior', 'Bancada.app'); }
  get prevRecordFile() { return path.join(this.dir, 'anterior', 'anterior.json'); }
  get prevPendingFile() { return path.join(this.stageDir, 'anterior-pendente.json'); }   // dentro de nova/: some junto com a preparação
  async recordPrevious(installedDr) {
    try {
      const cdhash = await cdHash(this.exec, this.app);
      if (!cdhash) return;
      fs.mkdirSync(this.stageDir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(this.prevPendingFile, JSON.stringify({ version: this.current, cdhash, dr: installedDr }), { mode: 0o600 });
    } catch (e) { this.warn(`não guardei o registro da versão anterior: ${e.message}`); }
  }
  readRecord(file) {
    try {
      const r = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!r || !parseVersion(r.version) || !/^[0-9a-f]{40,64}$/.test(r.cdhash || '') || typeof r.dr !== 'string' || !r.dr) return null;
      return { version: r.version, cdhash: r.cdhash, dr: r.dr };
    } catch { return null; }
  }
  // depois de uma troca: o app que ficou em anterior/ é o que foi registrado? então o registro vira definitivo
  async adoptPrevious() {
    if (!fs.existsSync(this.prevApp)) return false;
    const pend = this.readRecord(this.prevPendingFile);
    if (!pend) return false;
    try {
      const ver = await this.plist(this.prevApp, 'CFBundleShortVersionString');
      if (ver !== pend.version || cmpVersion(this.current, ver) <= 0 || (await cdHash(this.exec, this.prevApp)) !== pend.cdhash) { fs.rmSync(this.prevPendingFile, { force: true }); return false; }
      fs.writeFileSync(this.prevRecordFile, JSON.stringify(pend), { mode: 0o600 });
      fs.rmSync(this.prevPendingFile, { force: true });
      this.info(`versão anterior (${ver}) guardada e registrada`);
      return true;
    } catch (e) { this.warn(`registro da versão anterior descartado: ${e.message}`); return false; }
  }
  rollbackInfo() {
    const rec = this.readRecord(this.prevRecordFile);
    if (!rec || !fs.existsSync(this.prevApp)) return { available: false, reason: 'Ainda não há uma versão anterior guardada (ela fica guardada por 7 dias depois de uma atualização).' };
    try { if (cmpVersion(this.current, rec.version) <= 0) return { available: false, reason: 'A versão guardada não é mais velha que esta.' }; } catch { return { available: false, reason: 'Registro da versão anterior inválido.' }; }
    return { available: true, version: rec.version };
  }
  // confere TUDO antes de aceitar (o script confere de novo ao trocar): é o app registrado, é a nossa identidade, é mais velho
  async rollbackPlan() {
    const info = this.rollbackInfo();
    if (!info.available) throw bad(info.reason, 'ROLLBACK');
    const rec = this.readRecord(this.prevRecordFile);
    let installedDr; try { installedDr = await this.installedDr(); } catch (e) { throw bad(e.message, 'ROLLBACK'); }
    if (rec.dr !== installedDr) throw bad('a versão guardada tem outra identidade de assinatura que a instalada: não vou trocar', 'ROLLBACK');
    const r = await this.verifyApp(this.prevApp, rec.version, installedDr).catch((e) => { throw bad(`a cópia guardada não passou na conferência: ${e.message}`, 'ROLLBACK'); });
    if (r.cdhash !== rec.cdhash) throw bad('a cópia guardada não é a que a Bancada registrou (CDHash diferente)', 'ROLLBACK');
    return { version: rec.version, dr: installedDr, cdhash: rec.cdhash };
  }
  // troca ao sair, no sentido contrário: o app de agora vai para revertida/ e o guardado volta ao lugar. Caminho SEPARADO do automático
  scheduleRollback(pid, plan) {
    const script = path.join(this.dir, 'volta.sh');
    fs.writeFileSync(script, swapScript({ pid, staged: this.prevApp, app: this.app, backup: path.join(this.dir, 'revertida', 'Bancada.app'),
      dr: plan.dr, logFile: path.join(this.dir, 'troca.log'), reopen: true, version: plan.version, cdhash: plan.cdhash }), { mode: 0o700 });
    this.info(`volta para ${plan.version} agendada para depois de fechar`);
    this.spawnSwap(script);
    return true;
  }
  // depois de uma troca que deu certo (abrimos numa versão MAIOR que a guardada em anterior/): marca o dia e, 7 dias
  // depois, apaga a cópia antiga do app (centenas de MB, e uma versão velha executável no disco), o troca.sh, e corta
  // o troca.log nas últimas 20 linhas
  async housekeep(nowMs = Date.now()) {
    try { fs.rmSync(path.join(this.dir, 'revertida'), { recursive: true, force: true }); fs.rmSync(path.join(this.dir, 'volta.sh'), { force: true }); } catch {}   // sobra de uma volta já concluída
    await this.adoptPrevious();
    const prev = path.join(this.dir, 'anterior', 'Bancada.app');
    const mark = path.join(this.dir, 'anterior', '.trocada-em');
    try {
      const log = path.join(this.dir, 'troca.log');
      const lines = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean);
      if (lines.length > 20) fs.writeFileSync(log, lines.slice(-20).join('\n') + '\n', { mode: 0o600 });
    } catch {}
    if (!fs.existsSync(prev)) return false;
    let older = false;
    try { older = cmpVersion(this.current, await this.plist(prev, 'CFBundleShortVersionString')) > 0; } catch {}
    if (!older) return false;                                  // não sabemos se a troca deu certo: não mexe
    let since = 0; try { since = Number(fs.readFileSync(mark, 'utf8')) || 0; } catch {}
    if (!since) { try { fs.writeFileSync(mark, String(nowMs), { mode: 0o600 }); } catch {} return false; }
    if (nowMs - since < 7 * DAY_MS) return false;
    try { fs.rmSync(path.join(this.dir, 'anterior'), { recursive: true, force: true }); fs.rmSync(path.join(this.dir, 'troca.sh'), { force: true }); } catch {}
    this.info('cópia da versão anterior apagada (7 dias depois da troca)');
    return true;
  }
  clean() { try { fs.rmSync(this.stageDir, { recursive: true, force: true }); } catch {} try { for (const f of fs.readdirSync(this.dir)) if (/\.zip(\.part)?$/.test(f)) fs.rmSync(path.join(this.dir, f), { force: true }); } catch {} }
  warn(m) { if (this.log) this.log.warn('atualização', m); }
  info(m) { if (this.log) this.log.info('atualização', m); }
  async plist(app, key) {
    const r = await this.exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')]);
    if (r.code !== 0) throw bad(`Info.plist sem ${key}`, 'APP');
    return r.stdout.trim();
  }
  async installedDr() {
    const problem = placeProblem(this.app);
    if (problem) throw bad(problem, 'MANUAL');
    const dr = await designatedReq(this.exec, this.app);
    if (!stableDr(dr)) throw bad('esta cópia da Bancada não tem a assinatura que permite atualizar sozinha', 'MANUAL');
    return dr;
  }
  async verifyApp(staged, version, installedDr) {
    if ((await this.exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged])).code !== 0) throw bad('a assinatura do app baixado não confere', 'SIGN');
    const dr = await designatedReq(this.exec, staged);
    if (!dr || dr !== installedDr) throw bad('o app baixado não tem a mesma identidade do instalado (DR diferente)', 'SIGN');
    if (await this.plist(staged, 'CFBundleIdentifier') !== BUNDLE_ID) throw bad('o app baixado não é a Bancada', 'APP');
    const ver = await this.plist(staged, 'CFBundleShortVersionString');
    if (ver !== version) throw bad(`o app baixado diz ${ver}, o latest-mac.yml dizia ${version}`, 'APP');
    const cdhash = await cdHash(this.exec, staged);
    if (!cdhash) throw bad('não deu para ler o CDHash do app baixado', 'SIGN');
    return { dr, cdhash };
  }
  // procura; havendo versão maior: baixa, confere, extrai e deixa pronta para trocar ao sair
  // gate(info) → false: a versão existe mas ESTA máquina não a recebe agora (etapas/staging, versão pulada); nada é baixado
  async check({ onProgress, gate = null } = {}) {
    if (this.ready) return { state: 'ready', version: this.ready.version };
    const info = await fetchSignedManifest('latest-mac.yml', this.transport, this.publicKey, { now: this.now });   // falha fechada sem .sig válido
    const c = cmpVersion(info.version, this.current);
    if (c === 0) return { state: 'none', version: info.version };
    if (c < 0) { this.warn(`recusada versão menor na Release (${info.version} < ${this.current})`); return { state: 'none', version: this.current, refused: 'downgrade' }; }
    if (gate && !gate(info)) return { state: 'none', version: this.current, held: info.version };
    const asset = macAsset(info);
    let installedDr;   // antes de baixar 230 MB: esta cópia consegue se atualizar?
    try { installedDr = await this.installedDr(); }
    catch (e) { if (e.code === 'MANUAL') e.signed = { version: info.version, name: asset.name, sha512: asset.sha512 }; throw e; }   // M-1: o SHA-512 assinado vai para a tela
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const reused = await this.reuseStaged(info.version, installedDr);
    if (reused) { await this.recordPrevious(installedDr); this.ready = { version: info.version, ...reused }; this.info(`${info.version} (já preparada) conferida de novo; troca ao sair`); return { state: 'ready', version: info.version }; }
    this.clean();
    const part = path.join(this.dir, `${asset.name}.part`);
    this.info(`baixando ${info.version} (${Math.round(asset.size / 1048576)} MB)`);
    const res = await open(asset.url, this.transport);
    await download(res.body, part, { size: asset.size, sha512: asset.sha512, onProgress });
    const zip = path.join(this.dir, asset.name); fs.renameSync(part, zip);
    fs.mkdirSync(this.stageDir, { recursive: true, mode: 0o700 });
    try {
      const x = await this.exec('/usr/bin/ditto', ['-x', '-k', zip, this.stageDir]);
      if (x.code !== 0) throw bad('não consegui abrir o zip', 'ZIP');
      const ents = fs.readdirSync(this.stageDir).filter(f => f !== '.DS_Store');
      if (ents.length !== 1 || ents[0] !== 'Bancada.app') throw bad('o zip não traz só a Bancada.app', 'ZIP');
      const staged = path.join(this.stageDir, 'Bancada.app');
      const { dr, cdhash } = await this.verifyApp(staged, info.version, installedDr);
      fs.rmSync(zip, { force: true });
      await this.recordPrevious(installedDr);
      this.ready = { version: info.version, staged, dr, cdhash };
      this.info(`${info.version} conferida (SHA-512 + assinatura + identidade); troca ao sair`);
      return { state: 'ready', version: info.version };
    } catch (e) { this.clean(); throw e; }
  }
  // chamado ao sair: dispara a troca destacada (sobrevive ao fim da Bancada)
  scheduleSwap(pid, { reopen = true } = {}) {
    if (!this.ready) return false;
    const script = path.join(this.dir, 'troca.sh');
    fs.writeFileSync(script, swapScript({ pid, staged: this.ready.staged, app: this.app, backup: path.join(this.dir, 'anterior', 'Bancada.app'),
      dr: this.ready.dr, logFile: path.join(this.dir, 'troca.log'), reopen, version: this.ready.version, cdhash: this.ready.cdhash }), { mode: 0o700 });
    this.info(`troca para ${this.ready.version} agendada para depois de fechar`);
    this.spawnSwap(script);
    return true;
  }
}

// ---------- erros em linguagem de gente (v0.9) ----------
// kind: 'seguranca' (assinatura/hash/endereço não conferem) · 'manual' (esta cópia não se atualiza sozinha) ·
//       'offline' (sem internet) · 'github' (GitHub fora ou sem a Release) · 'outro'
function classifyError(e) {
  const code = e && e.code ? String(e.code) : '';
  const m = `${code} ${String((e && e.message) || e || '')}`;
  if (code === 'MANUAL') return 'manual';
  if (['SIG', 'HASH', 'SIGN', 'SIZE', 'HOST'].includes(code) || /checksum|sha-?512|assinatura|não confere|nao confere|fora da lista/i.test(m)) return 'seguranca';
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|tempo esgotado|ERR_INTERNET|ERR_NAME|ERR_NETWORK|ERR_CONNECTION|ERR_TIMED_OUT|socket hang up|sem internet/i.test(m)) return 'offline';
  if (code === 'HTTP' || code === 'NOTFOUND' || /HTTP \d{3}|redirecionamento/i.test(m)) return 'github';
  return 'outro';
}

// ---------- Windows (electron-updater) ----------
// configura o autoUpdater do electron-updater; separado para os testes conferirem cada chave.
// guard: { expected() → { version, sha512 } | null (do manifesto assinado), onDownloaded(info) } — fornecido pela fachada
function configureWin(au, { log, onState, current, guard = null }) {
  au.logger = { info: (m) => log && log.info('atualização', m), warn: (m) => log && log.warn('atualização', m), error: (m) => log && log.warn('atualização', m), debug() {} };   // o que é falha de verdade chega pelo evento 'error'
  au.autoDownload = false;             // só baixa depois de conferir o anúncio contra o manifesto assinado
  au.autoInstallOnAppQuit = false;     // nunca sozinho: só depois de conferir o arquivo baixado (quitAndInstall ao sair)
  au.allowDowngrade = false;
  au.allowPrerelease = false;
  au.fullChangelog = false;
  au.disableWebInstaller = true;
  // sem certificado de código do Windows: a autoria vem da assinatura Ed25519 do latest.yml + SHA-512 do arquivo
  au.verifyUpdateCodeSignature = async () => null;
  // staging: quem decide é a nossa fachada (a partir do manifesto ASSINADO, com o botão "Buscar" furando a fila). O sorteio do
  // electron-updater (outro id, fora do nosso controle) não pode vetar uma atualização que a fachada já aceitou.
  au.isUserWithinRollout = async () => true;
  au.setFeedURL({ provider: 'github', owner: OWNER, repo: REPO, releaseType: 'release' });
  // rede: só os hosts do GitHub, só HTTPS (inclusive nos redirecionamentos do download)
  try {
    au.netSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      const ok = hostAllowed(d.url);
      if (!ok && log) log.warn('atualização', `recusado endereço fora da lista: ${safeHost(d.url)}`);
      cb({ cancel: !ok });
    });
  } catch (e) { if (log) log.warn('atualização', `sem filtro de endereços: ${e.message}`); }
  au.on('checking-for-update', () => onState({ state: 'checking' }));
  au.on('update-not-available', (i) => onState({ state: 'none', version: i && i.version }));
  au.on('update-available', (i) => {
    // reforço: nunca aceitar versão menor ou igual (o electron-updater já não aceita com allowDowngrade=false)
    let newer = false; try { newer = cmpVersion(i.version, current) > 0; } catch {}
    if (!newer) { onState({ state: 'none', version: current, refused: 'downgrade' }); return; }
    onState({ state: 'downloading', version: i.version, pct: 0 });
  });
  au.on('download-progress', (p) => onState({ state: 'downloading', pct: Math.floor((p && p.percent) || 0) }));
  // "pronta" só depois de a fachada conferir o arquivo baixado contra o manifesto assinado
  au.on('update-downloaded', (i) => { if (guard) guard.onDownloaded(i); else onState({ state: 'error', error: 'atualização sem conferência: recusada' }); });
  au.on('error', (e) => { const m = String((e && e.message) || e).split('\n')[0].slice(0, 300); if (log) log.error('atualização', m); const msg = /checksum|sha512/i.test(m) ? 'o arquivo baixado não passou na conferência (SHA-512) e foi descartado' : /ERR_BLOCKED_BY_CLIENT/.test(m) ? 'endereço fora da lista permitida' : /ERR_INTERNET|ENOTFOUND|ERR_NAME|ERR_NETWORK/i.test(m) ? 'sem internet?' : m.slice(0, 160); onState({ state: 'error', error: msg, kind: classifyError({ message: msg }) }); });
  return au;
}

// ---------- fachada usada pelo index.js ----------
class Updater {
  // platform: 'darwin'|'win32' · kv: { get(k, def), set(k, v) } · currentVersion · packaged · dir · app (Mac)
  // makeWin: () => autoUpdater (Windows) · mac: MacUpdater pronto (testes) · onChange(estado)
  constructor({ platform, kv, currentVersion, packaged, dir, app = null, log = null, onChange = () => {}, makeWin = null, mac = null, now = () => Date.now(), transport = httpsTransport, exec, publicKey = UPDATE_PUBLIC_KEY, hashFile = fileSha512, hashFileSync = fileSha512Sync,
    installWaitMs = { win: 60 * 1000, mac: 130 * 1000 }, winCacheDir = null, spawnInstaller = null }) {
    this.platform = platform; this.kv = kv; this.current = currentVersion; this.packaged = packaged; this.log = log; this.onChange = onChange; this.now = now;
    this.transport = transport; this.publicKey = publicKey; this.hashFile = hashFile; this.hashFileSync = hashFileSync;
    this.dir = dir; this.installWaitMs = installWaitMs; this.installTimer = null;
    this.winCacheDir = winCacheDir || (() => { const h = this.win && this.win.downloadedUpdateHelper; return (h && h.cacheDir) || null; });
    this.spawnInstaller = spawnInstaller || ((file) => { const c = spawn(file, [], { detached: true, stdio: 'ignore' }); c.on('error', () => {}); c.unref(); });
    this.st = { state: 'idle', current: currentVersion };
    this.timer = null; this.busy = null; this.win = null;
    this.winExpect = null;   // { version, sha512 } do latest.yml ASSINADO desta checagem
    this.winReady = null;    // { version, file, sha512 } — arquivo baixado e conferido
    this.installing = false; // 'Atualizar agora' já disparou a instalação (o ao-sair não repete)
    this.forceNext = false;  // 1ª checagem da abertura ignora o intervalo de 1 dia (há versão pendente)
    if (!packaged) this.st = { state: 'dev', current: currentVersion };
    else if (platform === 'win32' && makeWin) this.win = configureWin(makeWin(), { log, current: currentVersion, onState: (s) => this.set(s),
      guard: { onDownloaded: (i) => this.winDownloaded(i) } });
    else if (platform === 'darwin') this.mac = mac || new MacUpdater({ dir, app, currentVersion, transport, exec, log, publicKey, now });
  }
  get auto() { return this.kv.get('update_auto', true) !== false; }
  set(patch) { this.st = { ...this.st, ...patch, current: this.current };
    for (const k of ['warning', 'held', 'signed']) if (!(k in patch)) delete this.st[k];
    if (patch.state === 'error') this.installing = false;   // L-1: uma instalação que falhou não deixa o "instalando" preso
    // pentest 2026-12-01: estas limpezas estavam na mesma linha do comentário acima e não rodavam (erro antigo ficava na tela)
    if (patch.state && patch.state !== 'downloading') delete this.st.pct;
    if (patch.state && patch.state !== 'error' && patch.state !== 'manual') { delete this.st.error; delete this.st.kind; }
    if (patch.state === 'error' && !('kind' in patch)) delete this.st.kind;   // erro sem tipo não herda o tipo de um erro anterior
    // guarda a versão pronta: se a Bancada fechar antes de instalar, na próxima abertura ela volta a aparecer
    if (patch.state === 'ready' && patch.version) { try { this.kv.set('update_pending', patch.version); } catch {} }
    this.onChange(this.status()); }
  status() { return { ...this.st, auto: this.auto, lastCheck: this.kv.get('update_last_check', 0) || 0, platform: this.platform }; }
  async start() {
    if (this.st.state === 'dev') return this;
    if (this.mac) {
      if (this.mac.adoptPrevious) await this.mac.adoptPrevious().catch(() => false);   // antes do restore (que apaga a sobra de uma troca já feita): o registro da versão anterior mora lá
      const r = await this.mac.restore().catch(() => null); if (r) this.set({ state: 'ready', version: r.version });
      if (this.mac.housekeep) await this.mac.housekeep().catch(() => false);
    }
    // havia uma versão baixada na última abertura e ela ainda não foi instalada: confere de novo logo (no Windows o arquivo
    // está no cache e volta em segundos), para o aviso "pronta" reaparecer sem esperar o dia seguinte
    const pend = this.kv.get('update_pending', null);
    let newer = false; try { newer = !!pend && cmpVersion(pend, this.current) > 0; } catch {}
    if (pend && !newer) { try { this.kv.set('update_pending', null); } catch {} }
    if (newer && this.auto && this.win) { this.forceNext = true; this.schedule(15 * 1000); } else this.schedule(FIRST_MS);
    return this;
  }
  schedule(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.tick(), ms); if (this.timer.unref) this.timer.unref(); }
  async tick() {
    try { const force = this.forceNext; this.forceNext = false; if (this.auto && (force || this.now() - (this.kv.get('update_last_check', 0) || 0) >= DAY_MS)) await this.check(); }
    finally { if (this.st.state !== 'stopped') this.schedule(TICK_MS); }
  }
  stop() { clearTimeout(this.timer); this.timer = null; clearTimeout(this.installTimer); this.installTimer = null; this.st.state = 'stopped'; }
  // id aleatório desta máquina (kv); só serve para sortear a fila do staging — nada pessoal
  stagingId() {
    let id = this.kv.get('update_staging_id', null);
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) { id = crypto.randomBytes(16).toString('hex'); try { this.kv.set('update_staging_id', id); } catch {} }
    return id;
  }
  // esta máquina recebe `info` agora? A busca manual (botão) ignora a fila e a versão pulada depois de "Voltar"
  gate(info, manual) {
    if (manual) return true;
    if (this.kv.get('update_skip', null) === info.version) { if (this.log) this.log.info('atualização', `versão ${info.version} pulada (você voltou dela); só pelo botão Buscar atualizações`); return false; }
    if (!stagingAllows(this.stagingId(), info.stagingPercentage)) { if (this.log) this.log.info('atualização', `versão ${info.version} em etapas (${info.stagingPercentage}%): ainda não chegou a esta máquina; o botão Buscar atualizações pega já`); return false; }
    return true;
  }
  setAuto(on) { this.kv.set('update_auto', !!on); this.onChange(this.status()); return this.status(); }
  // manual (botão) ou do temporizador; uma checagem por vez
  check({ manual = false } = {}) {
    if (this.st.state === 'dev') return Promise.resolve(this.status());
    if (this.busy) return this.busy;
    this.busy = this.doCheck(manual).finally(() => { this.busy = null; });
    return this.busy;
  }
  async doCheck(manual) {
    this.kv.set('update_last_check', this.now());
    if (this.st.state === 'ready') return this.status();
    if (this.log) this.log.info('atualização', `procurando (${manual ? 'botão' : 'automática'}; instalada ${this.current})`);
    try {
      if (this.win) {
        this.set({ state: 'checking' });
        // 1) manifesto assinado, buscado por conta própria (falha fechada)
        const info = await fetchSignedManifest('latest.yml', this.transport, this.publicKey, { now: this.now });
        const c = cmpVersion(info.version, this.current);
        if (c <= 0) {
          if (c < 0) this.log && this.log.warn('atualização', `recusada versão menor na Release (${info.version} < ${this.current})`);
          this.set({ state: 'none', version: c < 0 ? this.current : info.version, ...(c < 0 ? { refused: 'downgrade' } : {}) });
          return this.status();
        }
        if (!this.gate(info, manual)) { this.set({ state: 'none', version: this.current, held: info.version }); return this.status(); }
        const asset = winAsset(info);
        // 2) o que o electron-updater anuncia tem de ser exatamente o do manifesto assinado
        const r = await this.win.checkForUpdates();
        const ui = r && r.updateInfo;
        const announced = ui && (ui.files || []).find(f => f.url === asset.name);
        if (!ui || ui.version !== info.version || !announced || announced.sha512 !== asset.sha512)
          throw bad('o anúncio da Release não bate com o manifesto assinado: atualização recusada', 'SIG');
        this.winExpect = { version: info.version, sha512: asset.sha512 };
        // 3) baixa; o resultado chega por 'update-downloaded' (conferido em winDownloaded) ou 'error'
        const p = this.win.downloadUpdate();
        if (p && p.catch) p.catch(() => {});
        return this.status();
      }
      if (!this.mac) return this.status();
      this.set({ state: 'checking' });
      const r = await this.mac.check({ onProgress: (pct) => this.set({ state: 'downloading', pct }), gate: (info) => this.gate(info, manual) });
      this.set(r);
    } catch (e) {
      const code = e && e.code;
      if (code === 'MANUAL') this.set({ state: 'manual', error: e.message, kind: 'manual', ...(e.signed ? { signed: e.signed } : {}) });
      else this.set({ state: 'error', error: e.message, kind: classifyError(e) });
      if (this.log) this.log[code === 'HASH' || code === 'SIGN' || code === 'SIG' || code === 'HOST' ? 'error' : 'warn']('atualização', e.message);
    }
    return this.status();
  }
  // Windows: o electron-updater terminou o download → confere o arquivo contra o manifesto assinado
  async winDownloaded(i) {
    const exp = this.winExpect; const file = i && i.downloadedFile;
    const refuse = (why) => {
      this.winReady = null;
      if (file) { try { fs.rmSync(file, { force: true }); } catch {} }
      if (this.log) this.log.error('atualização', `${why}: arquivo apagado, nada será instalado`);
      this.set({ state: 'error', error: 'o arquivo baixado não confere com o manifesto assinado e foi descartado', kind: 'seguranca' });
      return false;
    };
    if (!exp) return refuse('download sem manifesto assinado');
    if (!file || !i || i.version !== exp.version) return refuse('download de outra versão');
    let got; try { got = await this.hashFile(file); } catch (e) { return refuse(`não consegui ler o arquivo baixado (${e.message})`); }
    if (got !== exp.sha512) return refuse('SHA-512 do arquivo baixado diferente do manifesto assinado');
    this.winReady = { version: exp.version, file, sha512: exp.sha512 };
    // T2.2: antes de oferecer "Atualizar agora", guarda o instalador desta versão (conferido contra o manifesto assinado dela)
    try { await this.keepPreviousWin(); } catch (e) { if (this.log) this.log.warn('atualização', `não guardei o instalador da versão anterior: ${e.message}`); }
    if (this.log) this.log.info('atualização', `${exp.version} conferida (manifesto assinado + SHA-512 do arquivo); instala ao sair`);
    this.set({ state: 'ready', version: exp.version });
    return true;
  }
  // ao sair (before-quit): Windows instala SÓ o arquivo conferido (confere de novo, síncrono); Mac dispara a troca
  onBeforeQuit() {
    const w = this.winReady;
    if (!this.win || !w || this.installing) return false;
    this.winReady = null;
    let ok = false; try { ok = this.hashFileSync(w.file) === w.sha512; } catch {}
    if (!ok) { try { fs.rmSync(w.file, { force: true }); } catch {} if (this.log) this.log.error('atualização', 'o arquivo conferido mudou antes de instalar: apagado, nada instalado'); return false; }
    try { this.win.quitAndInstall(true, false); return true; } catch (e) { if (this.log) this.log.error('atualização', e.message); return false; }
  }
  // "Atualizar agora" (v0.9): instala na hora e reabre. terminals/working: quantos terminais há abertos e quantos com IA
  // trabalhando; havendo algum e sem `confirmed`, não faz nada e devolve needsConfirm (a tela pergunta e chama de novo).
  // quit(): fecha a Bancada (o Windows fecha por conta própria dentro do quitAndInstall).
  installNow({ confirmed = false, terminals = 0, working = 0, quit = () => {} } = {}) {
    if (this.st.state !== 'ready' || this.installing) return { ok: false, reason: 'not-ready' };
    if (terminals > 0 && !confirmed) return { ok: false, needsConfirm: true, terminals, working };
    if (this.win) {
      const w = this.winReady;
      if (!w) return { ok: false, reason: 'not-ready' };
      let ok = false; try { ok = this.hashFileSync(w.file) === w.sha512; } catch {}
      if (!ok) {
        this.winReady = null; try { fs.rmSync(w.file, { force: true }); } catch {}
        if (this.log) this.log.error('atualização', 'o arquivo conferido mudou antes de instalar: apagado, nada instalado');
        this.set({ state: 'error', error: 'o arquivo baixado não confere com o manifesto assinado e foi descartado', kind: 'seguranca' });
        return { ok: false, reason: 'hash' };
      }
      this.installing = true; this.winReady = null;
      try { this.win.quitAndInstall(true, true); }   // silencioso e reabrindo
      catch (e) { return this.installFailed(e.message, w); }
      // L-1: o electron-updater devolve sem erro mesmo quando NÃO disparou o instalador (quitAndInstallCalled volta a false)
      if (this.win.quitAndInstallCalled === false) return this.installFailed('o instalador não foi iniciado', w);
      this.watchInstall(this.installWaitMs.win, 'win');
      return { ok: true };
    }
    if (!this.mac) return { ok: false, reason: 'not-ready' };
    let sched = false;
    try { sched = this.mac.scheduleSwap(process.pid, { reopen: true }); }
    catch (e) { if (this.log) this.log.error('atualização', e.message); this.set({ state: 'error', error: e.message, kind: 'outro' }); return { ok: false, reason: 'erro' }; }
    if (!sched) return { ok: false, reason: 'not-ready' };
    this.installing = true;   // o will-quit não agenda de novo
    this.watchInstall(this.installWaitMs.mac, 'mac');   // L-2: o script de troca desiste depois de ~2 min; a tela não pode ficar presa
    quit();
    return { ok: true };
  }
  installFailed(msg, w) {
    this.installing = false;
    if (this.win && w) { try { this.win.quitAndInstallCalled = false; } catch {} this.winReady = w; }   // nada foi iniciado: permite tentar de novo
    if (this.log) this.log.error('atualização', `instalação não iniciada: ${msg}`);
    this.set({ state: 'error', error: `Não consegui iniciar a instalação (${String(msg).slice(0, 120)}). Clique em Buscar atualizações e tente de novo.`, kind: 'outro' });
    return { ok: false, reason: 'erro' };
  }
  // se depois de `ms` a Bancada ainda está aqui, a troca/instalação não aconteceu: solta o "instalando" e mostra o que fazer
  watchInstall(ms, kind) {
    clearTimeout(this.installTimer);
    this.installTimer = setTimeout(() => {
      this.installTimer = null;
      if (!this.installing || this.st.state === 'stopped') return;
      this.installing = false;
      if (this.log) this.log.warn('atualização', 'a Bancada não fechou a tempo: instalação/troca abandonada');
      if (kind === 'mac' || kind === 'rollback') this.set({ state: this.st.state === 'ready' ? 'ready' : this.st.state, version: this.st.version, warning: 'A Bancada não fechou a tempo e a troca foi cancelada. Feche-a por completo (⌘Q) e clique de novo.' });
      else this.set({ state: 'error', error: 'A Bancada não fechou para instalar. Feche-a por completo (Sair, na bandeja) e clique em Buscar atualizações.', kind: 'outro' });
    }, ms);
    if (this.installTimer.unref) this.installTimer.unref();
  }
  // ----- T2.2: voltar para a versão anterior (caminho manual e local; o bloqueio de downgrade do automático NÃO muda) -----
  get anteriorDir() { return path.join(this.dir || '', 'anterior'); }
  // Windows: guarda o instalador desta versão (o electron-updater mantém uma cópia dele no cache), mas só se o SHA-512 bater com o
  // manifesto ASSINADO da própria versão (tag vX.Y.Z da Release)
  async keepPreviousWin() {
    const cache = this.winCacheDir(); if (!cache || !this.dir) return false;
    const src = path.join(cache, 'installer.exe');
    if (!fs.existsSync(src)) return false;
    const info = await fetchSignedManifest('latest.yml', this.transport, this.publicKey, { now: () => 0, pinned: this.current });   // validade não conta para um manifesto antigo
    const asset = winAsset(info);
    const dir = this.anteriorDir; fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });   // só 1 guardado
    const part = path.join(dir, `${asset.name}.part`);
    fs.copyFileSync(src, part); fs.chmodSync(part, 0o600);
    const got = await this.hashFile(part);
    if (got !== asset.sha512) { fs.rmSync(part, { force: true }); if (this.log) this.log.warn('atualização', 'o instalador em cache não é o da versão instalada (SHA-512 diferente do manifesto assinado): não guardado'); return false; }
    const file = path.join(dir, asset.name); fs.renameSync(part, file);
    fs.writeFileSync(path.join(dir, 'anterior.json'), JSON.stringify({ platform: 'win32', version: this.current, name: asset.name, sha512: asset.sha512 }), { mode: 0o600 });
    if (this.log) this.log.info('atualização', `instalador da versão ${this.current} guardado e conferido (para "Voltar para a versão anterior")`);
    return true;
  }
  winRecord() {
    try {
      const r = JSON.parse(fs.readFileSync(path.join(this.anteriorDir, 'anterior.json'), 'utf8'));
      if (!r || r.platform !== 'win32' || !parseVersion(r.version) || r.name !== `Bancada-Setup-${r.version}-windows-x64.exe` || !/^[A-Za-z0-9+/]{86}==$/.test(r.sha512 || '')) return null;
      return r;
    } catch { return null; }
  }
  rollbackInfo() {
    if (this.st.state === 'dev' || !this.packaged) return { available: false, reason: 'Modo de desenvolvimento: sem versão anterior.' };
    if (this.mac) return this.mac.rollbackInfo ? this.mac.rollbackInfo() : { available: false, reason: 'Sem versão anterior.' };
    if (this.win) {
      const r = this.winRecord();
      if (!r || !fs.existsSync(path.join(this.anteriorDir, r.name))) return { available: false, reason: 'Ainda não há uma versão anterior guardada (ela é guardada quando uma atualização é baixada).' };
      try { if (cmpVersion(this.current, r.version) <= 0) return { available: false, reason: 'A versão guardada não é mais velha que esta.' }; } catch { return { available: false, reason: 'Registro da versão anterior inválido.' }; }
      return { available: true, version: r.version };
    }
    return { available: false, reason: 'Sem versão anterior.' };
  }
  // pede confirmação (a tela chama de novo com confirmed=true), confere o que foi guardado e troca. Não mexe em allowDowngrade.
  async rollback({ confirmed = false, terminals = 0, working = 0, quit = () => {} } = {}) {
    const info = this.rollbackInfo();
    if (!info.available) return { ok: false, reason: 'no-previous', message: info.reason };
    if (this.installing) return { ok: false, reason: 'busy' };
    if (!confirmed) return { ok: false, needsConfirm: true, version: info.version, terminals, working };
    const left = this.current;
    try {
      if (this.mac) {
        const plan = await this.mac.rollbackPlan();
        this.kv.set('update_skip', left);   // o automático não volta a oferecer a versão de que a pessoa acabou de sair
        this.mac.scheduleRollback(process.pid, plan);
        this.installing = true; this.watchInstall(this.installWaitMs.mac, 'rollback'); quit();
        return { ok: true, version: plan.version };
      }
      const r = this.winRecord(); const file = path.join(this.anteriorDir, r.name);
      let got; try { got = await this.hashFile(file); } catch (e) { throw bad(`não consegui ler o instalador guardado (${e.message})`, 'ROLLBACK'); }
      if (got !== r.sha512) { fs.rmSync(file, { force: true }); throw bad('o instalador guardado mudou (SHA-512 diferente do registrado): apagado, nada foi instalado', 'ROLLBACK'); }
      this.kv.set('update_skip', left);
      this.spawnInstaller(file);
      this.installing = true; this.winReady = null; this.watchInstall(this.installWaitMs.win, 'win'); quit();
      return { ok: true, version: r.version };
    } catch (e) {
      if (this.log) this.log.error('atualização', `voltar versão recusado: ${e.message}`);
      return { ok: false, reason: 'verify', message: e.message };
    }
  }
  onQuit(pid) { if (this.mac && this.st.state === 'ready' && !this.installing) { try { return this.mac.scheduleSwap(pid); } catch (e) { if (this.log) this.log.error('atualização', e.message); } } return false; }
}

module.exports = { Updater, MacUpdater, configureWin, classifyError, parseVersion, cmpVersion, parseLatestYml, macAsset, winAsset, hostAllowed, open, download, swapScript,
  UPDATE_PUBLIC_KEY, manifestMessage, verifyManifest, fetchSignedManifest, fileSha512, fileSha512Sync,
  stagingBucket, stagingAllows, designatedReq, cdHash, stableDr, bundleOf, placeProblem, ALLOWED_HOSTS, BASE, DAY_MS, FIRST_MS, TICK_MS, OWNER, REPO };
