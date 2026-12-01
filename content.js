// Instant Replay for Twitch — Replay button next to the clip button, plus the "R" key.
//
// Twitch's clip window starts by sending a `CreateRawMedia` mutation, which
// renders a temporary video of the last ~90s of the stream, then polls
// `GetRawMedia` until the signed MP4 URL is ready. We send the same two requests
// from this page (same origin and headers as Twitch's own), without opening the
// clip window, and have background.js open the video in a background tab.

const FIRST_POLL_MS = 2000; // Twitch needs ~3-4s to render; don't ask before 2s
const POLL_MS = 500;
const POLL_TRIES = 120; // ~60s
const STREAM_TTL_MS = 5 * 60_000; // reuse a channel's stream id/start this long
const LATENCY_S = 4; // the player runs a few seconds behind the broadcast
const BUTTON_ID = "twitch-replay-button";
const LABEL = "Replay the last ~90 seconds (R)";
const RESERVED = new Set([
  "directory", "videos", "settings", "subscriptions", "inventory", "wallet",
  "drops", "search", "downloads", "jobs", "p", "friends", "messages", "turbo", "prime",
]);
// Persisted query hashes Twitch's web app uses. background.js passes newer ones
// if it sees the page send them.
const DEFAULT_HASHES = {
  CreateRawMedia: "19cbfe94f0aff2e1338fd8ee472d90c8d334e17a84ebe8b06dcb236bd9394dfd",
  GetRawMedia: "a702cc4a4701f0e32fd666630ca707806dc502103f5810323c3ab32d98179fac",
  UseLive: "639d5f11bfb8bf3053b424d9ef650d04c4ebb7d94711d644afb08fe9a0fad5d9",
};
// A rewind arrow around a play triangle, in the label color like Twitch's icons.
const REPLAY_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<path d="M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z"/>' +
  '<path d="M10.2 10v6l5-3z"/></svg>';

let busy = false;
const streams = new Map(); // login -> { stream: { id, createdAt }, at }

// After the extension is reloaded or updated, Firefox kills the old copy of this
// script but its button stays in the page with a dead click handler. Remove it
// (and the old notice) so syncButton() creates a fresh one.
document.getElementById(BUTTON_ID)?.remove();
document.getElementById("twitch-replay-toast")?.remove();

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

// The clip button's label is translated into the viewer's language ("Clip (Alt+X)"
// in English), but the "Alt+X" shortcut in it is the same everywhere.
const CLIP_BUTTON =
  '[data-a-target="player-clip-button"], button[aria-label*="Alt+X" i], button[title*="Alt+X" i]';

// Twitch keeps two copies of the player controls and only shows one of them, so
// use the clip button that's rendered. checkVisibility() ignores opacity, so
// this also works while the controls are faded out.
const findClipButton = () =>
  [...document.querySelectorAll(CLIP_BUTTON)].find((b) => b.checkVisibility());

// Our own pill, in front of Twitch's clip button. A full sync (find, place,
// copy the clip pill's look, even out the gaps) only runs when the button is
// missing or misplaced, when it or a neighbor changes size (which includes
// Twitch switching to its other copy of the controls), and a few times shortly
// after placing it, since Twitch finishes styling the clip button late. Chat
// churning the page costs one cheap inPlace() check per batch of changes.
let clipRef = null;
let itemRef = null;
let btnRef = null;

// Only on live channel pages (twitch.tv/<channel>); VODs and clips have a clip
// button too, but Replay can't work there.
const inPlace = () =>
  channelLogin()
    ? clipRef?.isConnected && btnRef?.isConnected && btnRef.nextElementSibling === itemRef
    : !btnRef?.isConnected;

function syncButton() {
  if (!channelLogin()) {
    btnRef?.remove();
    return;
  }
  const clip = findClipButton();
  if (!clip) {
    clipRef = null; // not in place, so keep looking until one is shown
    return;
  }

  // The clip button's control-bar item: climb its single-child wrappers.
  let item = clip;
  while (item.parentElement && item.parentElement.children.length === 1) item = item.parentElement;

  const btn = btnRef || createButton();
  const placed = btn.nextElementSibling !== item;
  if (placed) item.before(btn);
  [clipRef, itemRef, btnRef] = [clip, item, btn];

  if (!clip.matches(":hover")) matchClipStyle(btn, clip);
  evenOutGaps(btn, clip);
  watchNeighbors(btn.parentElement);
  if (placed) for (const ms of [500, 1500, 4000]) setTimeout(scheduleSync, ms);
}

// Re-sync when a neighbor changes size (the quality badge showing or hiding
// doesn't always add or remove elements, so the MutationObserver can miss it).
let watchedRow = null;
const resizeObserver = new ResizeObserver(() => scheduleSync());
function watchNeighbors(row) {
  if (!row || row === watchedRow) return;
  resizeObserver.disconnect();
  watchedRow = row;
  for (const el of row.children) resizeObserver.observe(el);
}

