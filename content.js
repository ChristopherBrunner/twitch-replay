// Twitch Clip Replay — Replay button next to the clip button, plus the "R" key.
//
// Sends Twitch's CreateRawMedia mutation from this page (same origin and headers
// Twitch's own clip window would use), polls GetRawMedia until the video is
// ready, and has background.js open it in a background tab. The stream keeps
// playing and Twitch's clip window never opens.

const POLL_MS = 1000;
const POLL_TRIES = 60; // ~60s for Twitch to render the video
const LATENCY_S = 4; // the player runs a few seconds behind the broadcast
const BUTTON_ID = "clip-replay-button";
const RESERVED = new Set([
  "directory", "videos", "settings", "subscriptions", "inventory", "wallet",
  "drops", "search", "downloads", "jobs", "p", "friends", "messages", "turbo", "prime",
]);
// Twitch's own persisted queries, as its web app sends them. background.js
// keeps whatever it last saw the page send, which wins over these if Twitch
// changes a hash.
const persisted = (operationName, sha256Hash, variables) => ({
  operationName,
  variables,
  extensions: { persistedQuery: { version: 1, sha256Hash } },
});
const DEFAULT_TEMPLATES = {
  CreateRawMedia: persisted("CreateRawMedia", "19cbfe94f0aff2e1338fd8ee472d90c8d334e17a84ebe8b06dcb236bd9394dfd", {
    input: { vodID: null, broadcastID: "", offsetSeconds: 0 },
  }),
  GetRawMedia: persisted("GetRawMedia", "a702cc4a4701f0e32fd666630ca707806dc502103f5810323c3ab32d98179fac", { id: "" }),
};
const useLive = (login) =>
  persisted("UseLive", "639d5f11bfb8bf3053b424d9ef650d04c4ebb7d94711d644afb08fe9a0fad5d9", { channelLogin: login });
const STREAM_QUERY = "query($login: String!) { user(login: $login) { id stream { id createdAt } } }";
// A rewind arrow around a play triangle, in the label color like Twitch's icons.
const REPLAY_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>' +
  '<path d="M10.2 10v6l5-3z"/></svg>';

let busy = false;

function channelLogin() {
  const m = location.pathname.match(/^\/([A-Za-z0-9_]{2,25})\/?$/);
  return m && !RESERVED.has(m[1].toLowerCase()) ? m[1].toLowerCase() : null;
}

// --- "R" shortcut -----------------------------------------------------------

window.addEventListener(
  "keydown",
  (e) => {
    if (e.key !== "r" && e.key !== "R") return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
    const t = e.target;
    if (
      t instanceof HTMLElement &&
      (t.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) ||
        t.closest('[contenteditable="true"], [role="textbox"]'))
    ) return; // typing in chat etc.
    if (!channelLogin()) return;
    e.preventDefault();
    e.stopPropagation();
    replay();
  },
  true
);

// --- Button next to the clip button -----------------------------------------

// Our own pill, placed in front of Twitch's clip button. Its look (background,
// height, corners, font) is copied from the clip pill on every pass, since
// Twitch only finishes styling that button a moment after it appears.
function injectButton() {
  const clip = findClipButton();
  if (!clip) return;

  // The clip button's control-bar item: climb its single-child wrappers.
  let item = clip;
  while (item.parentElement && item.parentElement.children.length === 1) item = item.parentElement;

  let btn = document.getElementById(BUTTON_ID);
  if (!btn) btn = createButton();
  if (btn.nextElementSibling !== item) item.before(btn);
  if (!clip.matches(":hover")) matchClipStyle(btn, clip);
}

function createButton() {
  const btn = document.createElement("button");
  btn.id = BUTTON_ID;
  btn.type = "button";
  btn.title = "Replay the last ~90 seconds (R)";
  btn.setAttribute("aria-label", "Replay the last ~90 seconds (R)");
  Object.assign(btn.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    flexShrink: "0",
    margin: "0 6px 0 0",
    padding: "0 10px 0 6px",
    border: "none",
    borderRadius: "9999px",
    height: "30px",
    background: "rgba(255, 255, 255, 0.15)",
    color: "#efeff1",
    font: "600 13px/1 Inter, Roobert, Helvetica, Arial, sans-serif",
    cursor: "pointer",
    transition: "filter 0.1s",
  });
  const icon = new DOMParser().parseFromString(REPLAY_ICON, "image/svg+xml").documentElement;
  btn.append(document.importNode(icon, true), document.createTextNode("Replay"));
  btn.addEventListener("mouseenter", () => (btn.style.filter = "brightness(1.35)"));
  btn.addEventListener("mouseleave", () => (btn.style.filter = ""));
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    replay();
  });
  return btn;
}

function matchClipStyle(btn, clip) {
  const cs = getComputedStyle(clip);
  if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor)) btn.style.background = cs.backgroundColor;
  if (parseFloat(cs.height) >= 20) btn.style.height = cs.height;
  if (cs.borderRadius !== "0px") btn.style.borderRadius = cs.borderRadius;
  const label = clip.querySelector('[data-a-target="tw-core-button-label-text"]') || clip;
  const ls = getComputedStyle(label);
  btn.style.color = ls.color;
  btn.style.fontFamily = ls.fontFamily;
  btn.style.fontSize = ls.fontSize;
  btn.style.fontWeight = ls.fontWeight;
}

