'use strict';
// 1.0.4, SÓ no Windows (CI: windows-latest). Prova real do botão "Instalar" das IAs: baixa e roda o instalador OFICIAL, como o
// app faz, e confere que a Bancada ACHA o programa depois. Causa do bug de 03/12 (pai do Victor e um amigo): o install.ps1 do
// Codex põe o codex.exe em %LOCALAPPDATA%\Programs\OpenAI\Codex\bin e a Bancada não olhava ali ("não apareceu onde costuma ficar").
// Claude entra como controle positivo. Só conexões de saída (download); nenhuma porta aberta; nada de login (o runner não tem conta).
const test = require('node:test');
const assert = require('node:assert');
const { AiTools } = require('../../app/main/ai-tools');
const WIN = process.platform === 'win32';

for (const [id, where] of [['codex', /Programs\\OpenAI\\Codex\\bin\\codex\.exe$/i], ['claude', /\.local\\bin\\claude\.exe$/i]]) {
  test(`${id}: instalador oficial no Windows e a Bancada acha o programa`, { skip: !WIN, timeout: 600000 }, async () => {
    const ai = new AiTools({ onLog: (l) => process.stdout.write(String(l && l.text != null ? l.text : l)) });
    const r = await ai.install(id);
    assert.ok(r.ok, r.error || 'instalação falhou');
    assert.match(r.path, where);
    const s = await ai.status(id);
    assert.equal(s.installed, true, 'status diz instalado');
    assert.ok(s.version, 'tem versão');
    // um terminal NOVO da Bancada acha o programa pelo nome (PATH com a pasta oficial na frente)
    assert.ok(ai.envPath().toLowerCase().split(';').some(d => r.path.toLowerCase().startsWith(d.toLowerCase() + '\\')), 'pasta do programa no PATH dos terminais');
  });
}
