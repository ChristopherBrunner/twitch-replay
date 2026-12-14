// Replay player. Streams from Twitch's link right away, like a normal video, so
// it's buffered and starts instantly. Alongside, it loads a full copy into this
// tab and switches to it when you won't notice, so the replay keeps working
// after the link expires (about an hour). Playback starts the first time the
// tab is shown, at the last volume you used (30% the first time).

const DEFAULT_VOLUME = 0.3;

const params = new URLSearchParams(location.search);
const src = params.get("src");
const login = params.get("login");
const at = Number(params.get("at")) || Date.now();

const video = document.querySelector("video");
const statusEl = document.getElementById("when");
const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const setStatus = (text) => (statusEl.textContent = text ? `${time} · ${text}` : time);
document.title = login ? `Replay · ${login} · ${time}` : `Replay · ${time}`;
document.getElementById("title").textContent = login || "Replay";
document.getElementById("raw").href = src;
setStatus("");
video.src = src;

// --- Keep a full copy in memory -----------------------------------------------
// Not a download: it lives in this tab only and is gone when the tab closes.
// Low priority, so it doesn't slow down the buffering of what you're watching.

let blobUrl = null;
let expired = false;

(async () => {
  try {
    const res = await fetch(src, { priority: "low" });
    if (!res.ok) {
      expired = res.status === 403;
      throw new Error(`HTTP ${res.status}`);
    }
    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    let shown = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      const text = total ? `loading ${Math.floor((got / total) * 100)}%` : `loading ${Math.round(got / 1e6)} MB`;
      if (text !== shown) setStatus((shown = text));
    }
    blobUrl = URL.createObjectURL(new Blob(chunks, { type: "video/mp4" }));
    setStatus("");
    switchWhenIdle();
  } catch (e) {
    console.warn("[twitch-replay] couldn't keep a copy of the replay", e);
    setStatus(expired ? "this replay's link has expired" : "streaming only, couldn't keep a copy");
  }
})();

// Switch to the copy only while nothing is playing (not started yet, paused,
// ended), so playback never stutters.
function switchWhenIdle() {
  if (blobUrl && video.currentSrc !== blobUrl && (video.paused || video.ended)) switchToBlob(false);
}
video.addEventListener("pause", switchWhenIdle);

function switchToBlob(play) {
  const { currentTime, playbackRate } = video;
  video.src = blobUrl; // resets both
  video.currentTime = currentTime;
  video.playbackRate = playbackRate;
  if (play) video.play().catch(() => {});
}

// Streaming fails once the link has expired: carry on from the copy if there is
// one, otherwise say so instead of showing an empty player.
video.addEventListener("error", () => {
  if (video.currentSrc === blobUrl) return;
  if (blobUrl) switchToBlob(true);
  else setStatus("this replay's link has expired");
});

// --- Download ----------------------------------------------------------------
// "downloads" is an optional permission, requested on first use. Once the video
// is loaded, Download saves that copy, so it works even after the link expired.

const downloadBtn = document.getElementById("download");
downloadBtn.addEventListener("click", async () => {
  try {
    if (!(await browser.permissions.request({ permissions: ["downloads"] }))) return;
    const stamp = new Date(at).toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
    await browser.downloads.download({
      url: blobUrl || src,
      filename: `replay-${login || "twitch"}-${stamp}.mp4`,
      incognito: browser.extension.inIncognitoContext, // keep private-window downloads private
    });
  } catch (e) {
    console.warn("[twitch-replay] download failed", e);
    downloadBtn.textContent = "Download failed";
  }
});

// --- Volume and playback -----------------------------------------------------

// Remember the volume, saved once you stop dragging the slider.
let saveTimer;
const ready = browser.storage.local.get("volume").then(({ volume }) => {
  video.volume = typeof volume === "number" ? volume : DEFAULT_VOLUME;
  video.addEventListener("volumechange", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => browser.storage.local.set({ volume: video.volume }), 300);
  });
});

let started = false;
async function startWhenVisible() {
  if (started || document.visibilityState !== "visible") return;
  started = true;
  await ready;
  video.focus();
  video.play().catch(() => {}); // if Firefox blocks autoplay, the play button still works
}
document.addEventListener("visibilitychange", startWhenVisible);
startWhenVisible();

// Every replay starts at normal speed.
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];
const speedBtns = SPEEDS.map((speed) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = `${speed}×`;
  btn.addEventListener("click", () => (video.playbackRate = speed));
  return btn;
});
document.getElementById("speed").append(...speedBtns);

// Also catches speed changes from Firefox's right-click menu.
function showSpeed() {
  speedBtns.forEach((btn, i) => btn.setAttribute("aria-pressed", SPEEDS[i] === video.playbackRate));
}
video.addEventListener("ratechange", showSpeed);
showSpeed();

function stepSpeed(faster) {
  const now = video.playbackRate;
  const next = faster ? SPEEDS.find((s) => s > now) : SPEEDS.findLast((s) => s < now);
  if (next) video.playbackRate = next;
}

// </> change the speed. Space/K play-pause, ←/→ seek 5s, M mute, when the video
// itself isn't focused.
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key === "<" || e.key === ">") {
    stepSpeed(e.key === ">");
    e.preventDefault();
    return;
  }
  if (e.target === video) return;
  const k = e.key.toLowerCase();
  if (k === " " || k === "k") video.paused ? video.play() : video.pause();
  else if (k === "arrowleft") video.currentTime -= 5;
  else if (k === "arrowright") video.currentTime += 5;
  else if (k === "m") video.muted = !video.muted;
  else return;
  e.preventDefault();
});
