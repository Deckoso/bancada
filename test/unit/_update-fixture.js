'use strict';
// Apoio dos testes de atualização da 1.0 (não é um teste: o npm test só roda *.test.js).
// "GitHub" de mentira em memória: nenhuma porta, nenhuma rede. Chaves de teste geradas aqui.
const fs = require('fs'); const os = require('os'); const path = require('path'); const crypto = require('crypto');
const { Readable } = require('stream'); const { EventEmitter } = require('events'); const { execFileSync } = require('child_process');
const U = require('../../app/main/updater');

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'upd10-'));
const sha512 = (buf) => crypto.createHash('sha512').update(buf).digest('base64');
const newKey = () => crypto.generateKeyPairSync('ed25519');
const pubOf = (k) => k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const sign = (k, name, text) => crypto.sign(null, U.manifestMessage(name, Buffer.from(text)), k.privateKey).toString('base64');
const kvMem = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k, d) => (m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, v), m }; };
const logSink = () => { const lines = []; return { lines, info: (o, m) => lines.push(['info', m]), warn: (o, m) => lines.push(['warn', m]), error: (o, m) => lines.push(['error', m]) }; };

// GitHub falso: publish(versão, { 'nome': conteúdo }) cria a tag; "latest" aponta para a última publicada (como a Release de verdade)
function fakeGitHub() {
  const tags = new Map(); let latest = null; const seen = []; const offline = { on: false };
  return {
    seen, offline,
    publish(ver, files, { makeLatest = true } = {}) { tags.set(ver, new Map(Object.entries(files).map(([k, v]) => [k, Buffer.isBuffer(v) ? v : Buffer.from(v)]))); if (makeLatest) latest = ver; },
    unpublish(ver, name) { tags.get(ver).delete(name); },
    transport: async (url) => {
      seen.push(url);
      if (offline.on) throw Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' });
      const empty = Readable.from([]);
      let m = url.startsWith(`${U.BASE}/latest/download/`) && url.slice(`${U.BASE}/latest/download/`.length);
      if (m) { if (!latest) return { status: 404, headers: {}, body: empty }; return { status: 302, headers: { location: `${U.BASE}/download/v${latest}/${m}` }, body: empty }; }
      m = new RegExp(`^${U.BASE.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/download/v(\\d+\\.\\d+\\.\\d+)/([^/]+)$`).exec(url);
      if (!m) return { status: 404, headers: {}, body: empty };
      const f = tags.has(m[1]) && tags.get(m[1]).get(m[2]);
      return f ? { status: 200, headers: {}, body: Readable.from([f]) } : { status: 404, headers: {}, body: empty };
    },
  };
}

// ----- Mac -----
const plist = (ver) => `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.mcpp.bancada</string><key>CFBundleShortVersionString</key><string>${ver}</string></dict></plist>\n`;
function fakeApp(dir, ver) { const c = path.join(dir, 'Bancada.app', 'Contents'); fs.mkdirSync(c, { recursive: true }); fs.writeFileSync(path.join(c, 'Info.plist'), plist(ver)); return path.join(dir, 'Bancada.app'); }
function fakeMacZip(ver) { const w = tmpdir(); const app = fakeApp(path.join(w, 'src'), ver); const zip = path.join(w, `Bancada-${ver}-universal-mac.zip`); execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]); return fs.readFileSync(zip); }
const macYml = (ver, zip, extra = '') => `version: ${ver}\nfiles:\n  - url: Bancada-${ver}-universal-mac.zip\n    sha512: ${sha512(zip)}\n    size: ${zip.length}\npath: Bancada-${ver}-universal-mac.zip\nsha512: ${sha512(zip)}\nreleaseDate: '2026-12-01T12:00:00.000Z'\n${extra}`;
const DR_OK = 'identifier "com.mcpp.bancada" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"';
const DR_OUTRO = 'identifier "com.mcpp.bancada" and certificate leaf = H"fedcba9876543210fedcba9876543210fedcba98"';
const CDH = 'abcdef0123456789abcdef0123456789abcdef01';
// codesign falso (ditto e plutil são os de verdade)
function fakeExec({ installed = DR_OK, staged = DR_OK, cdhashOf = null } = {}) {
  const real = (cmd, args) => new Promise((resolve) => require('child_process').execFile(cmd, args, (err, stdout, stderr) => resolve({ code: err ? 1 : 0, stdout: String(stdout), stderr: String(stderr) })));
  return async (cmd, args) => {
    if (cmd === '/usr/bin/codesign') {
      if (args[0] === '--verify') return { code: 0, stdout: '', stderr: '' };
      const target = args[args.length - 1];
      if (args[0] === '-dvvv') return { code: 0, stdout: '', stderr: `CDHash=${cdhashOf ? cdhashOf(target) : CDH}\n` };
      const dr = /\/nova\/Bancada\.app$/.test(target) ? staged : installed;
      return { code: 0, stdout: `designated => ${dr}\n`, stderr: '' };
    }
    return real(cmd, args);
  };
}

// ----- Windows -----
const winYml = (ver, exe, extra = '') => `version: ${ver}\nfiles:\n  - url: Bancada-Setup-${ver}-windows-x64.exe\n    sha512: ${sha512(exe)}\n    size: ${exe.length}\npath: Bancada-Setup-${ver}-windows-x64.exe\nsha512: ${sha512(exe)}\nreleaseDate: '2026-12-01T12:00:00.000Z'\n${extra}`;
// electron-updater de mentira: anuncia o que lhe mandarem, "baixa" arquivo de verdade e imita o quitAndInstall (flag quitAndInstallCalled)
function fakeAu({ announce = null, fileBody = null, dir = tmpdir(), cacheDir = null, installerOk = true } = {}) {
  const au = new EventEmitter();
  au.filter = null; au.checks = 0; au.downloads = 0; au.installs = []; au.quitAndInstallCalled = false;
  au.downloadedUpdateHelper = { cacheDir };
  au.quitAndInstall = (a, b) => { au.installs.push([a, b]); au.quitAndInstallCalled = installerOk; };
  au.netSession = { webRequest: { onBeforeRequest: (f, fn) => { au.filter = fn; } } };
  au.setFeedURL = () => {};
  au.checkForUpdates = async () => { au.checks++; if (announce) au.emit('update-available', announce); return announce ? { updateInfo: announce, isUpdateAvailable: true } : null; };
  au.downloadUpdate = async () => {
    au.downloads++;
    const file = path.join(dir, `Bancada-Setup-${announce.version}-windows-x64.exe`); fs.writeFileSync(file, fileBody); au.file = file;
    setImmediate(() => au.emit('update-downloaded', { ...announce, downloadedFile: file }));
    return [file];
  };
  return au;
}
const announceFor = (ver, exe) => ({ version: ver, files: [{ url: `Bancada-Setup-${ver}-windows-x64.exe`, sha512: sha512(exe), size: exe.length }] });
const waitState = (up, want) => new Promise((resolve) => { const t0 = Date.now(); (function w() { if (want.includes(up.status().state) || Date.now() - t0 > 3000) resolve(up.status()); else setTimeout(w, 5); })(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { U, tmpdir, sha512, newKey, pubOf, sign, kvMem, logSink, fakeGitHub, plist, fakeApp, fakeMacZip, macYml, DR_OK, DR_OUTRO, CDH, fakeExec, winYml, fakeAu, announceFor, waitState, sleep };
