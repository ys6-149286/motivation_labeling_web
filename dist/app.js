const player = document.querySelector("#player");
const cover = document.querySelector("#cover");
const caption = document.querySelector("#caption");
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
  currentIndex = index;
  const filename = filenames[index];
  const messages = suggestionsByFilename.get(filename) ?? defaultSuggestions;
  const poster = usingSfv
    ? `/covers/${filename}`
    : `media/${filename.replace(/\.mp4$/, ".jpg")}`;

  player.pause();
  player.poster = poster;
  player.src = usingSfv ? `/sfv/${filename}` : `media/${filename}`;
  timeline.disabled = true;
  timeline.max = 0;
  syncTimeline();
  cover.hidden = false;
  cover.src = poster;
  cover.alt = `Still image from ${filename}`;
  caption.textContent = filename;
  position.textContent = `${index + 1} / ${filenames.length}`;
  previous.disabled = index === 0;
  next.disabled = index === filenames.length - 1;
  if (usingSfv) status.textContent = "";

  suggestions.replaceChildren(...messages.map((message) => {
    const item = document.createElement("li");
    item.textContent = message;
    return item;
  }));

  if (play) {
    // Manual playback remains available if the browser rejects scripted playback.
    player.play().catch(() => {});
  }
}

previous.addEventListener("click", () => showClip(currentIndex - 1, true));
next.addEventListener("click", () => showClip(currentIndex + 1, true));
cover.addEventListener("error", () => { cover.hidden = true; });

search.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = filenameInput.value.trim().toLowerCase();
  const filename = /^\d+$/.test(query) ? `${query}.mp4` : query;
  const index = filenames.indexOf(filename);

  if (index === -1) {
    status.textContent = "Video not found. Enter a filename like 120.mp4.";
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

  filenameInput.disabled = false;
  searchButton.disabled = false;
  showClip(0);
}

initialize();
