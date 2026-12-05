import type { Db } from "./types";

/**
 * Versioned schema. Each entry runs once, in order, inside a transaction, and bumps
 * `PRAGMA user_version`. Never edit a shipped migration: append a new one.
 * References between heterogeneous entities use "type:id" strings (see core/refs.ts).
 */
export const MIGRATIONS: string[] = [
  /* v1 */ `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'personal' CHECK (kind IN ('academic','personal','software')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','done','archived')),
  color TEXT, repo_url TEXT, start_date TEXT, due_date TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE project_decisions (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', decided_at TEXT NOT NULL, created_at TEXT NOT NULL
);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('note','file','link','idea','conversation','transcript','email')),
  title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
  ai_summary TEXT,
  folder TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  source_ref TEXT,
  mime TEXT, ext TEXT, size INTEGER, sha256 TEXT, stored_path TEXT,
  privacy TEXT NOT NULL DEFAULT 'private' CHECK (privacy IN ('public','private','confidential','local_only','excluded')),
  favorite INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  properties TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'ready',
  status_detail TEXT,
  views INTEGER NOT NULL DEFAULT 0, last_viewed_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX documents_sha ON documents(sha256);
CREATE INDEX documents_kind ON documents(kind, archived);
CREATE INDEX documents_updated ON documents(updated_at);
CREATE INDEX documents_project ON documents(project_id);
CREATE UNIQUE INDEX documents_title_note ON documents(title COLLATE NOCASE) WHERE kind = 'note';

CREATE TABLE document_versions (
  id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  title TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX document_versions_doc ON document_versions(document_id, id);

CREATE TABLE chunks (
  id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, text TEXT NOT NULL, embedding TEXT, embed_model TEXT
);
CREATE INDEX chunks_doc ON chunks(document_id, idx);
CREATE VIRTUAL TABLE chunks_fts USING fts5(text, content='chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text); END;
CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
CREATE TRIGGER chunks_au AFTER UPDATE OF text ON chunks BEGIN
  INSERT INTO chunks_fts(chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  INSERT INTO chunks_fts(rowid, text) VALUES (new.id, new.text);
END;

-- Rebuildable global index (titles + bodies of every searchable entity).
CREATE VIRTUAL TABLE search_index USING fts5(ref UNINDEXED, kind UNINDEXED, title, body, tags, tokenize='unicode61 remove_diacritics 2');

CREATE TABLE tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT, created_at TEXT NOT NULL);
CREATE TABLE taggings (
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE, ref TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'manual', PRIMARY KEY (tag_id, ref)
);
CREATE INDEX taggings_ref ON taggings(ref);

CREATE TABLE collections (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE collection_items (
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE, ref TEXT NOT NULL,
  PRIMARY KEY (collection_id, ref)
);

-- Standalone graph nodes: concepts, people, subjects, external sources, ideas.
CREATE TABLE entities (
  id TEXT PRIMARY KEY, type TEXT NOT NULL CHECK (type IN ('concept','person','subject','source','idea')),
  name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (type, name)
);

CREATE TABLE relations (
  id TEXT PRIMARY KEY, src TEXT NOT NULL, dst TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('link','semantic','project','category','reference','temporal','concept','dependency')),
  origin TEXT NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual','wikilink','ai','system','import')),
  status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('suggested','accepted','rejected')),
  confidence REAL, justification TEXT, evidence_hash TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (src, dst, kind)
);
CREATE INDEX relations_dst ON relations(dst);
CREATE INDEX relations_status ON relations(status);

CREATE TABLE graph_positions (ref TEXT PRIMARY KEY, x REAL NOT NULL, y REAL NOT NULL, pinned INTEGER NOT NULL DEFAULT 0);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','doing','waiting','done','cancelled')),
  priority INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 0 AND 3),
  start_date TEXT, due_date TEXT, estimate_min INTEGER, actual_min INTEGER,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  recurrence TEXT, source_ref TEXT, completed_at TEXT, position REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX tasks_status ON tasks(status, due_date);
CREATE INDEX tasks_project ON tasks(project_id);
CREATE INDEX tasks_parent ON tasks(parent_id);
CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  depends_on TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, depends_on), CHECK (task_id <> depends_on)
);
CREATE TABLE task_history (id INTEGER PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, change TEXT NOT NULL, created_at TEXT NOT NULL);

CREATE TABLE events (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL, end_at TEXT NOT NULL, all_day INTEGER NOT NULL DEFAULT 0,
  location TEXT, category TEXT, color TEXT, recurrence TEXT, reminder_min INTEGER,
  kind TEXT NOT NULL DEFAULT 'event' CHECK (kind IN ('event','study','work','deadline')),
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'local', external_id TEXT, read_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX events_start ON events(start_at);
CREATE UNIQUE INDEX events_external ON events(source, external_id) WHERE external_id IS NOT NULL;

CREATE TABLE goals (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  horizon TEXT NOT NULL DEFAULT 'medium' CHECK (horizon IN ('short','medium','long')),
  kind TEXT NOT NULL DEFAULT 'qualitative' CHECK (kind IN ('quantitative','qualitative')),
  target_date TEXT, metric_unit TEXT, target_value REAL, current_value REAL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','achieved','abandoned')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE goal_milestones (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, due_date TEXT, position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE goal_reviews (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  note TEXT NOT NULL, value REAL, created_at TEXT NOT NULL
);

CREATE TABLE journal_entries (
  date TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', ai_draft TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE memories (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('preference','goal','project','personal','academic','technical','decision','temporary','inferred')),
  content TEXT NOT NULL, origin TEXT NOT NULL DEFAULT 'user', confidence REAL NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','superseded','proposed')),
  expires_at TEXT, supersedes TEXT REFERENCES memories(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  provider TEXT, model TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content TEXT NOT NULL, sources TEXT, provider TEXT, model TEXT, created_at TEXT NOT NULL
);
CREATE INDEX messages_conv ON messages(conversation_id, created_at);

CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, task TEXT NOT NULL,
  input_tokens INTEGER, output_tokens INTEGER, latency_ms INTEGER,
  cost_usd REAL NOT NULL DEFAULT 0, cost_known INTEGER NOT NULL DEFAULT 1,
  result TEXT NOT NULL, reason TEXT, automation_id TEXT, created_at TEXT NOT NULL
);
CREATE INDEX ai_usage_created ON ai_usage(created_at);

CREATE TABLE automations (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0, schedule TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}',
  allow_ai INTEGER NOT NULL DEFAULT 0, budget_usd REAL NOT NULL DEFAULT 0,
  last_run_at TEXT, next_run_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE automation_runs (
  id TEXT PRIMARY KEY, automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  scheduled_for TEXT, started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL, output TEXT, error TEXT
);
CREATE INDEX automation_runs_auto ON automation_runs(automation_id, started_at);

CREATE TABLE integrations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1, last_sync_at TEXT, last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE sync_log (
  id INTEGER PRIMARY KEY, integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
  added INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL DEFAULT 0, skipped INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0, detail TEXT
);
CREATE TABLE external_items (
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL, document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  sha256 TEXT, mtime INTEGER, origin_path TEXT, unlinked INTEGER NOT NULL DEFAULT 0, synced_at TEXT NOT NULL,
  PRIMARY KEY (integration_id, external_id)
);

CREATE TABLE inbox_items (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('text','link','file','task','idea','audio','transcript')),
  title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
  suggestions TEXT, status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','processed','discarded')),
  created_at TEXT NOT NULL, processed_at TEXT
);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'info', ref TEXT, read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY, action TEXT NOT NULL, ref TEXT, detail TEXT,
  actor TEXT NOT NULL DEFAULT 'user' CHECK (actor IN ('user','ai','automation','system','integration')),
  created_at TEXT NOT NULL
);

CREATE TABLE dashboards (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, layout TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE backups (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, sha256 TEXT NOT NULL, size INTEGER NOT NULL,
  schema_version INTEGER, created_at TEXT NOT NULL, verified_at TEXT, note TEXT
);
`,
  // v2: assistant replies built from local-only context must never be replayed to external providers.
  `ALTER TABLE messages ADD COLUMN restricted INTEGER NOT NULL DEFAULT 0;
   UPDATE messages SET restricted = 1 WHERE role = 'assistant';`, // fail closed: provenance of older replies is unknown
  // v3: the vault (.md files) is the source of truth; rows remember their file, and vault_files the last
  // content hash Zinc wrote or read, so our own writes are not re-imported.
  `ALTER TABLE documents ADD COLUMN path TEXT;
   ALTER TABLE tasks ADD COLUMN path TEXT;
   ALTER TABLE projects ADD COLUMN path TEXT;
   ALTER TABLE goals ADD COLUMN path TEXT;
   CREATE TABLE vault_files (path TEXT PRIMARY KEY COLLATE NOCASE, hash TEXT NOT NULL, ref TEXT NOT NULL);
   CREATE INDEX vault_files_ref ON vault_files(ref);`,
  // v4: journal with morning (content, mood) and afternoon (content_pm, mood_pm) parts; mood 1 = muy bajo … 5 = muy bien; emotions = JSON array of labels.
  `ALTER TABLE journal_entries ADD COLUMN mood INTEGER CHECK (mood BETWEEN 1 AND 5);
   ALTER TABLE journal_entries ADD COLUMN mood_pm INTEGER CHECK (mood_pm BETWEEN 1 AND 5);
   ALTER TABLE journal_entries ADD COLUMN content_pm TEXT NOT NULL DEFAULT '';
   ALTER TABLE journal_entries ADD COLUMN emotions TEXT NOT NULL DEFAULT '[]';`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

export async function migrate(db: Db): Promise<{ from: number; to: number }> {
  const [row] = await db.query<{ user_version: number }>("PRAGMA user_version");
  const from = row?.user_version ?? 0;
  if (from > SCHEMA_VERSION) {
    throw new Error(`La base de datos (v${from}) es más reciente que esta versión de Zinc (v${SCHEMA_VERSION}).`);
  }
  for (let v = from; v < SCHEMA_VERSION; v++) {
    await db.batch([{ sql: MIGRATIONS[v]! }, { sql: `PRAGMA user_version = ${v + 1}` }]);
  }
  return { from, to: SCHEMA_VERSION };
}
