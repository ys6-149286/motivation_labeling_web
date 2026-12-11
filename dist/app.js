const player = document.querySelector("#player");
const preview = document.querySelector("#preview");
const replay = document.querySelector("#replay");
const replayPlayer = replay.querySelector("video");
const sessionThreads = new Map();

function clipCard(filename) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = "clip-card";
  card.setAttribute("aria-label", "Replay " + filename);
  const image = document.createElement("img");
  image.className = "chat-cover";
  image.alt = "";
  image.loading = "lazy";
  image.src = posterUrl(filename);
  image.onerror = () => { image.hidden = true; };
  const label = document.createElement("span");
  label.className = "clip-caption";
  label.textContent = "▶ " + filename;
  card.append(image, label);
  card.onclick = () => {
    player.pause();
    document.querySelector("#replay-title").textContent = filename;
    replayPlayer.src = videoUrl(filename);
    replay.showModal();
    replayPlayer.play().catch(() => {});
  };
  return card;
}

document.querySelector("#close-replay").onclick = () => replay.close();
replay.onclose = () => {
  replayPlayer.pause();
  replayPlayer.removeAttribute("src");
  replayPlayer.load();
};

function posterUrl(filename) {
  return usingSfv ? `/covers/${filename}` : `media/${filename.replace(/\.mp4$/, ".jpg")}`;
}

function videoUrl(filename) {
  return usingSfv ? `/sfv/${filename}` : `media/${filename}`;
}
const position = document.querySelector("#position");
const suggestions = document.querySelector("#suggestions");
const previous = document.querySelector("#previous");
const next = document.querySelector("#next");

const timeline = document.querySelector("#timeline");
const elapsed = document.querySelector("#elapsed");

function syncTimeline() {
  const seconds = Math.floor(player.currentTime);
  const minutes = Math.floor(seconds / 60);
  const time = `${minutes}:${String(seconds % 60).padStart(2, "0")}`;

  timeline.value = player.currentTime;
  elapsed.textContent = time;
  timeline.setAttribute("aria-valuetext", time);
}

player.addEventListener("loadedmetadata", () => {
  timeline.max = player.duration;
  timeline.disabled = false;
  syncTimeline();
});
player.addEventListener("timeupdate", syncTimeline);
timeline.addEventListener("input", () => {
  player.currentTime = timeline.valueAsNumber;
  syncTimeline();
});

const search = document.querySelector("#clip-search");
const filenameInput = document.querySelector("#filename");
const searchButton = document.querySelector("#search-button");
const status = document.querySelector("#search-status");
const suggestionsByFilename = new Map(clips.map(({ id, suggestions }) => [`${id}.mp4`, suggestions]));
const defaultSuggestions = [
  "This made me think of you.",
  "What do you think?",
  "I thought you'd enjoy this.",
];

let filenames = [];
let currentIndex = 0;
let usingSfv = false;

function showClip(index, play = false) {
  if (pending) return;
  currentIndex = index;
  draft.value = "";
  feedback.textContent = "";
  if (!usingSfv) feedback.textContent = "Start the local server to record messages.";
  const filename = filenames[index];
  const messages = suggestionsByFilename.get(filename) ?? defaultSuggestions;
  player.pause();
  player.poster = posterUrl(filename);
  player.src = videoUrl(filename);
  timeline.disabled = true;
  timeline.max = 0;
  syncTimeline();
  updatePreview(filename);
  const videoId = filename.slice(0, -4);
  filenameInput.value = videoId;
  position.textContent = `ID ${videoId}`;
  position.title = `${filenames.length} videos available`;
  if (usingSfv) status.textContent = "";

  suggestions.replaceChildren(...messages.map((message, rank) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = message;
    button.addEventListener("click", () => sendMessage(message, rank + 1));
    item.append(button);
    return item;
  }));

  updateControls();
  if (play) {
    // Manual playback remains available if the browser rejects scripted playback.
    player.play().catch(() => {});
  }
}

previous.addEventListener("click", () => showClip(currentIndex - 1, true));
next.addEventListener("click", () => showClip(currentIndex + 1, true));


search.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = filenameInput.value.trim().toLowerCase();
  const filename = /^\d+$/.test(query) ? `${query}.mp4` : query;
  const index = filenames.indexOf(filename);

  if (index === -1) {
    const current = filenames[currentIndex];
    status.textContent = `“${query}” was not found. Still showing ${current}.`;
    filenameInput.value = current.slice(0, -4);
    filenameInput.select();
    return;
  }

  showClip(index, true);
});

async function initialize() {
  try {
    if (location.protocol === "file:") throw new Error("Local server required");
    const response = await fetch("/clips.json");
    if (!response.ok) throw new Error("SFV unavailable");
    filenames = await response.json();
    usingSfv = true;
  } catch {
    filenames = [...suggestionsByFilename.keys()];
    showClip(0);
    status.textContent = "Open the local server to search the full SFV folder.";
    return;
  }

  if (!filenames.length) {
    status.textContent = "No numbered MP4 files found in SFV.";
    return;
  }

  const restored = pending ? filenames.indexOf(pending.video_id + ".mp4") : 0;
  const retry = pending;
  pending = null;
  showClip(Math.max(0, restored));
  if (retry) {
    pending = retry;
    showRetry();
  }
}


