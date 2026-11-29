// Replay player. Loads the whole MP4 into this tab as soon as it opens (even in
// the background), so the replay keeps working after Twitch's signed link
// expires (about an hour). Playback starts the first time the tab is shown, at
// the last volume you used (30% the first time).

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

// --- Load the whole video into memory ----------------------------------------
// Not a download: it lives in this tab only and is gone when the tab closes.
// Until it's done, opening the tab streams from Twitch's link instead.

let blobUrl = null;
let expired = false;

(async () => {
  try {
    const res = await fetch(src);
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
    if (video.getAttribute("src")) switchToBlob(); // already streaming: swap in place
    setStatus("");
  } catch (e) {
    console.warn("[twitch-replay] couldn't load the replay into the tab", e);
    setStatus(expired ? "this replay's link has expired" : "");
  }
})();

function switchToBlob() {
  const t = video.currentTime;
  const playing = !video.paused;
  video.src = blobUrl;
  video.currentTime = t;
  if (playing) video.play().catch(() => {});
}

// Streaming from an expired link fails; say so instead of showing an empty player.
video.addEventListener("error", () => {
  if (video.currentSrc !== blobUrl) setStatus("this replay's link has expired");
});

// --- Download ----------------------------------------------------------------
// "downloads" is an optional permission, requested on first use. Once the video
// is loaded, Download saves that copy, so it works even after the link expired.

const downloadBtn = document.getElementById("download");
downloadBtn.addEventListener("click", async () => {
  try {
    if (!(await browser.permissions.request({ permissions: ["downloads"] }))) return;
    const stamp = new Date(at).toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
    await browser.downloads.download({ url: blobUrl || src, filename: `replay-${login || "twitch"}-${stamp}.mp4` });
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
  if (!video.getAttribute("src")) video.src = blobUrl || src;
  video.focus();
  video.play().catch(() => {}); // if Firefox blocks autoplay, the play button still works
}
document.addEventListener("visibilitychange", startWhenVisible);
startWhenVisible();

// Space/K play-pause, ←/→ seek 5s, M mute, when the video itself isn't focused.
document.addEventListener("keydown", (e) => {
  if (e.target === video || e.ctrlKey || e.altKey || e.metaKey) return;
  const k = e.key.toLowerCase();
  if (k === " " || k === "k") video.paused ? video.play() : video.pause();
  else if (k === "arrowleft") video.currentTime -= 5;
  else if (k === "arrowright") video.currentTime += 5;
  else if (k === "m") video.muted = !video.muted;
  else return;
  e.preventDefault();
});
