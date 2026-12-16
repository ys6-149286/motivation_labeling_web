import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { openRecords } from "./records.mjs";

const [output, ...inputs] = process.argv.slice(2).map(path => resolve(path));
if (!inputs.length || inputs.includes(output)) {
  console.error("Usage: node merge.mjs combined.sqlite device1.sqlite device2.sqlite ...");
  process.exit(1);
}
const { db, save, act, ai } = openRecords(output);
let added = 0;
try {
  db.exec("BEGIN IMMEDIATE");
  for (const path of inputs) {
    const source = new DatabaseSync(path, { readOnly: true });
    try {
      for (const row of source.prepare("SELECT * FROM messages").iterate()) {
        if (save(row, true)) added++;
      }
      if (source.prepare("SELECT 1 FROM sqlite_master WHERE name = 'interactions'").get()) {
        for (const row of source.prepare("SELECT * FROM interactions").iterate()) act(row);
      }
      if (source.prepare("SELECT 1 FROM sqlite_master WHERE name = 'ai_chats'").get()) {
        for (const row of source.prepare("SELECT * FROM ai_chats").iterate()) ai.copy(row);
      }
    } finally {
      source.close();
    }
  }
  db.exec("COMMIT");
  console.log(`Added ${added} messages. Total: ${db.prepare("SELECT count(*) AS n FROM messages").get().n}`);
} finally {
  db.close();
}
