import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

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
  `);
  const insert = db.prepare(`INSERT INTO messages
    (event_id, video_id, motivation, user_id, sent_at, source, suggestion_rank)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING`);
  const find = db.prepare("SELECT * FROM messages WHERE event_id = ?");

  function save(row, merging = false) {
    const result = insert.run(row.event_id, row.video_id, row.motivation, row.user_id,
      row.sent_at, row.source, row.suggestion_rank);
    if (result.changes) return true;
    const saved = find.get(row.event_id);
    for (const key of Object.keys(saved)) {
      if (!merging && key === "sent_at") continue;
      if (saved[key] !== row[key]) throw new Error("Conflicting event ID");
    }
    return false;
  }
  return { db, save };
}
