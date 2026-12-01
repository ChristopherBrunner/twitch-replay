// Instant Replay for Twitch — background helpers for content.js.
//
// content.js sends Twitch's GQL requests from the page, but it can't see the
// headers Twitch's own requests carry (login token, integrity token, device id).
// We watch the page's GQL traffic for those headers, and for newer persisted
// query hashes in case Twitch changes them, and open finished replays.
// All request listeners are read-only: they never block or modify a request.

const KEEP_HEADERS = /^(authorization|client-id|client-integrity|client-session-id|client-version|x-device-id|accept-language)$/i;
const HASH_OPS = ["CreateRawMedia", "GetRawMedia", "UseLive"];

// tabId -> latest headers that tab's page sent to GQL. Kept per tab because tabs
// can use different Twitch accounts (containers, private windows).
const tabHeaders = new Map();
let hashes = {}; // operationName -> sha256Hash, as last sent by Twitch's page

browser.storage.local.get("hashes").then((s) => {
  hashes = { ...(s.hashes || {}), ...hashes };
});

// Forget a tab's headers when it closes, and on full page loads, which may
// follow a login, logout or account switch.
browser.tabs.onRemoved.addListener((tabId) => tabHeaders.delete(tabId));
browser.webRequest.onBeforeRequest.addListener((req) => void tabHeaders.delete(req.tabId), {
  urls: ["https://www.twitch.tv/*"],
  types: ["main_frame"],
});

// Remember the newest value of each header a tab's page sends to GQL.
browser.webRequest.onBeforeSendHeaders.addListener(
  (req) => {
    if (req.tabId < 0) return; // not from a tab, so we can't tell whose login it is
    const headers = tabHeaders.get(req.tabId) || {};
    for (const { name, value } of req.requestHeaders) {
      if (KEEP_HEADERS.test(name)) headers[name.toLowerCase()] = value;
    }
    tabHeaders.set(req.tabId, headers);
  },
  { urls: ["https://gql.twitch.tv/gql*"] },
  ["requestHeaders"]
);

// Remember the persisted query hashes the page uses for the three operations
// we send, so a hash change on Twitch's side is picked up automatically. Private
// windows are skipped, since the hashes are saved to disk.
browser.webRequest.onBeforeRequest.addListener(
  (req) => {
    if (req.incognito || req.method !== "POST" || !req.requestBody?.raw) return;
    let ops;
    try {
      const text = new TextDecoder().decode(req.requestBody.raw[0].bytes);
      if (!/CreateRawMedia|GetRawMedia|UseLive/.test(text)) return; // skip parsing the rest
      ops = [].concat(JSON.parse(text));
    } catch {
      return;
    }
    let changed = false;
    for (const op of ops) {
      const hash = op?.extensions?.persistedQuery?.sha256Hash;
      if (HASH_OPS.includes(op?.operationName) && hash && hashes[op.operationName] !== hash) {
        hashes[op.operationName] = hash;
        changed = true;
      }
    }
    if (changed) browser.storage.local.set({ hashes });
  },
  { urls: ["https://gql.twitch.tv/gql*"] },
  ["requestBody"]
);

// "context": the sending tab's headers, and the hashes, for content.js. "open": show a finished replay
// in player.html, in a background tab right after the Twitch tab.
browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === "context") return Promise.resolve({ headers: tabHeaders.get(sender.tab?.id) || {}, hashes });
  if (msg.type === "open" && sender.tab) {
    const params = new URLSearchParams({ src: msg.url, login: msg.login, at: String(Date.now()) });
    return browser.tabs.create({
      url: browser.runtime.getURL("player.html") + "?" + params,
      active: false,
      windowId: sender.tab.windowId,
      index: sender.tab.index + 1,
    });
  }
});