const participant = document.querySelector("#participant");
const identity = document.querySelector("#identity");
const userInput = document.querySelector("#user-id");
const draft = document.querySelector("#message");
const compose = document.querySelector("#compose");
const send = document.querySelector("#send");
const historyList = document.querySelector("#history");
const feedback = document.querySelector("#feedback");
const thread = document.querySelector("#thread");
let pending = JSON.parse(sessionStorage.getItem("pendingMessage") || "null");
let userId = pending?.user_id ?? sessionStorage.getItem("participant") ?? crypto.randomUUID();

function appendEvent(event, previousEvent) {
  if (event.filename !== previousEvent?.filename) historyList.append(clipCard(event.filename));
  const bubble = document.createElement("p");
  bubble.className = "bubble";
  bubble.textContent = event.motivation;
  const receipt = document.createElement("p");
  receipt.className = "receipt";
  receipt.textContent = "Sent ✓";
  historyList.append(bubble, receipt);
}

function updatePreview(filename) {
  const latest = sessionThreads.get(userId)?.at(-1);
  preview.replaceChildren();
  if (latest?.filename !== filename) preview.append(clipCard(filename));
  thread.scrollTop = thread.scrollHeight;
}

function setParticipant(value) {
  userId = value;
  if (!sessionThreads.has(value)) {
    sessionThreads.set(value, JSON.parse(sessionStorage.getItem("chat:" + value) || "[]"));
  }
  historyList.replaceChildren();
  const events = sessionThreads.get(value);
  events.forEach((event, index) => appendEvent(event, events[index - 1]));
  sessionStorage.setItem("participant", value);
  const label = value.length > 18 ? value.slice(0, 8) + "…" : value;
  participant.textContent = "ID · " + label + "  ⌄";
  participant.title = "Change participant · " + value;
}

setParticipant(userId);
participant.addEventListener("click", () => {
  userInput.value = userId;
  identity.showModal();
  userInput.select();
});
document.querySelector("#generate").onclick = () => { userInput.value = crypto.randomUUID(); };
document.querySelector("#cancel").onclick = () => identity.close();
document.querySelector("#change-user").onsubmit = event => {
  event.preventDefault();
  if (userInput.value !== userId) {
    setParticipant(userInput.value);
    if (filenames.length) showClip(currentIndex);
  }
  identity.close();
};

function updateControls() {
  const locked = Boolean(pending);
  participant.disabled = locked;
  previous.disabled = locked || currentIndex === 0;
  next.disabled = locked || currentIndex >= filenames.length - 1;
  filenameInput.disabled = searchButton.disabled = locked || !usingSfv;
  draft.disabled = locked || !usingSfv;
  send.disabled = draft.disabled || !draft.value.trim();
  for (const button of suggestions.querySelectorAll("button")) {
    button.disabled = draft.disabled;
  }
}

function showRetry() {
  feedback.textContent = "Delivery unconfirmed for " + pending.video_id + ".mp4. Check the server and video folder. ";
  const retry = document.createElement("button");
  retry.textContent = "Retry";
  retry.onclick = deliver;
  feedback.append(retry);
  updateControls();
}

async function deliver() {
  feedback.textContent = "Sending…";
  updateControls();
  try {
    const response = await fetch("/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(pending),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("Save failed");
  } catch {
    showRetry();
    return;
  }

  const events = sessionThreads.get(userId);
  if (!events.some(event => event.event_id === pending.event_id)) {
    const event = { event_id: pending.event_id, filename: pending.video_id + ".mp4", motivation: pending.motivation };
    appendEvent(event, events.at(-1));
    events.push(event);
    try {
      sessionStorage.setItem("chat:" + userId, JSON.stringify(events));
    } catch {
      // The current page keeps its history if browser storage is full.
    }
  }
  updatePreview(filenames[currentIndex]);
  if (pending.source === "typed") draft.value = "";
  sessionStorage.removeItem("pendingMessage");
  pending = null;
  feedback.textContent = "";
  updateControls();
}

function sendMessage(text, rank = null) {
  if (!usingSfv || pending || !text.trim()) return;
  pending = {
    event_id: crypto.randomUUID(),
    user_id: userId,
    video_id: filenames[currentIndex].slice(0, -4),
    motivation: text.trim(),
    source: rank === null ? "typed" : "suggested",
    suggestion_rank: rank,
  };
  sessionStorage.setItem("pendingMessage", JSON.stringify(pending));
  deliver();
}

draft.addEventListener("input", updateControls);
draft.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    compose.requestSubmit();
  }
});
compose.onsubmit = event => {
  event.preventDefault();
  sendMessage(draft.value);
};

initialize();
