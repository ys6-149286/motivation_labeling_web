import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const actionKinds = ["view", "share_open", "share_close", "recipient", "ai_open", "like", "unlike", "save", "unsave"];
const interactionsTable = `CREATE TABLE IF NOT EXISTS interactions (
      event_id TEXT PRIMARY KEY NOT NULL,
      video_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN (${actionKinds.map(kind => `'${kind}'`).join(", ")})),
      recipient TEXT,
      created_at TEXT NOT NULL
    );`;

export function openRecords(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS messages (
      event_id TEXT PRIMARY KEY NOT NULL,
      video_id TEXT NOT NULL,
      motivation TEXT NOT NULL,
      user_id TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('suggested', 'typed')),
      suggestion_rank INTEGER,
      CHECK ((source = 'typed' AND suggestion_rank IS NULL) OR
             (source = 'suggested' AND suggestion_rank IS NOT NULL AND suggestion_rank BETWEEN 1 AND 3))
    );
    ${interactionsTable}
  `);
  // Databases collected with the earlier version gain the new columns and keep every row.
  const existing = new Set(db.prepare("PRAGMA table_info(messages)").all().map(column => column.name));
  for (const [name, type] of [["recipient", "TEXT"], ["goal_id", "INTEGER"], ["sentence_id", "INTEGER"]]) {
    if (!existing.has(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`);
  }
  // The list of allowed actions has grown. Copy an older table into one that accepts the new ones.
  if (!db.prepare("SELECT sql FROM sqlite_master WHERE name = 'interactions'").get().sql.includes("'ai_open'")) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE interactions RENAME TO interactions_old;
      ${interactionsTable}
      INSERT INTO interactions SELECT event_id, video_id, user_id, kind, recipient, created_at FROM interactions_old;
      DROP TABLE interactions_old;
      COMMIT;`);
  }
  const insert = db.prepare(`INSERT INTO messages
    (event_id, video_id, motivation, user_id, sent_at, source, suggestion_rank, recipient, goal_id, sentence_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`);
  const find = db.prepare("SELECT * FROM messages WHERE event_id = ?");

  function save(row, merging = false) {
    const result = insert.run(row.event_id, row.video_id, row.motivation, row.user_id,
      row.sent_at, row.source, row.suggestion_rank, row.recipient ?? null, row.goal_id ?? null, row.sentence_id ?? null);
    if (result.changes) return true;
    const saved = find.get(row.event_id);
    for (const key of Object.keys(saved)) {
      if (!merging && key === "sent_at") continue;
      if (saved[key] !== (row[key] ?? null)) throw new Error("Conflicting event ID");
    }
    return false;
  }

  const insertAction = db.prepare(`INSERT INTO interactions (event_id, video_id, user_id, kind, recipient, created_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`);
  const act = row => insertAction.run(row.event_id, row.video_id, row.user_id, row.kind, row.recipient ?? null, row.created_at).changes > 0;
  const list = db.prepare("SELECT * FROM messages WHERE user_id = ? ORDER BY sent_at, rowid");
  return { db, save, act, history: userId => list.all(userId) };
}
