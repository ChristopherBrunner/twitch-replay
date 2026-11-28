// Twitch Clip Replay — open the raw MP4 the moment you start making a clip.
//
// Twitch's "Create clip" window (overlay or popped out to clips.twitch.tv/create)
// sends a `CreateRawMedia` GQL mutation, which renders a temporary video of the
// last part of the stream. The editor then polls `GetRawMedia` until the video
// is ready and the response carries its signed MP4 URL. No clip exists yet at
// this point; that only happens when you press "Save clip".
//
// Once a tab sends CreateRawMedia we read its GQL responses (passed through
// unchanged) for up to ARM_MS, open the first MP4 URL next to that tab, and
// pause the editor's own preview so the two don't play over each other.

const ARM_MS = 120_000;
const VIDEO_URL = /https?:\/\/[^"'\s\\]+?\.mp4(?:\?[^"'\s\\]*)?/i;

const armed = new Map(); // tabId -> expiry timestamp
const opened = new Set(); // video URLs (without query) already opened

browser.webRequest.onBeforeRequest.addListener(
  (req) => {
    if (req.method !== "POST" || req.tabId < 0) return;

    if (/"operationName"\s*:\s*"CreateRawMedia"/.test(bodyText(req.requestBody))) {
      armed.set(req.tabId, Date.now() + ARM_MS);
    } else if (!isArmed(req.tabId)) {
      return;
    }

    const filter = browser.webRequest.filterResponseData(req.requestId);
    const decoder = new TextDecoder();
    let body = "";
    filter.ondata = (e) => {
      body += decoder.decode(e.data, { stream: true });
      filter.write(e.data); // pass through unchanged
    };
    filter.onstop = () => {
      filter.close();
      const m = body.replace(/\\u0026/g, "&").replace(/\\\//g, "/").match(VIDEO_URL);
      if (m) openVideo(m[0], req.tabId);
    };
    filter.onerror = () => {};
  },
  { urls: ["*://gql.twitch.tv/gql*"] },
  ["blocking", "requestBody"]
);

function bodyText(requestBody) {
  const raw = requestBody?.raw;
  if (!raw) return "";
  const decoder = new TextDecoder();
  return raw.map((p) => (p.bytes ? decoder.decode(p.bytes) : "")).join("");
}

function isArmed(tabId) {
  const until = armed.get(tabId);
  if (!until) return false;
  if (Date.now() > until) {
    armed.delete(tabId);
    return false;
  }
  return true;
}

async function openVideo(url, sourceTabId) {
  const key = url.split("?")[0];
  if (opened.has(key)) return;
  opened.add(key);
  armed.delete(sourceTabId);

  pauseEditorPreview(sourceTabId);

  const opts = { url, active: true };
  try {
    const tab = await browser.tabs.get(sourceTabId);
    opts.windowId = tab.windowId;
    opts.index = tab.index + 1;
  } catch {}
  await browser.tabs.create(opts);
}

// Pause the editor's preview <video> in the Twitch tab, once: now if it's already
// playing, or as soon as it starts within the next few seconds. The live stream
// plays from a blob: URL (MSE), so it's left alone. Pressing play later works.
function pauseEditorPreview(tabId) {
  const code = `(() => {
    const isPreview = (v) => { const s = v.currentSrc || v.src || ""; return s && !s.startsWith("blob:"); };
    for (const v of document.querySelectorAll("video")) if (isPreview(v)) v.pause();
    const onPlay = (e) => { if (e.target instanceof HTMLVideoElement && isPreview(e.target)) e.target.pause(); };
    document.addEventListener("play", onPlay, true);
    setTimeout(() => document.removeEventListener("play", onPlay, true), 8000);
  })();`;
  browser.tabs.executeScript(tabId, { code, allFrames: true }).catch(() => {});
}
