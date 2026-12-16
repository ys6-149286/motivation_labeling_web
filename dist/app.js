const $ = selector => document.querySelector(selector);
const feed = $("#feed"), player = $("#player"), timeline = $("#timeline"), status = $("#status");
const thread = $("#thread"), draft = $("#message"), feedback = $("#feedback"), suggestions = $("#suggestions");
const aiThread = $("#ai-thread"), aiDraft = $("#ai-message");
const aiSuggestions = $("#ai-suggestions");
const people = { friend1: ["好友1", "1"], friend2: ["好友2", "2"], ai: ["AI", "AI"] };

// crypto.randomUUID is missing when a phone opens the page over plain http on the local network.
function newId() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = b[6] & 15 | 64;
  b[8] = b[8] & 63 | 128;
  return [...b].map((n, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + n.toString(16).padStart(2, "0")).join("");
}

let clips = [];                // every video number in the folder
let queue = [];                // shuffled videos not shown yet in this round
let order = [];                // videos in the order this person meets them; one slide each
let current = -1;
let screen = "feed";
let shared = null;             // the video being shared; null when a chat is opened from the message list
let sharedWithAi = null;       // the shared video once the AI has it; what follows is ordinary chat about it
let relation = "friend1";
let tab = "talk";
let messages = [];
let pending = JSON.parse(sessionStorage.getItem("pendingMessage") || "null");
let userId = pending?.user_id ?? localStorage.getItem("participant") ?? newId();
let ticket = 0;
const emptyAi = () => ({ rows: [], limit: null, remaining: null, site_full: false, asking: null });
let ai = emptyAi();
const marks = new Set();       // likes and saves in this tab: "user|video|kind"

const video = () => order[current];
const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) })
  .then(response => { if (!response.ok) throw new Error(String(response.status)); });
const act = (kind, id = video(), recipient = null) => post("/actions", { event_id: newId(), user_id: userId, video_id: id, kind, recipient })
  .catch(() => { status.textContent = "操作沒有記錄到，請確認伺服器仍在執行。"; });

/* ---------- feed: swipe up for a random video, down for the previous one ---------- */
function randomClip() {
  if (!queue.length) {
    queue = [...clips];
    for (let i = queue.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }
    if (queue.length > 1 && queue.at(-1) === order.at(-1)) queue.unshift(queue.pop());
  }
  return queue.pop();
}
function makeSlide(id) {
  const slide = document.createElement("section"), cover = document.createElement("img");
  slide.className = "slide";
  cover.alt = "";
  cover.src = `/covers/${id}.mp4`;
  cover.onerror = () => cover.remove();
  slide.append(cover);
  return slide;
}
function extend() {
  while (order.length < current + 3) {
    const id = randomClip();
    order.push(id);
    feed.append(makeSlide(id));
  }
}
function play() {
  return player.play().catch(error => {
    if (error.name !== "NotAllowedError" || player.muted) return;
    player.muted = true;             // the browser wants a tap before it allows sound
    syncSound();
    return player.play().catch(() => {});
  });
}
function settle() {
  const index = Math.round(feed.scrollTop / feed.clientHeight);
  if (index === current || !order[index]) return;
  current = index;
  status.textContent = "";
  player.pause();
  timeline.disabled = true;
  timeline.max = 0;
  feed.children[index].append(player);
  player.src = `/sfv/${video()}.mp4`;
  syncTime();
  if (screen === "feed") play();
  $("#position").textContent = `影片 ${video()}`;
  syncMarks();
  extend();
  act("view");
}
let timer;
feed.addEventListener("scroll", () => { clearTimeout(timer); timer = setTimeout(settle, 90); }, { passive: true });
feed.addEventListener("scrollend", settle);
new ResizeObserver(() => { if (current >= 0) feed.scrollTop = current * feed.clientHeight; }).observe(feed);
const move = step => feed.scrollTo({ top: Math.max(0, current + step) * feed.clientHeight, behavior: "smooth" });

