const $ = selector => document.querySelector(selector);
const player = $("#player"), timeline = $("#timeline"), thread = $("#thread"), draft = $("#message"), feedback = $("#feedback"), status = $("#status");
const composer = $("#composer"), suggestions = $("#suggestions"), historyList = $("#history"), preview = $("#preview"), replay = $("#replay");
const replayPlayer = replay.querySelector("video");
const tabs = [...document.querySelectorAll("[data-relation]")];
const labels = { partner: "伴侶", family: "家人", friend: "朋友" };

let filenames = [];
let current = 0;
let sharing = false;                 // suggestions exist on screen only while this is true
let relation = sessionStorage.getItem("recipient") ?? "friend";
let messages = [];                   // everything this user has sent, read from the local database
let pending = JSON.parse(sessionStorage.getItem("pendingMessage") || "null");
let userId = pending?.user_id ?? sessionStorage.getItem("participant") ?? crypto.randomUUID();
let request = 0;
const marks = new Set();             // likes and saves in this tab: "user|video|kind"

const videoId = () => filenames[current]?.slice(0, -4);
const post = (path, body) => fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) })
  .then(response => { if (!response.ok) throw new Error(String(response.status)); });
const act = kind => post("/actions", { event_id: crypto.randomUUID(), user_id: userId, video_id: videoId(), kind, recipient: kind.startsWith("share") || kind === "recipient" ? relation : null })
  .catch(() => { status.textContent = "這次操作沒有記錄到，請確認伺服器仍在執行。"; });

/* ---------- player ---------- */
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
function syncTimeline() {
  timeline.value = player.currentTime;
  timeline.style.setProperty("--played", `${player.duration ? player.currentTime / player.duration * 100 : 0}%`);
  $("#elapsed").textContent = clock(player.currentTime);
}
player.onloadedmetadata = () => { timeline.max = player.duration; timeline.disabled = false; syncTimeline(); };
player.ontimeupdate = syncTimeline;
timeline.oninput = () => { player.currentTime = timeline.valueAsNumber; syncTimeline(); };
const toggle = () => player.paused ? player.play().catch(() => {}) : player.pause();
$("#toggle").onclick = player.onclick = toggle;
player.onplay = player.onpause = () => {
  $(".stage").classList.toggle("paused", player.paused);
  $("#toggle").setAttribute("aria-label", player.paused ? "播放" : "暫停");
};
player.onerror = () => { if (player.getAttribute("src")) status.textContent = `${filenames[current]} 無法播放，可能是瀏覽器不支援這個影片格式。`; };
$("#sound").onclick = () => { player.muted = !player.muted; syncSound(); };
function syncSound() {
  $("#sound").setAttribute("aria-pressed", String(!player.muted));
  $("#sound span").textContent = player.muted ? "靜音" : "聲音";
}

function showClip(index, play = false) {
  if (pending || !filenames[index]) return;
  closeShare(false);
  current = index;
  draft.value = "";
  status.textContent = feedback.textContent = "";
  player.poster = `/covers/${filenames[index]}`;
  player.src = `/sfv/${filenames[index]}`;
  timeline.disabled = true;
  timeline.max = 0;
  syncTimeline();
  $(".stage").classList.add("paused");
  $("#filename").value = videoId();
  $("#position").textContent = `影片 ${videoId()}`;
  for (const kind of ["like", "save"]) $("#" + kind).setAttribute("aria-pressed", String(marks.has(`${userId}|${videoId()}|${kind}`)));
  updateControls();
  if (play) player.play().catch(() => {});
}
$("#previous").onclick = () => showClip(current - 1, true);
$("#next").onclick = () => showClip(current + 1, true);
for (const kind of ["like", "save"]) {
  $("#" + kind).onclick = event => {
    const key = `${userId}|${videoId()}|${kind}`, on = !marks.has(key);
    on ? marks.add(key) : marks.delete(key);
    event.currentTarget.setAttribute("aria-pressed", String(on));
    act((on ? "" : "un") + kind);
  };
}
$("#clip-search").onsubmit = event => {
  event.preventDefault();
  const query = $("#filename").value.trim().replace(/\.mp4$/i, "");
  const index = filenames.indexOf(query + ".mp4");
  if (index < 0) {
    status.textContent = `找不到影片 ${query}。`;
    $("#filename").value = videoId();
  } else showClip(index, true);
};
document.addEventListener("keydown", event => {
  if (event.target.closest("input, textarea, button, dialog")) return;
  if (event.key === "ArrowDown") showClip(current + 1, true);
  else if (event.key === "ArrowUp") showClip(current - 1, true);
  else if (event.key === " ") toggle();
  else return;
  event.preventDefault();
});

