// Banco local da Bancada (offline-first). Fonte: BLUEPRINT D5.
// Todo registro tem id (ULID-like), updated_at (ms, monotônico por aparelho) e deleted (soft delete p/ sync).
'use strict';
const Database = require('better-sqlite3');
const crypto = require('crypto');

const TYPES = ['note', 'idea', 'prompt', 'reminder', 'step', 'pending'];   // pending: pendência (v0.4, 'Adiar')
const KINDS = ['software', 'live', 'musica', 'outro'];
const FOCUS_DEFAULT_LIMIT = 3;
const CHAT_PROJECT = 'conversa';   // v0.9 conversa: projeto de sistema que guarda os terminais da Conversa Simples

let lastTs = 0;
function clock() {
  // relógio monotônico: nunca repete nem volta, mesmo com 2 escritas no mesmo ms
  const now = Date.now();
  lastTs = now > lastTs ? now : lastTs + 1;
  return lastTs;
}

function uid() {
  // ordenável por tempo (48 bits de ms) + 80 bits aleatórios, em base36
  return Date.now().toString(36).padStart(9, '0') + crypto.randomBytes(10).toString('hex');
}

const MIGRATIONS = [
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'software',
     paths TEXT NOT NULL DEFAULT '[]',          -- JSON: pastas do projeto (1ª = pasta dos terminais)
     aliases TEXT NOT NULL DEFAULT '[]',        -- JSON: palavras que o classificador de sessões aprendeu
     status TEXT NOT NULL DEFAULT 'shelf',      -- focus | shelf | inbox
     system INTEGER NOT NULL DEFAULT 0,
     position INTEGER NOT NULL DEFAULT 0,
     where_stopped TEXT,                        -- "onde parei" (texto)
     where_stopped_src TEXT,                    -- user | heuristic | ai
     where_stopped_at INTEGER,
     next_step TEXT,
     next_step_src TEXT,
     armed INTEGER NOT NULL DEFAULT 0,          -- fila do Stop hook (herdado do PromptPad)
     last_touched_at INTEGER,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     deleted INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE items (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     text TEXT NOT NULL,
     type TEXT NOT NULL DEFAULT 'note',
     state TEXT NOT NULL DEFAULT 'active',      -- active | sent | archived | done
     pinned INTEGER NOT NULL DEFAULT 0,
     tags TEXT NOT NULL DEFAULT '[]',
     history TEXT NOT NULL DEFAULT '[]',
     position REAL NOT NULL DEFAULT 0,
     remind_at INTEGER,
     sent_at INTEGER,
     today_date TEXT,                           -- AAAA-MM-DD se está no "Hoje"
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     deleted INTEGER NOT NULL DEFAULT 0
   );
   CREATE INDEX items_project ON items(project_id, deleted, state);
   CREATE TABLE terminals_layout (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     name TEXT NOT NULL,
     cwd TEXT,
     startup TEXT,                              -- comando opcional ao abrir (ex: claude --continue)
     position INTEGER NOT NULL DEFAULT 0,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE sessions_digest (
     source TEXT NOT NULL,                      -- claude | codex
     session_id TEXT NOT NULL,
     file TEXT NOT NULL,
     project_id TEXT,
     title TEXT,
     cwd TEXT,
     started_at INTEGER,
     last_at INTEGER,
     last_prompt TEXT,
     prompts INTEGER NOT NULL DEFAULT 0,
     files_touched TEXT NOT NULL DEFAULT '[]',
     summary TEXT,                              -- JSON {feito, parou_em, proximo_passo} da IA
     summary_at INTEGER,
     user_override_project INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (source, session_id)
   );
   CREATE INDEX sessions_project ON sessions_digest(project_id, last_at);
   CREATE TABLE scan_cursor (file TEXT PRIMARY KEY, offset INTEGER NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL);
   CREATE TABLE sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, row_id TEXT NOT NULL, at INTEGER NOT NULL);
   CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT);`,
  // v2: dados do leitor de sessões para reclassificar sem reler arquivos
  `ALTER TABLE sessions_digest ADD COLUMN hits TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE sessions_digest ADD COLUMN prompts_sample TEXT NOT NULL DEFAULT '[]';
   ALTER TABLE sessions_digest ADD COLUMN last_reply TEXT;`,
  // v3: motores (ex.: athena-os) — o terminal do projeto roda DENTRO do motor, focado no projeto
  `CREATE TABLE engines (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     path TEXT NOT NULL,
     is_default INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   );
   ALTER TABLE projects ADD COLUMN engine_id TEXT;              -- null = motor padrão; 'none' = pasta do projeto
   ALTER TABLE terminals_layout ADD COLUMN session_id TEXT;     -- conversa do Claude presa a este terminal
   CREATE TABLE session_pins (session_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, terminal_id TEXT, created_at INTEGER NOT NULL);`,
  // v4: Claude "sem permissões" por terminal (--dangerously-skip-permissions), escolha do usuário
  `ALTER TABLE terminals_layout ADD COLUMN skip_perms INTEGER NOT NULL DEFAULT 0;`,
  // v0.9 tarefa isolada: uma cópia de trabalho (git worktree) por tarefa; status: active | done | discarded | orphan
  `CREATE TABLE tasks (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     name TEXT NOT NULL,
     branch TEXT NOT NULL,
     path TEXT NOT NULL,
     base_branch TEXT NOT NULL,
     port INTEGER NOT NULL,
     created_at INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'active'
   );
   CREATE INDEX tasks_project ON tasks(project_id, status);`,
  // v0.9 permissão (B3): "já vi" (um "terminou" visto perde o destaque) e arquivar (esconde o terminal das listas, sem apagar a conversa)
  `CREATE TABLE seen (term_id TEXT PRIMARY KEY, last_seen_at INTEGER NOT NULL);
   ALTER TABLE terminals_layout ADD COLUMN archived_at INTEGER;`,
  // v0.9 conversa: Conversa Simples. id = id do terminal; session_id = sessão do Claude presa (só esta a Bancada apaga)
  `CREATE TABLE chats (
     id TEXT PRIMARY KEY,
     session_id TEXT,
     engine TEXT NOT NULL DEFAULT 'claude',        -- claude | codex | agy
     cwd TEXT,                                     -- pasta onde a IA abriu (decide onde mora o .jsonl)
     title TEXT,
     created_at INTEGER NOT NULL,
     last_at INTEGER NOT NULL,
     summary_id TEXT,                              -- arquivo do resumo (chat-memory)
     status TEXT NOT NULL DEFAULT 'active',
     levada_para TEXT                              -- nome do projeto para onde a conversa foi levada
   );`,
  // v1.0 retomar: decisões e lembretes com hora. `estado` das decisões: proposto | aprovado | descartado (D-1: o que a IA escreve
  // nasce proposto e só vale depois do cartão). Lembretes: proposto | ativo | disparado | feito | descartado.
  `CREATE TABLE decisions (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     text TEXT NOT NULL,
     why TEXT NOT NULL DEFAULT '',
     estado TEXT NOT NULL DEFAULT 'proposto',
     source TEXT NOT NULL DEFAULT 'ia',            -- ia | usuario
     created_at INTEGER NOT NULL,
     decided_at INTEGER
   );
   CREATE INDEX decisions_project ON decisions(project_id, estado, created_at);
   CREATE TABLE reminders (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     text TEXT NOT NULL,
     due_at INTEGER NOT NULL,
     estado TEXT NOT NULL DEFAULT 'proposto',
     source TEXT NOT NULL DEFAULT 'usuario',       -- ia | usuario
     created_at INTEGER NOT NULL,
     fired_at INTEGER,
     late INTEGER NOT NULL DEFAULT 0               -- 1 = venceu com a Bancada fechada
   );
   CREATE INDEX reminders_due ON reminders(estado, due_at);`,
  // v1.0 perm (E3/T3.1): propostas da IA que esperam a pessoa aprovar (approvals.js). state: proposto | aprovado | descartado
  `CREATE TABLE IF NOT EXISTS approvals (
     id TEXT PRIMARY KEY,
     type TEXT NOT NULL,
     project_id TEXT NOT NULL,
     term_id TEXT,
     text TEXT NOT NULL,
     detail TEXT NOT NULL DEFAULT '',
     payload TEXT,
     state TEXT NOT NULL DEFAULT 'proposto',
     source TEXT NOT NULL DEFAULT 'ia',
     edited INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     decided_at INTEGER,
     result TEXT
   );
   CREATE INDEX IF NOT EXISTS approvals_open ON approvals(project_id, state);`,
  // v1.0 orq: Tarefa dividida. Uma divisão = várias partes, cada uma presa a uma Tarefa isolada (tasks) e a um terminal.
  // O estado (trabalhando/esperando/pronta/juntada) NÃO é guardado: vem dos hooks e da tabela tasks; aqui fica só o que precisa sobreviver.
  `CREATE TABLE IF NOT EXISTS splits (
     id TEXT PRIMARY KEY,
     project_id TEXT NOT NULL,
     title TEXT NOT NULL,
     engine TEXT NOT NULL DEFAULT 'claude',
     enter INTEGER NOT NULL DEFAULT 0,             -- 1 = a instrução foi enviada com Enter (nível intermediário)
     created_at INTEGER NOT NULL
   );
   CREATE TABLE IF NOT EXISTS split_parts (
     id TEXT PRIMARY KEY,
     split_id TEXT NOT NULL,
     idx INTEGER NOT NULL,
     title TEXT NOT NULL,
     instruction TEXT NOT NULL,
     files TEXT NOT NULL DEFAULT '[]',
     task_id TEXT,
     term_id TEXT NOT NULL,
     started INTEGER NOT NULL DEFAULT 0,
     delivered INTEGER NOT NULL DEFAULT 0,
     conflict TEXT,                                -- JSON { files, at } do último "Juntar" que bateu em conflito
     created_at INTEGER NOT NULL
   );
   CREATE INDEX IF NOT EXISTS split_parts_split ON split_parts(split_id, idx);
   CREATE INDEX IF NOT EXISTS split_parts_task ON split_parts(task_id);`,
];

function open(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('secure_delete = ON');   // v1.0 perm (F-009): o que é apagado (conversas, resumos) sai do arquivo, não só da lista
  const ver = db.pragma('user_version', { simple: true });
  for (let i = ver; i < MIGRATIONS.length; i++) {
    db.exec('BEGIN');
    db.exec(MIGRATIONS[i]);
    db.pragma(`user_version = ${i + 1}`);
    db.exec('COMMIT');
  }
  // pentest 2026-12-01 (F-006 = A para o que JÁ existe): origem do item. 'user' = a pessoa escreveu; 'approved' = texto da IA
  // aprovado num cartão. NULL = anotado antes da 1.0 (a ferramenta de pendências gravava sem cartão desde a v0.4): pendência
  // assim não entra no contexto de abertura até a pessoa aprovar o cartão "pendência antiga". (Fora da lista: coluna nova
  // não tem "IF NOT EXISTS" e as migrações precisam poder rodar de novo.)
  if (!db.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='src'").get()) db.exec('ALTER TABLE items ADD COLUMN src TEXT');
  return new Store(db);
}

const PROJECT_FIELDS = ['name', 'kind', 'paths', 'aliases', 'status', 'position', 'where_stopped', 'where_stopped_src',
  'where_stopped_at', 'next_step', 'next_step_src', 'armed', 'last_touched_at', 'deleted', 'engine_id'];
const ITEM_FIELDS = ['project_id', 'text', 'type', 'state', 'pinned', 'tags', 'history', 'position', 'remind_at',
  'sent_at', 'today_date', 'deleted'];
const JSON_FIELDS = new Set(['paths', 'aliases', 'tags', 'history']);

function parseTags(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/(^|\s)#([\p{L}\p{N}_-]{1,40})/gu)) out.add(m[2].toLowerCase());
  return [...out];
}

function rowOut(r) {
  if (!r) return r;
  const o = { ...r };
  for (const f of JSON_FIELDS) if (f in o && typeof o[f] === 'string') o[f] = JSON.parse(o[f]);
  for (const f of ['system', 'armed', 'pinned', 'deleted']) if (f in o) o[f] = !!o[f];
  return o;
}

function pick(patch, allowed) {
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!allowed.includes(k)) continue;
    if (JSON_FIELDS.has(k)) out[k] = JSON.stringify(Array.isArray(v) ? v : []);
    else if (typeof v === 'boolean') out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

class Store {
  constructor(db) {
    this.db = db;
    this.ensureInbox();
  }

  close() { this.db.close(); }

  outbox(tbl, id, at) {
    this.db.prepare('INSERT INTO sync_outbox (tbl,row_id,at) VALUES (?,?,?)').run(tbl, id, at);
  }

  kvGet(k, def = null) {
    const r = this.db.prepare('SELECT v FROM kv WHERE k=?').get(k);
    return r ? JSON.parse(r.v) : def;
  }
  // Resumo por IA (manda trechos das conversas à Anthropic pela conta da pessoa): instalação nova começa DESLIGADA até a
  // pessoa responder na boas-vindas; quem já tinha banco (já usava a Bancada, quando o padrão era ligado) mantém o que tinha.
  initAiSummary(existed) {
    if (this.kvGet('ai_summary', null) === null) this.kvSet('ai_summary', !!existed);
    return this.kvGet('ai_summary', false);
  }
  kvSet(k, v) { this.db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v)); }

  ensureInbox() {
    const r = this.db.prepare("SELECT id FROM projects WHERE id='inbox'").get();
    if (!r) {
      const t = clock();
      this.db.prepare(`INSERT INTO projects (id,name,kind,status,system,created_at,updated_at) VALUES ('inbox','Inbox','outro','inbox',1,?,?)`).run(t, t);
    }
  }

  // ---------- projetos ----------
  listProjects() {
    return this.db.prepare('SELECT * FROM projects WHERE deleted=0 ORDER BY system DESC, status, position, name').all().map(rowOut);
  }
  getProject(id) { return rowOut(this.db.prepare('SELECT * FROM projects WHERE id=?').get(id)); }

  createProject({ name, kind = 'software', paths = [], status = 'shelf' }) {
    if (!name || !String(name).trim()) throw new Error('nome obrigatório');
    if (!KINDS.includes(kind)) throw new Error('tipo inválido');
    if (status === 'focus' && this.focusCount() >= this.focusLimit()) throw new FocusFullError(this.focusLimit());
    const t = clock(); const id = uid();
    const pos = this.db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM projects').get().p;
    this.db.prepare(`INSERT INTO projects (id,name,kind,paths,status,position,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
      .run(id, String(name).trim(), kind, JSON.stringify(paths), status, pos, t, t);
    this.outbox('projects', id, t);
    return this.getProject(id);
  }

  updateProject(id, patch) {
    const cur = this.getProject(id);
    if (!cur) throw new Error('projeto não existe');
    if (cur.system && patch && ('status' in patch || 'deleted' in patch)) throw new Error('Inbox não muda de estado');
    if (patch && patch.status === 'focus' && cur.status !== 'focus' && this.focusCount() >= this.focusLimit()) {
      throw new FocusFullError(this.focusLimit());
    }
    if (patch && patch.kind && !KINDS.includes(patch.kind)) throw new Error('tipo inválido');
    const p = pick(patch, PROJECT_FIELDS);
    if (!Object.keys(p).length) return cur;
    const t = clock(); p.updated_at = t;
    const sets = Object.keys(p).map(k => `${k}=@${k}`).join(',');
    this.db.prepare(`UPDATE projects SET ${sets} WHERE id=@id`).run({ ...p, id });
    this.outbox('projects', id, t);
    return this.getProject(id);
  }

  focusLimit() { return this.kvGet('focus_limit', FOCUS_DEFAULT_LIMIT); }
  focusCount() { return this.db.prepare("SELECT COUNT(*) c FROM projects WHERE status='focus' AND deleted=0").get().c; }

  // Estacionar um projeto e pôr outro em foco numa transação só (D11)
  swapFocus(parkId, focusId) {
    return this.db.transaction(() => {
      this.updateProject(parkId, { status: 'shelf' });
      return this.updateProject(focusId, { status: 'focus' });
    })();
  }

  // ---------- itens ----------
  listItems(projectId, { includeArchived = false } = {}) {
    const q = includeArchived
      ? 'SELECT * FROM items WHERE project_id=? AND deleted=0 ORDER BY pinned DESC, position, created_at'
      : "SELECT * FROM items WHERE project_id=? AND deleted=0 AND state IN ('active','sent') ORDER BY pinned DESC, position, created_at";
    return this.db.prepare(q).all(projectId).map(rowOut);
  }
  getItem(id) { return rowOut(this.db.prepare('SELECT * FROM items WHERE id=?').get(id)); }

  createItem({ project_id = 'inbox', text, type = 'note', remind_at = null, created_at, history, tags, state, pinned, sent_at, id, src = null }) {
    if (!text || !String(text).trim()) throw new Error('texto vazio');
    if (!TYPES.includes(type)) throw new Error('tipo inválido');
    if (!this.getProject(project_id)) project_id = 'inbox';
    const t = clock();
    const iid = id || uid();
    const c = created_at || t;
    const pos = this.db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM items WHERE project_id=?').get(project_id).p;
    this.db.prepare(`INSERT INTO items (id,project_id,text,type,state,pinned,tags,history,position,remind_at,sent_at,created_at,updated_at,src)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      iid, project_id, String(text), type, state || 'active', pinned ? 1 : 0,
      JSON.stringify(tags || parseTags(text)), JSON.stringify(history || [{ at: c, from: '—', to: type }]),
      pos, remind_at, sent_at || null, c, t, src === 'user' || src === 'approved' ? src : null);
    this.touch(project_id, t);
    this.outbox('items', iid, t);
    return this.getItem(iid);
  }

  updateItem(id, patch) {
    const cur = this.getItem(id);
    if (!cur) throw new Error('item não existe');
    if (patch && patch.type && !TYPES.includes(patch.type)) throw new Error('tipo inválido');
    const p = pick(patch, ITEM_FIELDS);
    if ('text' in p) p.tags = JSON.stringify(parseTags(p.text));
    if (patch && patch.type && patch.type !== cur.type) {
      p.history = JSON.stringify([...cur.history, { at: Date.now(), from: cur.type, to: patch.type }]);
    }
    if (!Object.keys(p).length) return cur;
    const t = clock(); p.updated_at = t;
    const sets = Object.keys(p).map(k => `${k}=@${k}`).join(',');
    this.db.prepare(`UPDATE items SET ${sets} WHERE id=@id`).run({ ...p, id });
    this.touch(p.project_id || cur.project_id, t);
    this.outbox('items', id, t);
    return this.getItem(id);
  }

  deleteItem(id) { return this.updateItem(id, { deleted: true }); }

  touch(projectId, t) {
    this.db.prepare('UPDATE projects SET last_touched_at=? WHERE id=?').run(t, projectId);
  }

  // "Hoje": itens marcados com a data de hoje (D12)
  listToday(date) {
    return this.db.prepare("SELECT i.*, p.name project_name FROM items i JOIN projects p ON p.id=i.project_id WHERE i.today_date=? AND i.deleted=0 ORDER BY i.position")
      .all(date).map(rowOut);
  }

  dueReminders(fromTs, toTs) {
    return this.db.prepare("SELECT * FROM items WHERE type='reminder' AND deleted=0 AND state='active' AND remind_at>=? AND remind_at<?")
      .all(fromTs, toTs).map(rowOut);
  }

  // ---------- terminais ----------
  listTerminals(projectId) {
    return this.db.prepare('SELECT * FROM terminals_layout WHERE project_id=? AND archived_at IS NULL ORDER BY position').all(projectId);   // v0.9: sem os arquivados
  }
  // v0.9 permissão (B3): arquivar tira da lista (a linha e a conversa ficam); "já vi" guarda quando o terminal foi olhado pela última vez
  listArchivedTerminals(projectId) {
    return this.db.prepare('SELECT * FROM terminals_layout WHERE project_id=? AND archived_at IS NOT NULL ORDER BY archived_at DESC').all(projectId);
  }
  archiveTerminal(id, at = Date.now()) { const r = this.db.prepare('UPDATE terminals_layout SET archived_at=? WHERE id=? AND archived_at IS NULL').run(at, id); return r.changes > 0; }
  unarchiveTerminal(id) {
    // volta ao fim da fila de abas do projeto
    const t = this.getTerminal(id); if (!t || t.archived_at == null) return null;
    const pos = this.db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM terminals_layout WHERE project_id=?').get(t.project_id).p;
    this.db.prepare('UPDATE terminals_layout SET archived_at=NULL, position=? WHERE id=?').run(pos, id);
    return this.getTerminal(id);
  }
  markSeen(termId, at = Date.now()) {
    this.db.prepare('INSERT INTO seen (term_id,last_seen_at) VALUES (?,?) ON CONFLICT(term_id) DO UPDATE SET last_seen_at=MAX(last_seen_at, excluded.last_seen_at)').run(termId, at);
  }
  lastSeen(termId) { const r = this.db.prepare('SELECT last_seen_at FROM seen WHERE term_id=?').get(termId); return r ? r.last_seen_at : 0; }
  saveTerminal({ id, project_id, name, cwd, startup = null, skip_perms = false }) {
    const t = clock();
    const pos = this.db.prepare('SELECT COALESCE(MAX(position),0)+1 p FROM terminals_layout WHERE project_id=?').get(project_id).p;
    this.db.prepare(`INSERT INTO terminals_layout (id,project_id,name,cwd,startup,position,updated_at,skip_perms) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, cwd=excluded.cwd, startup=excluded.startup, updated_at=excluded.updated_at, skip_perms=excluded.skip_perms`)
      .run(id, project_id, name, cwd, startup, pos, t, skip_perms ? 1 : 0);
  }
  removeTerminal(id) { this.db.prepare('DELETE FROM terminals_layout WHERE id=?').run(id); this.db.prepare('DELETE FROM seen WHERE term_id=?').run(id); }
  getTerminal(id) { return this.db.prepare('SELECT * FROM terminals_layout WHERE id=?').get(id); }
  setTerminalSession(id, sessionId) { this.db.prepare('UPDATE terminals_layout SET session_id=? WHERE id=?').run(sessionId, id); }
  reorderTerminals(projectId, ids) {
    const up = this.db.prepare('UPDATE terminals_layout SET position=? WHERE id=? AND project_id=?');
    this.db.transaction(() => ids.forEach((id, i) => up.run(i + 1, id, projectId)))();
  }

  // ---------- ordem arrastada (D: arrastar para organizar) ----------
  reorderProjects(ids) {
    const up = this.db.prepare('UPDATE projects SET position=?, updated_at=? WHERE id=? AND system=0');
    this.db.transaction(() => ids.forEach((id, i) => { const t = clock(); up.run(i + 1, t, id); this.outbox('projects', id, t); }))();
  }
  reorderItems(ids) {
    const up = this.db.prepare('UPDATE items SET position=?, updated_at=? WHERE id=?');
    this.db.transaction(() => ids.forEach((id, i) => { const t = clock(); up.run(i + 1, t, id); this.outbox('items', id, t); }))();
  }

  // ---------- motores ----------
  listEngines() { return this.db.prepare('SELECT * FROM engines ORDER BY is_default DESC, name').all().map(e => ({ ...e, is_default: !!e.is_default })); }
  getEngine(id) { const e = this.db.prepare('SELECT * FROM engines WHERE id=?').get(id); return e ? { ...e, is_default: !!e.is_default } : null; }
  defaultEngine() { return this.listEngines().find(e => e.is_default) || null; }
  addEngine({ name, path: p }) {
    const t = clock(); const id = uid();
    const first = !this.db.prepare('SELECT 1 FROM engines LIMIT 1').get();
    this.db.prepare('INSERT INTO engines (id,name,path,is_default,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(id, name, p, first ? 1 : 0, t, t);
    return this.getEngine(id);
  }
  updateEngine(id, { name, path: p }) {
    const cur = this.getEngine(id); if (!cur) throw new Error('motor não existe');
    this.db.prepare('UPDATE engines SET name=?, path=?, updated_at=? WHERE id=?').run(name ?? cur.name, p ?? cur.path, clock(), id);
    return this.getEngine(id);
  }
  setDefaultEngine(id) {
    if (!this.getEngine(id)) throw new Error('motor não existe');
    this.db.transaction(() => { this.db.prepare('UPDATE engines SET is_default=0').run(); this.db.prepare('UPDATE engines SET is_default=1 WHERE id=?').run(id); })();
  }
  removeEngine(id) {
    this.db.transaction(() => {
      const wasDefault = (this.getEngine(id) || {}).is_default;
      this.db.prepare('DELETE FROM engines WHERE id=?').run(id);
      this.db.prepare('UPDATE projects SET engine_id=NULL WHERE engine_id=?').run(id);
      if (wasDefault) { const next = this.db.prepare('SELECT id FROM engines ORDER BY created_at LIMIT 1').get(); if (next) this.setDefaultEngine(next.id); }
    })();
  }
  // motor efetivo de um projeto: o escolhido, senão o padrão; 'none' = sem motor (abre na pasta do projeto)
  engineFor(project) {
    if (!project || project.engine_id === 'none') return null;
    return (project.engine_id && this.getEngine(project.engine_id)) || this.defaultEngine();
  }

  // v0.9 conversa: Conversa Simples (chats) — a conversa é um terminal do projeto de sistema CHAT_PROJECT
  ensureChatProject() {
    const r = this.db.prepare("SELECT id FROM projects WHERE id=?").get(CHAT_PROJECT);
    if (!r) {
      const t = clock();
      this.db.prepare(`INSERT INTO projects (id,name,kind,status,system,created_at,updated_at) VALUES (?,?,?,?,1,?,?)`).run(CHAT_PROJECT, 'Conversa Simples', 'outro', 'inbox', t, t);
    }
    return this.getProject(CHAT_PROJECT);
  }
  setProjectPaths(id, paths) { this.db.prepare('UPDATE projects SET paths=? WHERE id=?').run(JSON.stringify(paths), id); }
  createChat({ id, session_id = null, engine = 'claude', cwd = null, title = null, created_at = Date.now() }) {
    this.db.prepare('INSERT INTO chats (id,session_id,engine,cwd,title,created_at,last_at,status) VALUES (?,?,?,?,?,?,?,?)').run(id, session_id, engine, cwd, title, created_at, created_at, 'active');
    return this.getChat(id);
  }
  getChat(id) { return this.db.prepare('SELECT * FROM chats WHERE id=?').get(String(id)) || null; }
  // v1.0 perm (F-009): a conversa foi apagada; pedido, resposta e título dela também saem do resumo das sessões
  forgetSession(source, sessionId) {
    const rows = this.db.prepare('SELECT file FROM sessions_digest WHERE source=? AND session_id=?').all(String(source), String(sessionId));
    this.db.prepare('DELETE FROM sessions_digest WHERE source=? AND session_id=?').run(String(source), String(sessionId));
    for (const r of rows) this.db.prepare('DELETE FROM scan_cursor WHERE file=?').run(r.file);
    return rows.length;
  }
  // sessões cuja pasta de trabalho está dentro de `dir` (ex.: a pasta da Conversa Simples): nunca foram "de projeto"
  purgeSessionsUnder(dir) {
    const d = String(dir || ''); if (d.length < 4) return 0;
    const rows = this.db.prepare('SELECT source, session_id, file FROM sessions_digest WHERE substr(cwd, 1, ?) = ?').all(d.length, d);
    for (const r of rows) { this.db.prepare('DELETE FROM sessions_digest WHERE source=? AND session_id=?').run(r.source, r.session_id); this.db.prepare('DELETE FROM scan_cursor WHERE file=?').run(r.file); }
    return rows.length;
  }

  listChats() { return this.db.prepare("SELECT * FROM chats WHERE status='active' ORDER BY last_at DESC, created_at DESC").all(); }
  updateChat(id, patch) {
    const ok = ['session_id', 'engine', 'cwd', 'title', 'last_at', 'summary_id', 'status', 'levada_para'];
    const keys = Object.keys(patch || {}).filter(k => ok.includes(k)); if (!keys.length) return this.getChat(id);
    this.db.prepare(`UPDATE chats SET ${keys.map(k => `${k}=@${k}`).join(',')} WHERE id=@id`).run({ ...patch, id: String(id) });
    return this.getChat(id);
  }
  deleteChat(id) { this.db.prepare('DELETE FROM chats WHERE id=?').run(String(id)); }
  // v0.9 conversa (fim)

  // v0.9 tarefa isolada
  createTask({ project_id, name, branch, path: p, base_branch, port }) {
    const id = uid();
    this.db.prepare('INSERT INTO tasks (id,project_id,name,branch,path,base_branch,port,created_at,status) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, project_id, name, branch, p, base_branch, port, Date.now(), 'active');
    return this.getTask(id);
  }
  getTask(id) { return this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id) || null; }
  // tarefas que ainda ocupam nome/porta (ativas ou órfãs); done/discarded ficam só como histórico
  listTasks(projectId) {
    return this.db.prepare("SELECT * FROM tasks WHERE project_id=? AND status IN ('active','orphan') ORDER BY created_at").all(projectId);
  }
  listOpenTasks() { return this.db.prepare("SELECT * FROM tasks WHERE status IN ('active','orphan') ORDER BY created_at").all(); }
  setTaskStatus(id, status) { this.db.prepare('UPDATE tasks SET status=? WHERE id=?').run(status, id); }
  taskByPath(p) { return this.db.prepare("SELECT * FROM tasks WHERE path=? AND status='active'").get(String(p || '')) || null; }
  // PORT = 3100 + n: a menor porta livre entre as tarefas abertas
  nextTaskPort() {
    const used = new Set(this.listOpenTasks().map(t => t.port));
    let port = 3100; while (used.has(port)) port++;
    return port;
  }
  terminalsByCwd(cwd) { return this.db.prepare('SELECT * FROM terminals_layout WHERE cwd=?').all(String(cwd)); }

  pinSession(sessionId, projectId, terminalId) {
    this.db.prepare('INSERT INTO session_pins (session_id,project_id,terminal_id,created_at) VALUES (?,?,?,?) ON CONFLICT(session_id) DO UPDATE SET project_id=excluded.project_id')
      .run(sessionId, projectId, terminalId || null, Date.now());
  }
  pinnedProject(sessionId) { const r = this.db.prepare('SELECT project_id FROM session_pins WHERE session_id=?').get(sessionId); return r ? r.project_id : null; }
}

class FocusFullError extends Error {
  constructor(limit) { super(`Já há ${limit} projetos em foco. Estacione um para trazer este.`); this.code = 'FOCUS_FULL'; this.limit = limit; }
}

module.exports = { open, uid, clock, parseTags, TYPES, KINDS, FocusFullError, CHAT_PROJECT };