// Left alone, the browser springs back unless half the screen was covered or the flick was fast. Any clear swipe moves one video.
let drag;
feed.addEventListener("touchstart", event => {
  const y = event.touches[0].clientY;
  drag = event.touches.length === 1 ? { from: Math.round(feed.scrollTop / feed.clientHeight), y, trail: [[event.timeStamp, y]] } : null;
}, { passive: true });
feed.addEventListener("touchmove", event => {
  if (!drag) return;
  drag.trail.push([event.timeStamp, event.touches[0].clientY]);
  if (drag.trail.length > 6) drag.trail.shift();
}, { passive: true });
feed.addEventListener("touchend", event => {
  if (!drag) return;
  const { from, y, trail } = drag, [time, start] = trail[0], last = trail.at(-1)[1], moved = y - last;
  const speed = Math.abs(last - start) / Math.max(1, event.timeStamp - time);
  drag = null;
  if (Math.abs(moved) < (speed > .3 ? 30 : feed.clientHeight * .12)) return;
  feed.scrollTo({ top: Math.max(0, from + Math.sign(moved)) * feed.clientHeight, behavior: "smooth" });
}, { passive: true });

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
function syncTime() {
  timeline.value = player.currentTime;
  timeline.style.setProperty("--played", `${player.duration ? player.currentTime / player.duration * 100 : 0}%`);
  $("#elapsed").textContent = player.duration ? `${clock(player.currentTime)} / ${clock(player.duration)}` : "";
}
player.onloadedmetadata = () => { timeline.max = player.duration; timeline.disabled = false; syncTime(); };
player.ontimeupdate = syncTime;
player.onplay = player.onpause = () => $("#home").classList.toggle("paused", player.paused);
player.onerror = () => { if (player.getAttribute("src")) status.textContent = `這台裝置無法播放影片 ${video()}，請往上滑看下一支。`; };
timeline.oninput = () => { player.currentTime = timeline.valueAsNumber; syncTime(); };
feed.onclick = () => player.paused ? play() : player.pause();
function syncSound() {
  $("#sound").setAttribute("aria-pressed", String(!player.muted));
  $("#sound span").textContent = player.muted ? "開聲音" : "靜音";
}
$("#sound").onclick = () => { player.muted = !player.muted; syncSound(); play(); };
function syncMarks() {
  for (const kind of ["like", "save"]) $("#" + kind).setAttribute("aria-pressed", String(marks.has(`${userId}|${video()}|${kind}`)));
}
for (const kind of ["like", "save"]) {
  $("#" + kind).onclick = () => {
    const key = `${userId}|${video()}|${kind}`, on = !marks.has(key);
    on ? marks.add(key) : marks.delete(key);
    syncMarks();
    act((on ? "" : "un") + kind);
  };
}
document.addEventListener("keydown", event => {
  if (screen !== "feed" || document.querySelector("dialog[open]") || event.target.closest("input, textarea, button")) return;
  if (event.key === "ArrowDown") move(1);
  else if (event.key === "ArrowUp") move(-1);
  else if (event.key === " ") feed.click();
  else return;
  event.preventDefault();
});

/* ---------- screens. The phone's back gesture closes them one by one ---------- */
function render(next) {
  const before = screen;
  screen = next;
  for (const name of ["sheet", "inbox", "chat"]) $("#" + name).hidden = name !== next;
  $("#home").inert = next !== "feed";
  if (next === "feed") {
    if (shared) act("share_close", shared, before === "chat" ? relation : null);
    shared = null;
    ticket++;
    if (current >= 0) play();
  } else if (next !== "sheet") player.pause();
  if (next === "inbox") renderInbox();
  if (next === "chat") { renderChat(); $("#chat .back").focus({ preventScroll: true }); }
  if (next === "sheet") $("#people button").focus({ preventScroll: true });
}
const open = (next, replace = false) => { history[replace ? "replaceState" : "pushState"]({ screen: next }, ""); render(next); };
addEventListener("popstate", event => render(event.state?.screen ?? "feed"));
for (const button of document.querySelectorAll(".back, #sheet-close")) button.onclick = () => history.back();
addEventListener("keydown", event => { if (event.key === "Escape" && screen !== "feed" && !document.querySelector("dialog[open]")) history.back(); });

$("#share").onclick = () => {
  if (current < 0) return;
  shared = video();
  sharedWithAi = null;
  act("share_open", shared);
  open("sheet");
};
$("#people").append(...Object.entries(people).map(([key, [name, initial]]) => {
  const button = document.createElement("button"), avatar = document.createElement("i");
  button.type = "button";
  avatar.textContent = initial;
  button.append(avatar, name);
  button.onclick = () => {
    act("recipient", shared, key);
    showChat(key, true);
  };
  return button;
}));
$("#inbox-button").onclick = () => open("inbox");

