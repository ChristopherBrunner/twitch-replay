// Twitch Clip Replay — open the raw MP4 of the last ~90s of a stream.
//
// Twitch's "Create clip" window (overlay or popped out to clips.twitch.tv/create)
// sends a `CreateRawMedia` GQL mutation, which renders a temporary video of the
// last part of the stream. The editor then polls `GetRawMedia` until the video
// is ready and the response carries its signed MP4 URL.
//
// Two ways in:
//  1. Replay button / "R" (content.js): sends CreateRawMedia + polls GetRawMedia
//     itself, without opening Twitch's clip window. It needs the page's GQL
//     headers, which we capture here, plus the two request templates (built
//     into content.js; any newer ones the page sends are captured here too).
//  2. Twitch's own clip window: once a tab sends CreateRawMedia we read its GQL
//     responses (passed through unchanged) for up to ARM_MS, open the first MP4
//     URL, and pause the editor's preview so the two don't play over each other.
//
// Either way the video opens in player.html in a background tab.

const ARM_MS = 120_000;
const VIDEO_URL = /https?:\/\/[^"'\s\\]+?\.mp4(?:\?[^"'\s\\]*)?/i;
const TEMPLATE_OPS = ["CreateRawMedia", "GetRawMedia"];
const KEEP_HEADERS = /^(authorization|client-id|client-integrity|client-session-id|client-version|x-device-id|accept-language)$/i;

const armed = new Map(); // tabId -> expiry timestamp (clip window flow)
const replaying = new Set(); // tabIds where content.js is running a replay
const opened = new Set(); // video URLs (without query) already opened
let gqlHeaders = {}; // latest headers Twitch's page sent to GQL
let templates = {}; // operationName -> the op object Twitch's page sent

browser.storage.local.get("templates").then((s) => {
  templates = { ...(s.templates || {}), ...templates };
});

// --- Watch the page's GQL traffic -------------------------------------------

browser.webRequest.onBeforeSendHeaders.addListener(
  (req) => {
    if (req.tabId < 0) return;
    for (const { name, value } of req.requestHeaders) {
      if (KEEP_HEADERS.test(name)) gqlHeaders[name.toLowerCase()] = value;
    }
  },
  { urls: ["*://gql.twitch.tv/gql*"] },
  ["requestHeaders"]
);

browser.webRequest.onBeforeRequest.addListener(
  (req) => {
    if (req.method !== "POST" || req.tabId < 0) return;
    if (replaying.has(req.tabId)) return; // content.js handles its own replay
    const ops = parseOps(bodyText(req.requestBody));
    learnTemplates(ops);

    if (ops.some((op) => op.operationName === "CreateRawMedia")) {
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
      if (m) {
        armed.delete(req.tabId);
        pauseEditorPreview(req.tabId);
        openVideo(m[0], req.tabId);
      }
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

function parseOps(text) {
  try {
    const json = JSON.parse(text);
    return (Array.isArray(json) ? json : [json]).filter((op) => op && typeof op === "object");
  } catch {
    return [];
  }
}

function learnTemplates(ops) {
  let changed = false;
  for (const op of ops) {
    if (!TEMPLATE_OPS.includes(op.operationName)) continue;
    if (JSON.stringify(templates[op.operationName]) === JSON.stringify(op)) continue;
    templates[op.operationName] = op;
    changed = true;
  }
  if (changed) browser.storage.local.set({ templates });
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

// --- Messages from content.js -----------------------------------------------

browser.runtime.onMessage.addListener((msg, sender) => {
  const tabId = sender.tab?.id;
  if (tabId == null) return;
  switch (msg.type) {
    case "replay-start":
      replaying.add(tabId);
      return Promise.resolve({ headers: gqlHeaders, templates });
    case "replay-end":
      replaying.delete(tabId);
      return;
    case "open":
      return openVideo(msg.url, tabId, msg.login);
  }
});

// --- Open -------------------------------------------------------------------

async function openVideo(url, sourceTabId, login) {
  const key = url.split("?")[0];
  if (opened.has(key)) return;
  opened.add(key);

  const params = new URLSearchParams({ src: url, at: String(Date.now()) });
  const opts = { active: false };
  try {
    const tab = await browser.tabs.get(sourceTabId);
    opts.windowId = tab.windowId;
    opts.index = tab.index + 1;
    login ||= new URL(tab.url).pathname.split("/")[1] || "";
  } catch {}
  if (login) params.set("login", login);
  opts.url = browser.runtime.getURL("player.html") + "?" + params;
  await browser.tabs.create(opts);
}

// Pause the clip editor's preview <video> in the Twitch tab, once: now if it's
// already playing, or as soon as it starts within the next few seconds. The live
// stream plays from a blob: URL (MSE), so it's left alone.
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
