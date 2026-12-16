import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const actionKinds = ["view", "share_open", "share_close", "recipient", "ai_open", "ai_chat_open", "like", "unlike", "save", "unsave"];
// video_id is empty for a message written without sharing a video.
const messagesTable = `CREATE TABLE IF NOT EXISTS messages (
      event_id TEXT PRIMARY KEY NOT NULL,
      video_id TEXT,
      motivation TEXT NOT NULL,
      user_id TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      source TEXT NOT NULL CHECK (source IN ('suggested', 'typed')),
      suggestion_rank INTEGER, recipient TEXT, goal_id INTEGER, sentence_id INTEGER,
      CHECK ((source = 'typed' AND suggestion_rank IS NULL) OR
             (source = 'suggested' AND suggestion_rank IS NOT NULL AND suggestion_rank BETWEEN 1 AND 3)),
      CHECK (source = 'typed' OR video_id IS NOT NULL)
    );`;
const interactionsTable = `CREATE TABLE IF NOT EXISTS interactions (
      event_id TEXT PRIMARY KEY NOT NULL,
      video_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN (${actionKinds.map(kind => `'${kind}'`).join(", ")})),
      recipient TEXT,
      created_at TEXT NOT NULL
    );`;

// One row for each message to the AI, with its answer. recipient is 'ai' with a video_id when that video was shared with
// the AI; source, suggestion_rank, goal_id and sentence_id then say which sentence went with it, as in messages.
const aiChatsTable = `CREATE TABLE IF NOT EXISTS ai_chats (
      event_id TEXT PRIMARY KEY NOT NULL,
      user_id TEXT NOT NULL,
      prompt TEXT NOT NULL,
      reply TEXT,
      status TEXT NOT NULL CHECK (status IN ('pending', 'done', 'refused', 'failed')),
      asked_at TEXT NOT NULL,
      replied_at TEXT,
      video_id TEXT, recipient TEXT,
      model TEXT, input_tokens INTEGER, output_tokens INTEGER,
      source TEXT, suggestion_rank INTEGER, goal_id INTEGER, sentence_id INTEGER
    );
    CREATE INDEX IF NOT EXISTS ai_chats_user ON ai_chats(user_id, asked_at);
    CREATE INDEX IF NOT EXISTS ai_chats_day ON ai_chats(asked_at);`;

// Days start at midnight in Taiwan.
export function startOfToday(now = Date.now()) {
  const date = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10);
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}

export function openRecords(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = FULL;
    ${messagesTable}
    ${interactionsTable}
    ${aiChatsTable}
  `);
  // Databases collected with the earlier version gain the new columns and keep every row.
  const existing = new Set(db.prepare("PRAGMA table_info(messages)").all().map(column => column.name));
  for (const [name, type] of [["recipient", "TEXT"], ["goal_id", "INTEGER"], ["sentence_id", "INTEGER"]]) {
    if (!existing.has(name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`);
  }
  const aiExisting = new Set(db.prepare("PRAGMA table_info(ai_chats)").all().map(column => column.name));
  for (const [name, type] of [["source", "TEXT"], ["suggestion_rank", "INTEGER"], ["goal_id", "INTEGER"], ["sentence_id", "INTEGER"]]) {
    if (!aiExisting.has(name)) db.exec(`ALTER TABLE ai_chats ADD COLUMN ${name} ${type}`);
  }
  // Messages once always had a video. Copy an older table into one that accepts messages without.
  if (db.prepare("PRAGMA table_info(messages)").all().find(column => column.name === "video_id").notnull) {
    const columns = "event_id, video_id, motivation, user_id, sent_at, source, suggestion_rank, recipient, goal_id, sentence_id";
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE messages RENAME TO messages_old;
      ${messagesTable}
      INSERT INTO messages (${columns}) SELECT ${columns} FROM messages_old ORDER BY rowid;
      DROP TABLE messages_old;
      COMMIT;`);
  }
  // The list of allowed actions has grown. Copy an older table into one that accepts the new ones.
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'interactions'").get();
  if (!actionKinds.every(kind => sql.includes(`'${kind}'`))) {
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
    const result = insert.run(row.event_id, row.video_id ?? null, row.motivation, row.user_id,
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

  // A question counts towards both daily limits unless it failed. Counting and saving happen in one step, so two
  // questions sent at once cannot both take the last place.
  const countAi = db.prepare("SELECT count(*) AS used FROM ai_chats WHERE user_id = ? AND asked_at >= ? AND status <> 'failed'");
  const countAllAi = db.prepare("SELECT count(*) AS used FROM ai_chats WHERE asked_at >= ? AND status <> 'failed'");
  const addQuestion = db.prepare(`INSERT INTO ai_chats (event_id, user_id, prompt, status, asked_at, video_id, recipient, source, suggestion_rank, goal_id, sentence_id)
    VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?)`);
  const finishQuestion = db.prepare(`UPDATE ai_chats SET status = ?, reply = ?, replied_at = ?, model = ?, input_tokens = ?, output_tokens = ?
    WHERE event_id = ?`);
  const listAi = db.prepare("SELECT event_id, prompt, reply, status, asked_at, video_id, recipient FROM ai_chats WHERE user_id = ? AND status IN ('done', 'refused') ORDER BY asked_at, rowid");
  const recentAi = db.prepare("SELECT prompt, reply, video_id, recipient, sentence_id FROM ai_chats WHERE user_id = ? AND status = 'done' ORDER BY asked_at DESC, rowid DESC LIMIT ?");
  const aiColumns = ["event_id", "user_id", "prompt", "reply", "status", "asked_at", "replied_at", "video_id", "recipient", "model", "input_tokens", "output_tokens",
    "source", "suggestion_rank", "goal_id", "sentence_id"];
  const copyAi = db.prepare(`INSERT INTO ai_chats (${aiColumns.join(", ")}) VALUES (${aiColumns.map(() => "?").join(", ")}) ON CONFLICT(event_id) DO NOTHING`);
  const ai = {
    find: eventId => db.prepare("SELECT * FROM ai_chats WHERE event_id = ?").get(eventId),
    used: userId => countAi.get(userId, startOfToday()).used,
    usedByAll: () => countAllAi.get(startOfToday()).used,
    ask(row, { dailyLimit, dailyLimitAllUsers }) {
      if (ai.used(row.user_id) >= dailyLimit || ai.usedByAll() >= dailyLimitAllUsers) return false;
      addQuestion.run(row.event_id, row.user_id, row.prompt, new Date().toISOString(), row.video_id ?? null, row.recipient ?? null,
        row.source ?? null, row.suggestion_rank ?? null, row.goal_id ?? null, row.sentence_id ?? null);
      return true;
    },
    finish: (eventId, { status, reply = null, model = null, input_tokens = null, output_tokens = null }) =>
      finishQuestion.run(status, reply, new Date().toISOString(), model, input_tokens, output_tokens, eventId),
    history: userId => listAi.all(userId),
    recent: (userId, turns) => recentAi.all(userId, turns).reverse(),
    copy: row => copyAi.run(...aiColumns.map(column => row[column] ?? null)),
    // Questions still waiting when the server stopped will never get an answer.
    failUnanswered: () => db.exec("UPDATE ai_chats SET status = 'failed' WHERE status = 'pending'"),
  };
  return { db, save, act, history: userId => list.all(userId), ai };
}