// Messages from before there were two friends: those to "friend" or to nobody in particular are listed under friend 1.
// Those to a partner or family stay in the database but are not shown.
const talkWith = key => messages.filter(row => (row.recipient ?? "friend").replace(/^friend$/, "friend1") === key);
function renderInbox() {
  $("#conversations").replaceChildren(...Object.entries(people).map(([key, [name, initial]]) => {
    const item = document.createElement("li"), button = document.createElement("button"), avatar = document.createElement("i");
    const text = document.createElement("span"), title = document.createElement("b"), last = document.createElement("small");
    avatar.textContent = initial;
    title.textContent = name;
    const showLast = () => { last.textContent = (key === "ai" ? ai.rows.at(-1)?.reply : talkWith(key).at(-1)?.motivation) ?? "還沒有訊息"; };
    showLast();
    if (key === "ai" && ai.remaining === null) loadAi().then(showLast, () => {});
    text.append(title, last);
    button.type = "button";
    button.append(avatar, text);
    button.onclick = () => showChat(key);
    item.append(button);
    return item;
  }));
}

/* ---------- chat ---------- */
function showChat(key, replace = false) {
  if (relation !== key) draft.value = "";
  relation = key;
  tab = key === "ai" ? "ai" : "talk";
  if (!pending) feedback.textContent = "";
  open("chat", replace);
  loadSuggestions();
  if (key === "ai") openAi();
}
function clipCard(id) {
  const card = document.createElement("button"), image = document.createElement("img"), label = document.createElement("span");
  card.type = "button";
  card.className = "clip-card";
  card.setAttribute("aria-label", "重播影片 " + id);
  image.alt = "";
  image.onload = () => { const box = card.closest(".thread"); if (box) box.scrollTop = box.scrollHeight; };
  image.onerror = () => image.remove();
  image.src = `/covers/${id}.mp4`;
  label.textContent = "影片 " + id;
  card.append(image, label);
  card.onclick = () => {
    $("#replay-title").textContent = label.textContent;
    const clip = $("#replay video");
    clip.src = `/sfv/${id}.mp4`;
    $("#replay").showModal();
    clip.play().catch(() => {});
  };
  return card;
}
function renderChat() {
  const [name, initial] = people[relation], rows = talkWith(relation);
  $("#chat-title").textContent = name;
  $("#chat-avatar").textContent = initial;
  $("#tabs").hidden = relation === "ai";      // the AI as a contact has only its own chat
  for (const key of ["talk", "ai"]) {
    $("#" + key).hidden = tab !== key;
    $("#tab-" + key).setAttribute("aria-selected", String(tab === key));
  }
  $("#history").replaceChildren(...rows.flatMap((row, index) => {
    const bubble = document.createElement("p"), receipt = document.createElement("p");
    bubble.className = "bubble";
    bubble.textContent = row.motivation;
    receipt.className = "receipt";
    receipt.textContent = "已送出 ✓";
    return !row.video_id || row.video_id === rows[index - 1]?.video_id ? [bubble, receipt] : [clipCard(row.video_id), bubble, receipt];
  }));
  $("#preview").replaceChildren(...(shared && rows.at(-1)?.video_id !== shared ? [clipCard(shared)] : []));
  $("#empty").textContent = shared || rows.length ? "" : `和${name}說點什麼吧。想分享影片，就在看影片時按「分享」。`;
  suggestions.hidden = !shared;
  syncComposer();
  thread.scrollTop = thread.scrollHeight;
}
function syncComposer() {
  draft.disabled = Boolean(pending);
  $("#send").disabled = Boolean(pending) || !draft.value.trim();
  for (const button of suggestions.querySelectorAll("button")) button.disabled = Boolean(pending);
}
function selectTab(next) {
  if (tab === next) return;
  tab = next;
  renderChat();
  if (next === "ai") openAi();
}
$("#tab-talk").onclick = () => selectTab("talk");
$("#tab-ai").onclick = () => selectTab("ai");

async function loadSuggestions() {
  const mine = ++ticket, id = shared, toAi = relation === "ai", list = toAi ? aiSuggestions : suggestions;
  suggestions.replaceChildren();
  aiSuggestions.replaceChildren();
  if (!id) return;
  try {
    const response = await fetch(`/suggestions?video_id=${id}&recipient=${relation}`);
    if (!response.ok) throw new Error();
    const rows = await response.json();
    if (mine !== ticket) return;
    list.replaceChildren(...rows.map(row => {
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button";
      button.textContent = row.text;
      button.onclick = () => toAi ? askAi(row.text, row) : sendMessage(row.text, row);
      item.append(button);
      return item;
    }));
    syncComposer();
    thread.scrollTop = thread.scrollHeight;
    if (toAi) renderAi();
  } catch {
    if (mine === ticket && toAi) $("#ai-feedback").textContent = "建議的句子讀取失敗，可以自己輸入。";
    else if (mine === ticket && !pending) feedback.textContent = "建議的句子讀取失敗，可以自己輸入。";
  }
}