function createButton() {
  const btn = document.createElement("button");
  btn.id = BUTTON_ID;
  btn.type = "button";
  btn.title = LABEL;
  btn.setAttribute("aria-label", LABEL);
  Object.assign(btn.style, {
    display: "inline-flex",
    alignItems: "center",
    gap: "4px",
    flexShrink: "0",
    margin: "0",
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
  const label = document.createElement("span");
  label.textContent = busy ? "Preparing…" : "Replay";
  btn.append(document.importNode(icon, true), label);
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
  const ls = getComputedStyle(clip.querySelector('[data-a-target="tw-core-button-label-text"]') || clip);
  btn.style.color = ls.color;
  btn.style.fontFamily = ls.fontFamily;
  btn.style.fontSize = ls.fontSize;
  btn.style.fontWeight = ls.fontWeight;
}

// Make the gap before our pill (to whatever is visible left of it, e.g. the
// quality badge) equal the gap after it (to the clip pill). Twitch spaces its
// controls with padding inside each item, so fixed margins come out uneven.
function evenOutGaps(btn, clip) {
  const b = btn.getBoundingClientRect();
  const c = clip.getBoundingClientRect();
  if (!b.width || !c.width) return;
  let prev = btn.previousElementSibling;
  while (prev && !prev.getBoundingClientRect().width) prev = prev.previousElementSibling;

  const ml = parseFloat(btn.style.marginLeft) || 0;
  const mr = parseFloat(btn.style.marginRight) || 0;
  const after = c.left - b.right - mr; // gap after us without our margin
  const before = prev ? b.left - prev.getBoundingClientRect().right - ml : after;
  const target = Math.max(before, after, 0);
  const newMl = Math.max(0, target - before);
  const newMr = Math.max(0, target - after);
  if (Math.abs(newMl - ml) > 0.5) btn.style.marginLeft = `${newMl}px`;
  if (Math.abs(newMr - mr) > 0.5) btn.style.marginRight = `${newMr}px`;
}

let scheduled = false;
const scheduleSync = () => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => {
    scheduled = false;
    syncButton();
  });
};
new MutationObserver(() => {
  if (!inPlace()) scheduleSync();
}).observe(document.documentElement, {
  childList: true,
  subtree: true,
});
window.addEventListener("resize", scheduleSync);

// --- Replay -----------------------------------------------------------------

async function replay() {
  const login = channelLogin();
  if (!login) return;
  if (busy) return toast("Replay is already on its way…", "info");
  busy = true;
  toast("Preparing replay…", "loading");
  setButtonLabel("Preparing…");
  try {
    const ctx = await browser.runtime.sendMessage({ type: "context" });
    const hashes = { ...DEFAULT_HASHES, ...ctx.hashes };
    const headers = withFallbacks(ctx.headers);
    const call = (operationName, variables) =>
      gql({ operationName, variables, extensions: { persistedQuery: { version: 1, sha256Hash: hashes[operationName] } } }, headers);

    // Start rendering. A cached stream id goes stale if the stream restarted,
    // so on failure try once more with a fresh lookup.
    let created;
    for (const fresh of [false, true]) {
      const stream = await streamInfo(login, call, fresh);
      const offsetSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(stream.createdAt)) / 1000) - LATENCY_S);
      created = await call("CreateRawMedia", { input: { vodID: null, broadcastID: stream.id, offsetSeconds } });
      if (created?.data?.createRawMedia?.rawMedia?.id) break;
    }
    const payload = created?.data?.createRawMedia;
    const id = payload?.rawMedia?.id;
    if (!id) throw new Error(payload?.error?.code || created?.errors?.[0]?.message || "Twitch didn't start the replay");

    await sleep(FIRST_POLL_MS);
    for (let i = 0; i < POLL_TRIES; i++) {
      const media = (await call("GetRawMedia", { id }))?.data?.rawMedia;
      if (media?.status === "FAILED") throw new Error("Twitch failed to render the replay");
      const url = bestUrl(media);
      if (url) {
        await browser.runtime.sendMessage({ type: "open", url, login });
        toast("Replay opened in a background tab", "success");
        return;
      }
      await sleep(POLL_MS);
    }
    throw new Error("Twitch took too long to render the replay");
  } catch (e) {
    console.warn("[twitch-replay]", e);
    toast(`Replay failed: ${e.message}`, "error");
  } finally {
    busy = false;
    setButtonLabel("Replay");
  }
}

