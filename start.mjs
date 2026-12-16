// Starts the experiment server on this Mac, opens a temporary public address for it, and prints every message as it is saved.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { createInterface as ask } from "node:readline/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";

const here = import.meta.dirname, firstPort = Number(process.env.PORT ?? 8771);
const videos = process.env.SFV_DIRECTORY ?? join(homedir(), "Downloads", "SFV");
const records = join(here, "data", "records.sqlite"), linkFile = join(here, "link.txt");
const has = name => !spawnSync("which", [name]).status;
const envFile = join(here, ".env");
// With both set, the public link is always https://PUBLIC_HOST with a key that stays the same. Otherwise it is temporary.
// Only these two are read here, so the API key is not passed on to cloudflared.
const { PUBLIC_HOST: publicHost, TUNNEL_ID: tunnelId } = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const fixed = Boolean(publicHost && tunnelId);
const children = [];
let stopping = false, linked = false;
function stop(code = 0, note = "") {
  if (stopping) return;
  stopping = true;
  if (note) console.error("\n" + note);
  for (const child of children) child.kill();
  if (linked) rmSync(linkFile, { force: true });
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => stop(0, "已停止，網址失效。紀錄保留在 data/records.sqlite。"));

if (!existsSync(videos)) stop(1, `找不到影片資料夾：${videos}`);
if (!has("ffmpeg")) console.log("沒有安裝 ffmpeg：影片可以播，但不會有封面。安裝：brew install ffmpeg\n");
if (!has("cloudflared") && has("brew") && process.stdin.isTTY) {
  const prompt = ask({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question("要讓別人的手機連進來，需要安裝 cloudflared（Cloudflare 的轉送工具）。現在用 brew 安裝嗎？[y/N] ");
  prompt.close();
  if (/^y/i.test(answer)) spawnSync("brew", ["install", "cloudflared"], { stdio: "inherit" });
}

// Take the first free port, counting up from 8771 (or PORT).
const isFree = candidate => new Promise((yes, no) => {
  const probe = createServer();
  probe.once("error", error => error.code === "EADDRINUSE" ? yes(false) : no(error));
  probe.listen(candidate, "127.0.0.1", () => probe.close(() => yes(true)));
});
let port = firstPort;
while (port <= 65535 && !await isFree(port)) port++;
if (port > 65535) stop(1, `從 ${firstPort} 往下都找不到可用的連接埠。`);
if (port !== firstPort) console.log(`連接埠 ${firstPort} 已被使用，改用 ${port}。\n`);

const server = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(here, "serve.mjs"), String(port), "--video-dir", videos, "--db", records, "--tunnel", "--country", "TW", ...(fixed ? ["--key-file", join(here, "data", "link-key.txt")] : [])],
  { stdio: ["ignore", "pipe", "pipe"] });
children.push(server);
let complaint = "";
server.stderr.on("data", data => { complaint += data; process.stderr.write(data); });
server.on("exit", () => stop(1, complaint.includes("EADDRINUSE") ? `連接埠 ${port} 剛被別的程式占用，請再啟動一次。` : "伺服器停止了。"));
const key = await new Promise(found => createInterface({ input: server.stdout }).on("line", line => {
  const match = /^Open on this computer: .*\?key=([0-9a-f]+)/.exec(line);
  if (match) found(match[1]);
}));
const local = `http://127.0.0.1:${port}/?key=${key}`;
console.log(`這台 Mac 開啟：\n  ${local}\n`);

// Show each message the moment it reaches the database on this Mac.
const names = { friend1: "好友1", friend2: "好友2" };
const database = new DatabaseSync(records, { readOnly: true });
let seen = database.prepare("SELECT coalesce(max(rowid), 0) AS last, count(*) AS total FROM messages").get();
const newer = database.prepare("SELECT rowid AS id, * FROM messages WHERE rowid > ? ORDER BY rowid");
setInterval(() => {
  for (const row of newer.all(seen.last)) {
    seen = { last: row.id, total: seen.total + 1 };
    console.log(`${new Date(row.sent_at).toLocaleTimeString("zh-TW", { hour12: false })}  用戶 ${row.user_id.slice(0, 8)}  ${row.video_id ? "影片 " + row.video_id : "沒有影片"}  傳給${names[row.recipient] ?? ""}（${row.source === "typed" ? "自己打" : "AI 第 " + row.suggestion_rank + " 句"}）：${row.motivation}`);
  }
}, 1000);

if (has("cloudflared")) {
  console.log("正在取得給別人用的網址…");
  const tunnel = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`, ...(fixed ? ["run", tunnelId] : [])], { stdio: ["ignore", "ignore", "pipe"] });
  children.push(tunnel);
  let log = "";
  const address = await new Promise(found => {
    createInterface({ input: tunnel.stderr }).on("line", line => {
      log = (log + line + "\n").slice(-3000);
      if (fixed && /Registered tunnel connection/.test(line)) found(`https://${publicHost}`);
      const match = !fixed && /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/.exec(line);
      if (match) found(match[0]);
    });
    tunnel.on("exit", () => found(null));
    setTimeout(() => found(null), 60000).unref();
  });
  if (address) {
    const link = `${address}/?key=${key}`;
    tunnel.on("exit", () => { if (!stopping) console.error("\n對外網址中斷了。請按 Ctrl+C，再重新啟動" + (fixed ? "，網址不會變。" : "，並把新網址發給大家。")); });
    let open = false;
    for (let tries = 0; tries < 12 && !open; tries++) {
      await sleep(5000);
      open = await fetch(link, { redirect: "manual", signal: AbortSignal.timeout(8000) }).then(response => response.status === 303, () => false);
    }
    writeFileSync(linkFile, link + "\n");
    linked = true;
    console.log(`\n給別人的網址（也存在 link.txt）：\n  ${link}\n${open ? "已確認從網際網路連得進來。" : "還沒確認連得進來，請等一分鐘後用手機的行動網路試開。"}`);
  } else {
    console.error(`\n沒有取得對外網址，目前只有這台 Mac 能開。cloudflared 的訊息：\n${log}`);
  }
} else {
  console.log("沒有 cloudflared，目前只有這台 Mac 能開。安裝後重新啟動就會有對外網址：brew install cloudflared");
}
console.log(`\n資料庫：${records}（已有 ${seen.total} 則訊息）\n收到的訊息會顯示在下面。按 Ctrl+C 停止。\n`);