/* ---------- AI chat: one conversation per participant, the same from either friend ---------- */
function bubble(text, kind = "") {
  const element = document.createElement("p");
  element.className = `bubble ${kind}`.trim();
  element.textContent = text;
  return element;
}
function renderAi() {
  const sharing = unsentToAi();
  const card = row => row.recipient === "ai" && row.video_id ? [clipCard(row.video_id)] : [];
  $("#ai-history").replaceChildren(...ai.rows.flatMap(row => [...card(row), bubble(row.prompt), bubble(row.reply.replace(/\*\*(.+?)\*\*/g, "$1"), "reply")]),
    ...(ai.asking ? [...card(ai.asking), bubble(ai.asking.prompt), bubble(ai.asking.video_id && ai.asking.recipient === "ai" ? "正在看你分享的影片…" : "思考中…", "reply waiting")] : []));
  $("#ai-preview").replaceChildren(...(sharing && !ai.asking ? [clipCard(sharing)] : []));
  aiSuggestions.hidden = !sharing || Boolean(ai.asking);
  $("#ai-empty").textContent = ai.rows.length || ai.asking || sharing ? "" : "想問什麼都可以。這裡的對話不會傳給好友。";
  $("#ai-quota").textContent = ai.remaining === null ? "" : ai.remaining ? `今天還能問 ${ai.remaining} 次` : ai.site_full ? "今天大家的 AI 次數已經用完，明天再來。" : `今天的 ${ai.limit} 次已經用完，明天再來。`;
  syncAi();
  aiThread.scrollTop = aiThread.scrollHeight;
}
function syncAi() {
  aiDraft.disabled = Boolean(ai.asking) || ai.remaining === 0;
  $("#ai-send").disabled = aiDraft.disabled || !aiDraft.value.trim();
  for (const button of aiSuggestions.querySelectorAll("button")) button.disabled = aiDraft.disabled;
}
const unsentToAi = () => relation === "ai" && shared !== sharedWithAi ? shared : null;
async function loadAi() {
  const mine = ai;
  const found = await fetch("/ai/history?user_id=" + encodeURIComponent(userId)).then(response => { if (!response.ok) throw new Error(); return response.json(); });
  if (!mine.asking) Object.assign(mine, found);   // otherwise the answer on its way brings the new count
}
async function openAi() {
  if (shared && relation !== "ai") act("ai_chat_open", shared, relation);
  const mine = ai;
  renderAi();
  if (mine.asking) return;
  try {
    await loadAi();
    if (mine === ai) renderAi();
  } catch {
    if (mine === ai) $("#ai-feedback").textContent = "AI 對話讀取失敗，請確認伺服器仍在執行。";
  }
}
async function askAi(text, row = null) {
  const prompt = text.trim(), mine = ai, sharing = unsentToAi();
  if (!prompt || mine.asking || mine.remaining === 0) return;
  // To the AI as a contact a video goes along once; from a friend's AI tab the video is only noted in the records.
  const question = { prompt, video_id: relation === "ai" ? sharing : shared, recipient: relation,
    ...(sharing && { source: row ? "suggested" : "typed", suggestion_rank: row?.rank ?? null, goal_id: row?.goal_id ?? null, sentence_id: row?.sentence_id ?? null }) };
  mine.asking = question;
  if (!row) aiDraft.value = "";
  $("#ai-feedback").textContent = "";
  renderAi();
  let problem = "";
  try {
    const response = await fetch("/ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(75000),
      body: JSON.stringify({ event_id: newId(), user_id: userId, ...question }) });
    const body = await response.json();
    if (Number.isInteger(body.limit)) Object.assign(mine, { limit: body.limit, remaining: body.remaining, site_full: body.site_full });
    if (response.ok) {
      mine.rows.push({ ...question, reply: body.reply });
      if (sharing && sharing === shared) sharedWithAi = sharing;
    }
    else problem = { limit: "這則沒有送出。", not_ready: "AI 還沒設定好，請通知研究人員。", busy: "AI 現在太忙或額度用完了，這次不算次數，請晚點再試。" }[body.error] ?? "AI 沒有回覆，這次不算次數，請再試一次。";
  } catch {
    problem = "連線中斷，請再試一次。";
  }
  mine.asking = null;
  if (mine !== ai) return;             // the participant ID changed while waiting
  if (problem) { if (!row) aiDraft.value = prompt; $("#ai-feedback").textContent = problem; }
  renderAi();
}
aiDraft.oninput = syncAi;
aiDraft.onkeydown = event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("#ai-compose").requestSubmit(); }
};
$("#ai-compose").onsubmit = event => { event.preventDefault(); askAi(aiDraft.value); };