// The channel's live stream { id, createdAt }, via Twitch's UseLive query.
async function streamInfo(login, call, fresh) {
  const cached = streams.get(login);
  if (!fresh && cached && Date.now() - cached.at < STREAM_TTL_MS) return cached.stream;
  streams.delete(login);
  const reply = await call("UseLive", { channelLogin: login });
  if (reply?.errors?.length || !reply?.data) {
    throw new Error(reply?.errors?.[0]?.message || reply?.error || "Twitch didn't answer the stream lookup");
  }
  const stream = reply.data.user?.stream;
  if (!stream) throw new Error(`${login} isn't live`);
  streams.set(login, { stream, at: Date.now() });
  return stream;
}

// background.js only knows headers it has seen the page send, so right after the
// extension is reloaded or updated it may have none yet. Fill in what we can
// from the page itself: Twitch's public web client id, and the login token and
// device id from Twitch's cookies.
const TWITCH_WEB_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
function withFallbacks(captured) {
  const h = { ...captured };
  const cookie = (name) => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1];
  h["client-id"] ||= TWITCH_WEB_CLIENT_ID;
  if (!h.authorization && cookie("auth-token")) h.authorization = `OAuth ${cookie("auth-token")}`;
  if (!h["x-device-id"] && cookie("unique_id")) h["x-device-id"] = cookie("unique_id");
  return h;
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

// Notice icons, 20px like the player's own. Spinner while working, green check
// when done, red alert on failure, the Replay icon for anything else.
const TOAST_ICONS = {
  loading:
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-opacity="0.25" stroke-width="2.5"/>' +
    '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-dasharray="14 50">' +
    '<animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></circle></svg>',
  success:
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="#00f593" aria-hidden="true">' +
    '<path d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z"/></svg>',
  error:
    '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="#ff4f4d" aria-hidden="true">' +
    '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z"/></svg>',
  info: REPLAY_ICON,
};

// A notice at the top center of the video player, styled like Twitch's own
// player overlays (dark surface, rounded, soft shadow, icon + label). Living
// inside the player keeps it visible in fullscreen and clear of the buttons
// below the player; it falls back to the top of the page.
// kind: "loading" stays until replaced; the others hide after `ms`.
function toast(msg, kind = "info", ms = kind === "error" ? 6000 : 3000) {
  let el = document.getElementById("twitch-replay-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "twitch-replay-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    Object.assign(el.style, {
      top: "48px", // below the player's top shading
      left: "50%",
      zIndex: "2147483647",
      display: "flex",
      alignItems: "center",
      gap: "8px",
      maxWidth: "min(80%, 480px)",
      padding: "8px 14px 8px 10px",
      borderRadius: "6px",
      background: "rgba(24, 24, 27, 0.92)",
      color: "#efeff1",
      boxShadow: "0 4px 8px rgba(0, 0, 0, 0.4), 0 0 4px rgba(0, 0, 0, 0.4)",
      font: "600 13px/1.5 var(--font-base, Inter, Roobert, 'Helvetica Neue', Helvetica, Arial, sans-serif)",
      pointerEvents: "none",
      opacity: "0",
      visibility: "hidden",
      transform: "translate(-50%, -6px)",
      transition: "opacity 0.15s ease, transform 0.15s ease, visibility 0s linear 0.15s",
    });
    const label = document.createElement("span");
    Object.assign(label.style, { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
    el.append(document.createElement("span"), label);
  }
  const player =
    findClipButton()?.closest('[data-a-target="video-player"], .video-player') ||
    document.querySelector('[data-a-target="video-player"], .video-player');
  const host = player || document.body;
  el.style.position = player ? "absolute" : "fixed";
  if (el.parentElement !== host) host.append(el);

  const svg = new DOMParser().parseFromString(TOAST_ICONS[kind] || REPLAY_ICON, "image/svg+xml").documentElement;
  const icon = document.importNode(svg, true);
  icon.style.flexShrink = "0";
  el.firstChild.replaceWith(icon);
  el.lastChild.textContent = msg;

  Object.assign(el.style, {
    opacity: "1",
    visibility: "visible",
    transform: "translate(-50%, 0)",
    transition: "opacity 0.15s ease, transform 0.15s ease, visibility 0s",
  });
  clearTimeout(el._hide);
  if (kind !== "loading") el._hide = setTimeout(() => hideToast(el), ms);
}

function hideToast(el) {
  Object.assign(el.style, {
    opacity: "0",
    visibility: "hidden",
    transform: "translate(-50%, -6px)",
    transition: "opacity 0.15s ease, transform 0.15s ease, visibility 0s linear 0.15s",
  });
}

// Reflect progress on the pill too, while the controls are visible.
function setButtonLabel(text) {
  const label = document.querySelector(`#${BUTTON_ID} span`);
  if (label) label.textContent = text;
}