// The clip button's label is localized ("Clip (Alt+X)", "Clip erstellen (Alt+X)"),
// but the shortcut in it isn't.
function findClipButton() {
  return document.querySelector(
    '[data-a-target="player-clip-button"], button[aria-label*="Alt+X" i], button[title*="Alt+X" i]'
  );
}

let scheduled = false;
new MutationObserver(() => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    injectButton();
  });
}).observe(document.documentElement, { childList: true, subtree: true });

// --- Replay -----------------------------------------------------------------

async function replay() {
  const login = channelLogin();
  if (!login) return;
  if (busy) return toast("Replay is already on its way…");
  busy = true;
  toast("Preparing replay…", 0);
  try {
    const reply = await browser.runtime.sendMessage({ type: "replay-start" });
    const headers = reply.headers;
    const templates = { ...DEFAULT_TEMPLATES, ...reply.templates };

    const user = await streamInfo(login, headers);
    if (!user?.stream) throw new Error(`${login} isn't live`);
    const offset = Math.max(0, Math.floor((Date.now() - Date.parse(user.stream.createdAt)) / 1000) - LATENCY_S);

    const createOp = fill(templates.CreateRawMedia, {
      broadcastid: user.stream.id,
      broadcasterid: user.id,
      channelid: user.id,
      broadcasterlogin: login,
      channellogin: login,
      offsetseconds: offset,
    });
    const created = await gql(createOp, headers);
    const payload = created?.data?.createRawMedia;
    const id = payload?.rawMedia?.id;
    if (!id) {
      throw new Error(payload?.error?.code || created?.errors?.[0]?.message || "Twitch didn't start the replay");
    }

    for (let i = 0; i < POLL_TRIES; i++) {
      await sleep(POLL_MS);
      const reply = await gql(fill(templates.GetRawMedia, { id, rawmediaid: id }), headers);
      const media = reply?.data?.rawMedia;
      if (media?.status === "FAILED") throw new Error("Twitch failed to render the replay");
      const url = bestUrl(media);
      if (url) {
        await browser.runtime.sendMessage({ type: "open", url, login });
        toast("Replay opened in a background tab");
        return;
      }
    }
    throw new Error("Twitch took too long to render the replay");
  } catch (e) {
    console.warn("[clip-replay]", e);
    toast(`Replay failed: ${e.message}`, 6000);
  } finally {
    busy = false;
    browser.runtime.sendMessage({ type: "replay-end" }).catch(() => {});
  }
}

// { id, stream: { id, createdAt } } for the channel, via Twitch's UseLive query,
// or a raw query if that ever stops working.
async function streamInfo(login, headers) {
  for (const op of [useLive(login), { query: STREAM_QUERY, variables: { login } }]) {
    try {
      const r = await gql(op, headers);
      if (r?.data?.user) return r.data.user;
    } catch (e) {
      console.warn("[clip-replay] stream lookup failed", e);
    }
  }
  throw new Error("couldn't look up the stream (see the tab's console)");
}

// Replace values in the template's variables whose key (case-insensitive) is in
// `values`, keeping the template's type (number vs string).
function fill(template, values) {
  const op = JSON.parse(JSON.stringify(template));
  const walk = (obj) => {
    for (const [k, v] of Object.entries(obj)) {
      const key = k.toLowerCase();
      if (key in values && (v === null || typeof v !== "object")) {
        obj[k] = typeof v === "number" ? Number(values[key]) : String(values[key]);
      } else if (v && typeof v === "object") {
        walk(v);
      }
    }
  };
  if (op.variables) walk(op.variables);
  return op;
}

function bestUrl(media) {
  if (!media) return null;
  const renditions = [
    ...(media.renditions || []),
    ...(media.assets || []).flatMap((a) => a.renditions || []),
  ].filter((r) => r?.sourceURL);
  renditions.sort(
    (a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0) || (b.frameRate || 0) - (a.frameRate || 0)
  );
  return renditions[0]?.sourceURL || null;
}

// Fetch as the page (Firefox's content.fetch), so Origin and cookies match
// what Twitch's own requests send.
async function gql(op, headers) {
  const doFetch = typeof content !== "undefined" && content.fetch ? (...a) => content.fetch(...a) : fetch;
  const res = await doFetch("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: { ...headers, "content-type": "text/plain;charset=UTF-8" },
    body: JSON.stringify([op]),
  });
  const json = await res.json();
  return Array.isArray(json) ? json[0] : json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function toast(msg, ms = 3000) {
  let el = document.getElementById("clip-replay-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "clip-replay-toast";
    Object.assign(el.style, {
      position: "fixed",
      bottom: "80px",
      left: "50%",
      transform: "translateX(-50%)",
      zIndex: "2147483647",
      background: "rgba(24, 24, 27, 0.95)",
      color: "#efeff1",
      padding: "8px 14px",
      borderRadius: "6px",
      font: "600 13px/1.4 Inter, Roobert, Helvetica, Arial, sans-serif",
      boxShadow: "0 4px 12px rgba(0, 0, 0, 0.4)",
      pointerEvents: "none",
    });
    document.body.append(el);
  }
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(el._hide);
  if (ms) el._hide = setTimeout(() => (el.style.display = "none"), ms);
}