async function deliver() {
  const row = pending;
  feedback.textContent = "傳送中…";
  syncComposer();
  try {
    await post("/messages", row);
  } catch {
    const retry = document.createElement("button");
    feedback.textContent = "這則訊息還沒存好。請確認伺服器仍在執行。";
    retry.type = "button";
    retry.textContent = "重試";
    retry.onclick = deliver;
    feedback.append(retry);
    return false;
  }
  if (!messages.some(saved => saved.event_id === row.event_id)) messages.push(row);
  if (row.source === "typed") draft.value = "";
  sessionStorage.removeItem("pendingMessage");
  pending = null;
  feedback.textContent = "";
  if (screen === "chat") renderChat();
  return true;
}
function sendMessage(text, row = null) {
  if (pending || !text.trim()) return;
  if (row) suggestions.replaceChildren();     // one was chosen, so the three sentences go away
  pending = { event_id: newId(), user_id: userId, video_id: shared, motivation: text.trim(), source: row ? "suggested" : "typed",
    suggestion_rank: row?.rank ?? null, recipient: relation, goal_id: row?.goal_id ?? null, sentence_id: row?.sentence_id ?? null };
  sessionStorage.setItem("pendingMessage", JSON.stringify(pending));
  renderChat();
  deliver();
}
draft.oninput = syncComposer;
draft.onkeydown = event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("#compose").requestSubmit(); }
};
$("#compose").onsubmit = event => { event.preventDefault(); sendMessage(draft.value); };

// Keep the composer above the on-screen keyboard on iPhone, where the page itself does not shrink.
const view = window.visualViewport;
function fitKeyboard() {
  $("#chat").style.height = `${view.height}px`;
  $("#chat").style.top = `${view.offsetTop}px`;
  thread.scrollTop = thread.scrollHeight;
  aiThread.scrollTop = aiThread.scrollHeight;
}
view?.addEventListener("resize", fitKeyboard);
view?.addEventListener("scroll", fitKeyboard);

/* ---------- dialogs and participant ---------- */
for (const dialog of document.querySelectorAll("dialog")) {
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.onclose = () => {
    const clip = dialog.querySelector("video");
    if (clip) { clip.pause(); clip.removeAttribute("src"); clip.load(); }
    if (screen === "feed" && current >= 0) play();
  };
}
async function setParticipant(value) {
  userId = value;
  localStorage.setItem("participant", value);
  $("#participant").textContent = "ID " + (value.length > 14 ? value.slice(0, 8) + "…" : value);
  $("#participant").setAttribute("aria-label", "研究設定，目前用戶 ID " + value);
  messages = [];
  ai = emptyAi();
  aiDraft.value = $("#ai-feedback").textContent = "";
  syncMarks();
  try {
    const rows = await fetch("/history?user_id=" + encodeURIComponent(value)).then(response => { if (!response.ok) throw new Error(); return response.json(); });
    if (value === userId) messages = rows;
  } catch {
    status.textContent = "歷史紀錄讀取失敗，請確認伺服器仍在執行。";
  }
}
$("#participant").onclick = () => {
  player.pause();
  $("#user-id").value = userId;
  $("#clip-id").value = $("#clip-error").textContent = "";
  $("#settings").showModal();
};
$("#generate").onclick = () => { $("#user-id").value = newId(); };
$("#change-user").onsubmit = async event => {
  event.preventDefault();
  const changed = $("#user-id").value !== userId && !pending;
  if (changed) await setParticipant($("#user-id").value);
  $("#settings").close();
};
$("#go-clip").onsubmit = event => {
  event.preventDefault();
  const id = $("#clip-id").value.trim();
  if (!clips.includes(id)) { $("#clip-error").textContent = `找不到影片 ${id}。`; return; }
  if (id !== video()) {
    order.splice(current + 1, 0, id);
    feed.children[current].after(makeSlide(id));
    feed.scrollTop = (current + 1) * feed.clientHeight;
    settle();
  }
  $("#settings").close();
};

async function initialize() {
  history.replaceState({ screen: "feed" }, "");
  syncSound();
  if (pending && !await deliver()) status.textContent = "上次的訊息還沒存好，請到訊息裡按重試。";
  await setParticipant(userId);
  try {
    clips = (await fetch("/clips.json").then(response => { if (!response.ok) throw new Error(); return response.json(); })).map(name => name.slice(0, -4));
  } catch {
    status.textContent = "讀不到影片清單，請確認伺服器和影片資料夾。";
    return;
  }
  if (!clips.length) { status.textContent = "影片資料夾裡沒有「數字.mp4」的檔案。"; return; }
  extend();
  feed.scrollTop = 0;
  settle();
}
initialize();