/* ---------- share: the only way to open the sentences ---------- */
async function loadSuggestions() {
  const ticket = ++request, video = videoId();
  $("#choices-title").textContent = `傳給${labels[relation]}，點一句就送出`;
  suggestions.replaceChildren();
  try {
    const response = await fetch(`/suggestions?video_id=${video}&recipient=${relation}`);
    if (!response.ok) throw new Error();
    const rows = await response.json();
    if (ticket !== request || !sharing) return;
    suggestions.replaceChildren(...rows.map(row => {
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button";
      button.textContent = row.text;
      button.onclick = () => sendMessage(row.text, row);
      item.append(button);
      return item;
    }));
    updateControls();
  } catch {
    if (ticket === request) feedback.textContent = "推薦句讀取失敗，仍可自己寫一句送出。";
  }
  thread.scrollTop = thread.scrollHeight;
}
function openShare(log = true) {
  sharing = true;
  composer.hidden = false;
  $("#share").setAttribute("aria-expanded", "true");
  renderThread();
  if (log) act("share_open");
  return loadSuggestions();
}
function closeShare(log = true) {
  if (!sharing) return;
  if (log) act("share_close");
  sharing = false;
  request++;
  composer.hidden = true;
  suggestions.replaceChildren();
  $("#share").setAttribute("aria-expanded", "false");
  renderThread();
}
$("#share").onclick = () => sharing ? closeShare() : openShare();
for (const tab of tabs) {
  tab.onclick = () => {
    if (pending || relation === tab.dataset.relation) return;
    relation = tab.dataset.relation;
    sessionStorage.setItem("recipient", relation);
    feedback.textContent = "";
    renderThread();
    if (sharing) { act("recipient"); loadSuggestions(); }
  };
}

/* ---------- chat ---------- */
function clipCard(filename) {
  const card = document.createElement("button"), image = document.createElement("img"), label = document.createElement("span");
  card.type = "button";
  card.className = "clip-card";
  card.setAttribute("aria-label", "重播影片 " + filename.slice(0, -4));
  image.alt = "";
  image.loading = "lazy";
  image.src = `/covers/${filename}`;
  image.onerror = () => image.remove();
  label.textContent = "影片 " + filename.slice(0, -4);
  card.append(image, label);
  card.onclick = () => {
    player.pause();
    $("#replay-title").textContent = label.textContent;
    replayPlayer.src = `/sfv/${filename}`;
    replay.showModal();
    replayPlayer.play().catch(() => {});
  };
  return card;
}
$("#close-replay").onclick = () => replay.close();
replay.onclose = () => { replayPlayer.pause(); replayPlayer.removeAttribute("src"); replayPlayer.load(); };

function renderThread() {
  for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.relation === relation));
  // Rows collected before recipients existed have no recipient. They stay visible under friend.
  const shown = messages.filter(row => (row.recipient ?? "friend") === relation);
  historyList.replaceChildren(...shown.flatMap((row, index) => {
    const bubble = document.createElement("p"), receipt = document.createElement("p");
    bubble.className = "bubble";
    bubble.textContent = row.motivation;
    receipt.className = "receipt";
    receipt.textContent = "已送出 ✓";
    return row.video_id === shown[index - 1]?.video_id ? [bubble, receipt] : [clipCard(row.video_id + ".mp4"), bubble, receipt];
  }));
  preview.replaceChildren();
  if (sharing && shown.at(-1)?.video_id !== videoId()) preview.append(clipCard(filenames[current]));
  $("#empty").textContent = shown.length || sharing ? "" : `還沒有傳給${labels[relation]}的訊息。看到想分享的影片，按「分享」。`;
  thread.scrollTop = thread.scrollHeight;
}

