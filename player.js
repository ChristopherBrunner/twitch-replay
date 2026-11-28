// Replay player: plays the raw MP4 once the tab is first shown, at the last
// volume you used (30% the first time).

const DEFAULT_VOLUME = 0.3;

const params = new URLSearchParams(location.search);
const src = params.get("src");
const login = params.get("login");
const at = Number(params.get("at")) || Date.now();

const video = document.querySelector("video");
const time = new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
document.title = login ? `Replay · ${login} · ${time}` : `Replay · ${time}`;
document.getElementById("title").textContent = login || "Replay";
document.getElementById("when").textContent = time;
document.getElementById("raw").href = src;
video.src = src;

// Download: "downloads" is an optional permission, requested on first use. The
// signed URL expires after about an hour, so download soon if you want to keep it.
const downloadBtn = document.getElementById("download");
downloadBtn.addEventListener("click", async () => {
  try {
    if (!(await browser.permissions.request({ permissions: ["downloads"] }))) return;
    const stamp = new Date(at).toISOString().slice(0, 16).replace("T", "_").replace(":", "-");
    await browser.downloads.download({ url: src, filename: `replay-${login || "twitch"}-${stamp}.mp4` });
  } catch (e) {
    console.warn("[twitch-replay] download failed", e);
    downloadBtn.textContent = "Download failed";
  }
});

// Remember the volume, saved once you stop dragging the slider.
let saveTimer;
const ready = browser.storage.local.get("volume").then(({ volume }) => {
  video.volume = typeof volume === "number" ? volume : DEFAULT_VOLUME;
  video.addEventListener("volumechange", () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => browser.storage.local.set({ volume: video.volume }), 300);
  });
});

// Twitch's signed link expires after about an hour; say so instead of showing
// an empty player.
video.addEventListener("error", () => {
  document.getElementById("when").textContent = `${time} · this replay's link has expired`;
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

// Space/K play-pause, ←/→ seek 5s, M mute — when the video itself isn't focused.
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
