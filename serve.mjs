import { actionKinds, openRecords } from "./records.mjs";
import { aiSettings, askAi } from "./ai.mjs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { homedir, networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    db: { type: "string" },
    "video-dir": { type: "string" },
    "motivation-db": { type: "string" },
    lan: { type: "boolean" },
    tunnel: { type: "boolean" },
    country: { type: "string" },
    "key-file": { type: "string" },
    help: { type: "boolean", short: "h" },
  },
});

const usage = "Usage: node serve.mjs [port] [--video-dir /path/to/videos] [--db /path/to/messages.sqlite] [--motivation-db /path/to/motivation.sqlite] [--lan | --tunnel [--country TW] [--key-file /path/to/key.txt]]";
if (values.help) {
  console.log(usage);
  process.exit(0);
}

const port = Number(positionals[0] ?? 8765);
if (positionals.length > 1 || (values.lan && values.tunnel) ||
    (values.country !== undefined && (!values.tunnel || !/^[A-Z]{2}$/.test(values.country))) || !Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(usage);
  process.exit(1);
}

const sfvDirectory = resolve(values["video-dir"] ?? process.env.SFV_DIRECTORY ?? join(homedir(), "Downloads", "SFV"));
try {
  await readdir(sfvDirectory);
} catch (error) {
  console.error(`Cannot read video folder: ${sfvDirectory} (${error.code})`);
  process.exit(1);
}
const dbPath = values.db ? resolve(values.db) : fileURLToPath(new URL("./data/messages.sqlite", import.meta.url));
const { save, act, history, ai } = openRecords(dbPath);
ai.failUnanswered();
const envFile = fileURLToPath(new URL("./.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);      // the API key, if it is kept here
const motivationPath = values["motivation-db"] ? resolve(values["motivation-db"]) : fileURLToPath(new URL("./data/motivation.sqlite", import.meta.url));
let sentences, motivations;
try {
  const source = new DatabaseSync(motivationPath, { readOnly: true });
  motivations = source.prepare("SELECT motivation, concept FROM v_video_motivation_sentence WHERE video_id = ? AND sentence_id = ? AND relation = 'friend'");
  sentences = source.prepare(`SELECT rank, text, goal_id, sentence_id
    FROM v_video_motivation_sentence WHERE video_id = ? AND relation = ? ORDER BY rank`);
} catch (error) {
  console.warn(`No motivation database at ${motivationPath} (${error.message}). Every video gets the same general sentences.`);
}
if (sentences) console.log("Motivation database:", motivationPath);
// With --tunnel every request needs the key: the link carries it once, then a cookie does.
// A key file keeps the same key, and so the same link, across restarts. Delete the file to retire the old link.
function tunnelKey(file) {
  if (file && existsSync(file)) {
    const saved = readFileSync(file, "utf8").trim();
    if (!/^[0-9a-f]{32}$/.test(saved)) throw new Error(`${file} does not hold a valid key. Delete it to get a new one.`);
    return saved;
  }
  const fresh = randomBytes(16).toString("hex");
  if (file) writeFileSync(file, fresh + "\n", { mode: 0o600 });
  return fresh;
}
const key = values.tunnel ? tunnelKey(values["key-file"]) : null;
const digest = text => createHash("sha256").update(text).digest();
const isKey = text => timingSafeEqual(digest(text ?? ""), digest(key));
const sameOrigin = ({ headers }) => headers.origin === `http://${headers.host}` ||
  (values.tunnel && headers.origin === `https://${headers.host}`);

// With --country, visitors through Cloudflare must come from that country. Cloudflare sets
// cf-ipcountry itself; a request without it is refused unless it was made on this computer.
function fromAllowedCountry({ headers }) {
  if (!values.country) return true;
  const onThisComputer = /^(?:127\.0\.0\.1|localhost):\d+$/.test(headers.host ?? "") && !headers["cf-ray"] && !headers["cf-connecting-ip"];
  return onThisComputer || headers["cf-ipcountry"] === values.country;
}

function admit(request, response) {
  if (!key) return true;
  if (!fromAllowedCountry(request)) {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("目前的網路位置無法使用。如果正在使用 VPN 或 iCloud 私密轉送，請關閉後再試。");
    return false;
  }
  if (isKey(/(?:^|;\s*)relay_key=([^;]*)/.exec(request.headers.cookie ?? "")?.[1])) return true;
  const given = /^\/\?key=([^&]*)/.exec(request.url)?.[1];
  if (request.method === "GET" && given && isKey(given)) {
    const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    response.writeHead(303, { Location: "/", "Set-Cookie": `relay_key=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400${secure}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
  } else {
    response.writeHead(403, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end("請用含有 key 的完整網址開啟。");
  }
  return false;
}
const friends = ["friend1", "friend2"], contacts = [...friends, "ai"];      // a video can be shared with any contact
// A page opened before the change to two friends may still resend a message to one of these.
const earlierRecipients = ["partner", "family", "friend"];
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const userPattern = /^[a-zA-Z0-9_-]{1,64}$/;
const fallback = ["滑到這個，丟給你", "你覺得這個怎麼樣", "這個你應該會想看"];

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16384) throw new Error("Too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function recordAction(request, response) {
  if (request.headers["content-type"] !== "application/json" ||
      !sameOrigin(request)) return response.writeHead(403).end();
  const row = await readJson(request).catch(() => null);
  if (!uuid.test(row?.event_id) || !/^\d{1,128}$/.test(row.video_id) || !userPattern.test(row.user_id) ||
      !actionKinds.includes(row.kind) ||
      !(row.recipient == null || contacts.includes(row.recipient))) return response.writeHead(400).end();
  try {
    response.writeHead(act({ ...row, created_at: new Date().toISOString() }) ? 201 : 200).end();
  } catch (error) {
    console.error("Action save failed:", error.message);
    response.writeHead(500).end();
  }
}

function sendJson(response, body, code = 200) {
  response.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }).end(JSON.stringify(body));
}
console.log("Experiment database:", dbPath);

const isShare = row => row.recipient === "ai" && row.video_id != null;
// What the AI reads for a shared video: the motivation behind the chosen sentence, then the message itself.
function wording(row, image) {
  if (!isShare(row)) return row.prompt;
  const motivation = row.sentence_id != null && motivations?.get(row.video_id, row.sentence_id);
  return `（我分享了一支影片給你${image ? "，附圖由左到右是影片前段、中段、後段的畫面" : ""}。${motivation ? `分享的動機：${motivation.motivation}${motivation.concept ? `（${motivation.concept}）` : ""}。` : ""}）\n我說：${row.prompt}`;
}
// Three moments of a video side by side in one JPEG: near the start, the middle and near the end.
async function screenshots(id) {
  const file = join(sfvDirectory, id + ".mp4");
  const { stdout: length } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 15000 });
  const seconds = Number(length) || 0;
  const { stdout } = await run("ffmpeg", ["-nostdin", "-v", "error",
    ...[0.1, 0.5, 0.85].flatMap(part => ["-ss", (seconds * part).toFixed(2), "-i", file]),
    "-filter_complex", "[0:v]scale=-2:640,setsar=1[a];[1:v]scale=-2:640,setsar=1[b];[2:v]scale=-2:640,setsar=1[c];[a][b][c]hstack=3",
    "-frames:v", "1", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "4", "pipe:1"], { encoding: "buffer", timeout: 20000, maxBuffer: 8 << 20 });
  if (!stdout.length) throw new Error(`No screenshots from video ${id}`);
  return stdout;
}

const quota = userId => {
  const { dailyLimit, dailyLimitAllUsers } = aiSettings();
  const own = Math.max(0, dailyLimit - ai.used(userId)), everyone = Math.max(0, dailyLimitAllUsers - ai.usedByAll());
  return { limit: dailyLimit, remaining: Math.min(own, everyone), site_full: own > 0 && everyone === 0 };
};
async function chatWithAi(request, response) {
  if (request.headers["content-type"] !== "application/json" || !sameOrigin(request)) return response.writeHead(403).end();
  const row = await readJson(request).catch(() => null);
  const prompt = typeof row?.prompt === "string" ? row.prompt.trim() : "";
  if (!uuid.test(row?.event_id) || !userPattern.test(row.user_id) || !prompt || prompt.length > 2000 ||
      !(row.video_id == null || /^\d{1,128}$/.test(row.video_id)) || !(row.recipient == null || contacts.includes(row.recipient))) return response.writeHead(400).end();
  const sharing = isShare(row);
  if (sharing) {
    const validRank = row.source === "suggested" ? [1, 2, 3].includes(row.suggestion_rank) : row.source === "typed" && row.suggestion_rank == null;
    if (!validRank || ![row.goal_id, row.sentence_id].every(id => id == null || Number.isInteger(id))) return response.writeHead(400).end();
    if (!(await stat(join(sfvDirectory, row.video_id + ".mp4")).catch(() => null))?.isFile()) return response.writeHead(404).end();
  }
  if (ai.find(row.event_id)) return response.writeHead(409).end();
  const settings = aiSettings(), turns = ai.recent(row.user_id, settings.rememberedTurns);
  const sentence = sharing ? { source: row.source, suggestion_rank: row.suggestion_rank, goal_id: row.goal_id, sentence_id: row.sentence_id } : {};
  const asked = { event_id: row.event_id, user_id: row.user_id, prompt, video_id: row.video_id, recipient: row.recipient, ...sentence };
  if (!ai.ask(asked, settings)) return sendJson(response, { error: "limit", ...quota(row.user_id) }, 429);
  let answer;
  try {
    // The AI sees the video shared last, so it can also answer what is asked about it next.
    const exchange = [...turns, asked], last = exchange.findLast(isShare);
    const image = last && await screenshots(last.video_id).catch(error => { if (last === asked) throw error; });
    const [question, ...earlier] = exchange
      .map(turn => ({ turn, image: turn === last ? image : undefined }))
      .map(({ turn, image }) => ({ prompt: wording(turn, image), reply: turn.reply, image })).reverse();
    answer = await askAi(earlier.reverse(), question, image && row.recipient === "ai" ? { ...settings, systemPrompt: `${settings.systemPrompt}\n\n${settings.sharePrompt}` } : settings);
  } catch (error) {
    ai.finish(row.event_id, { status: "failed" });
    console.error("AI reply failed:", error.message);
    return sendJson(response, { error: error.reason ?? "failed", ...quota(row.user_id) }, error.reason ? 503 : 502);
  }
  ai.finish(row.event_id, answer);
  sendJson(response, { reply: answer.reply, ...quota(row.user_id) });
}

async function recordMessage(request, response) {
  if (request.headers["content-type"] !== "application/json" ||
      !sameOrigin(request)) {
    return response.writeHead(403).end();
  }
  let row;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 16384) return response.writeHead(413).end();
      chunks.push(chunk);
    }
    row = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return response.writeHead(400).end();
  }
  const validRank = row?.source === "suggested"
    ? [1, 2, 3].includes(row.suggestion_rank)
    : row?.source === "typed" && row.suggestion_rank === null;
  if (!validRank || typeof row.event_id !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(row.event_id) ||
      !(typeof row.video_id === "string" ? /^\d{1,128}$/.test(row.video_id) : row.video_id === null && row.source === "typed") ||
      typeof row.user_id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(row.user_id) ||
      typeof row.motivation !== "string" || !row.motivation.trim() || row.motivation.length > 2000 ||
      ![...friends, ...earlierRecipients].includes(row.recipient) ||
      ![row.goal_id, row.sentence_id].every(id => id === null || Number.isInteger(id))) {
    return response.writeHead(400).end();
  }
  if (row.video_id !== null) {
    const file = await stat(join(sfvDirectory, row.video_id + ".mp4")).catch(() => null);
    if (!file?.isFile()) return response.writeHead(404).end();
  }
  try {
    const added = save({ ...row, sent_at: new Date().toISOString() });
    response.writeHead(added ? 201 : 200).end();
  } catch (error) {
    console.error("Message save failed:", error.code ?? error.message);
    response.writeHead(error.message === "Conflicting event ID" ? 409 : 500).end();
  }
}

const run = promisify(execFile);
const filenamePattern = /^\d+\.mp4$/;

const contentTypes = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  jpg: "image/jpeg",
  mp4: "video/mp4",
};

createServer(async (request, response) => {
  if (!admit(request, response)) return;
  const path = request.url === "/" || request.url.startsWith("/?key=") ? "/index.html" : request.url;
  if (path === "/messages" && request.method === "POST") {
    return recordMessage(request, response);
  }
  if (path === "/actions" && request.method === "POST") return recordAction(request, response);
  if (path === "/ai/chat" && request.method === "POST") return chatWithAi(request, response);
  const { pathname, searchParams } = new URL(path, "http://localhost");
  if (pathname === "/ai/history" && request.method === "GET") {
    const user = searchParams.get("user_id") ?? "";
    return userPattern.test(user) ? sendJson(response, { rows: ai.history(user), ...quota(user) }) : response.writeHead(400).end();
  }
  if (pathname === "/history" && request.method === "GET") {
    const user = searchParams.get("user_id") ?? "";
    return userPattern.test(user) ? sendJson(response, history(user)) : response.writeHead(400).end();
  }
  if (pathname === "/suggestions" && request.method === "GET") {
    if (!contacts.includes(searchParams.get("recipient"))) return response.writeHead(400).end();
    const found = !sentences ? [] : sentences.all(searchParams.get("video_id") ?? "", "friend");   // everyone gets the sentences written for friends
    return sendJson(response, found.length === 3 ? found
      : fallback.map((text, index) => ({ rank: index + 1, text, goal_id: null, sentence_id: null })));
  }
  if (path === "/clips.json" && request.method === "GET") {
    try {
      const entries = await readdir(sfvDirectory, { withFileTypes: true });
      // SFV2 holds symbolic links to the originals that needed no conversion, so follow links and skip broken ones.
      const usable = await Promise.all(entries.filter((entry) => filenamePattern.test(entry.name)).map(async (entry) =>
        entry.isFile() || (entry.isSymbolicLink() && (await stat(join(sfvDirectory, entry.name)).catch(() => null))?.isFile()) ? entry.name : null));
      const filenames = usable.filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "en", { numeric: true }) || a.localeCompare(b));
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify(filenames));
    } catch {
      response.writeHead(503).end();
    }
    return;
  }

  const cover = /^\/covers\/(\d+\.mp4)$/.exec(path);
  if (cover && request.method === "GET") {
    try {
      const file = join(sfvDirectory, cover[1]);
      if (!(await stat(file)).isFile()) {
        response.writeHead(404).end();
        return;
      }

      const { stdout } = await run("ffmpeg", [
        "-nostdin", "-v", "error", "-i", file,
        "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=-2:min(720\\,ih)",
        "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1",
      ], { encoding: "buffer", timeout: 15000 });
      if (!stdout.length) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" }).end(stdout);
    } catch {
      response.writeHead(404).end();
    }
    return;
  }

  const source = /^\/sfv\/(\d+\.mp4)$/.exec(path);
  const match = /^\/(?:media\/)?[\w-]+\.(html|css|js|jpg|mp4)$/.exec(path);
  if ((!match && !source) || !["GET", "HEAD"].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }

  const file = source ? join(sfvDirectory, source[1]) : new URL(`./dist${path}`, import.meta.url);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    response.writeHead(404).end();
    return;
  }

  const headers = {
    "Accept-Ranges": "bytes",
    "Content-Type": contentTypes[source ? "mp4" : match[1]],
    "Content-Length": info.size,
    // The page itself is fetched every time, so an update reaches everyone at once. Videos may be kept for an hour.
    "Cache-Control": source || ["mp4", "jpg"].includes(match[1]) ? "private, max-age=3600" : "private, no-cache",
  };
  let start = 0;
  let end = info.size - 1;
  const { range } = request.headers;
  if (range) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (parts && (parts[1] || parts[2])) {
      start = parts[1] ? Number(parts[1]) : Math.max(0, info.size - Number(parts[2]));
      end = parts[1] && parts[2] ? Math.min(end, Number(parts[2])) : end;
    }

    if (!parts || (!parts[1] && !parts[2]) || start > end) {
      response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
      return;
    }

    headers["Content-Range"] = `bytes ${start}-${end}/${info.size}`;
    headers["Content-Length"] = end - start + 1;
  }

  response.writeHead(range ? 206 : 200, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }

  const stream = createReadStream(file, { start, end });
  stream.on("error", () => response.destroy());
  response.on("close", () => stream.destroy());
  stream.pipe(response);
}).listen(port, values.lan ? "0.0.0.0" : "127.0.0.1", function () {
  const { port: open } = this.address();
  if (!key) console.log(`http://127.0.0.1:${open}/`);
  if (key) {
    console.log(`Open on this computer: http://127.0.0.1:${open}/?key=${key}`);
    console.log(`In a second terminal run: cloudflared tunnel --url http://127.0.0.1:${open}`);
    console.log(`On the phone open the https address it prints, followed by: /?key=${key}`);
    console.log("Anyone with that full link can see the videos and chat histories. Press Ctrl+C in both terminals to stop.");
  }
  if (!values.lan) return;
  for (const { address, family, internal } of Object.values(networkInterfaces()).flat()) {
    if (family === "IPv4" && !internal) console.log(`Phone on the same Wi-Fi: http://${address}:${open}/`);
  }
  console.log("Anyone on this network can open the page, the videos and chat histories. Use a network you trust.");
});