function updateControls() {
  const locked = Boolean(pending), ready = filenames.length > 0;
  $("#participant").disabled = locked;
  $("#previous").disabled = locked || current === 0;
  $("#next").disabled = locked || current >= filenames.length - 1;
  for (const id of ["#filename", "#search-button", "#share", "#like", "#save"]) $(id).disabled = locked || !ready;
  for (const tab of tabs) tab.disabled = locked;
  draft.disabled = locked;
  $("#send").disabled = locked || !draft.value.trim();
  for (const button of suggestions.querySelectorAll("button")) button.disabled = locked;
}

async function deliver() {
  feedback.textContent = "傳送中…";
  updateControls();
  try {
    await post("/messages", pending);
  } catch {
    feedback.textContent = `影片 ${pending.video_id} 的訊息還沒確認存好，請確認伺服器和影片資料夾。`;
    const retry = document.createElement("button");
    retry.textContent = "重試";
    retry.onclick = deliver;
    feedback.append(retry);
    return;
  }
  if (!messages.some(row => row.event_id === pending.event_id)) messages.push(pending);
  if (pending.source === "typed") draft.value = "";
  sessionStorage.removeItem("pendingMessage");
  pending = null;
  feedback.textContent = "";
  renderThread();
  updateControls();
}
function sendMessage(text, row = null) {
  if (!sharing || pending || !text.trim()) return;
  pending = { event_id: crypto.randomUUID(), user_id: userId, video_id: videoId(), motivation: text.trim(), source: row ? "suggested" : "typed",
    suggestion_rank: row?.rank ?? null, recipient: relation, goal_id: row?.goal_id ?? null, sentence_id: row?.sentence_id ?? null };
  sessionStorage.setItem("pendingMessage", JSON.stringify(pending));
  deliver();
}
draft.oninput = updateControls;
draft.onkeydown = event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("#compose").requestSubmit(); }
};
$("#compose").onsubmit = event => { event.preventDefault(); sendMessage(draft.value); };

/* ---------- participant ---------- */
async function setParticipant(value) {
  userId = value;
  sessionStorage.setItem("participant", value);
  $("#participant").textContent = "ID " + (value.length > 18 ? value.slice(0, 8) + "…" : value);
  $("#participant").title = "更換用戶 ID，目前是 " + value;
  messages = [];
  renderThread();
  try {
    const rows = await fetch("/history?user_id=" + encodeURIComponent(value)).then(response => { if (!response.ok) throw new Error(); return response.json(); });
    if (value === userId) messages = rows;
  } catch {
    feedback.textContent = "歷史紀錄讀取失敗，請確認伺服器仍在執行。";
  }
  renderThread();
}
$("#participant").onclick = () => { $("#user-id").value = userId; $("#identity").showModal(); $("#user-id").select(); };
$("#generate").onclick = () => { $("#user-id").value = crypto.randomUUID(); };
$("#cancel").onclick = () => $("#identity").close();
$("#change-user").onsubmit = async event => {
  event.preventDefault();
  $("#identity").close();
  if ($("#user-id").value === userId) return;
  closeShare(false);
  await setParticipant($("#user-id").value);
  showClip(current);
};

async function initialize() {
  syncSound();
  await setParticipant(userId);
  try {
    filenames = await fetch("/clips.json").then(response => { if (!response.ok) throw new Error(); return response.json(); });
  } catch {
    status.textContent = "讀不到影片清單，請確認伺服器和影片資料夾。";
    return;
  }
  if (!filenames.length) { status.textContent = "影片資料夾裡沒有「數字.mp4」的檔案。"; return; }
  const retry = pending;
  pending = null;
  showClip(retry ? Math.max(0, filenames.indexOf(retry.video_id + ".mp4")) : 0);
  if (retry) {                       // a message was interrupted by a reload: finish it with the same event ID
    relation = retry.recipient;
    await openShare(false);
    pending = retry;
    deliver();
  }
}
initialize();
