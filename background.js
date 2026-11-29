// Instant Replay for Twitch — background helpers for content.js.
//
// content.js sends Twitch's GQL requests from the page, but it can't see the
// headers Twitch's own requests carry (login token, integrity token, device id).
// We watch the page's GQL traffic for those headers, and for newer persisted
// query hashes in case Twitch changes them, and open finished replays.
// Both listeners are read-only: they never block or modify a request.

const KEEP_HEADERS = /^(authorization|client-id|client-integrity|client-session-id|client-version|x-device-id|accept-language)$/i;
const HASH_OPS = ["CreateRawMedia", "GetRawMedia", "UseLive"];

const gqlHeaders = {}; // latest headers Twitch's page sent to GQL
let hashes = {}; // operationName -> sha256Hash, as last sent by Twitch's page

browser.storage.local.get("hashes").then((s) => {
  hashes = { ...(s.hashes || {}), ...hashes };
});

// Remember the newest value of each header Twitch's page sends to GQL.
browser.webRequest.onBeforeSendHeaders.addListener(
  (req) => {
    for (const { name, value } of req.requestHeaders) {
      if (KEEP_HEADERS.test(name)) gqlHeaders[name.toLowerCase()] = value;
    }
  },
  { urls: ["https://gql.twitch.tv/gql*"] },
  ["requestHeaders"]
);

// Remember the persisted query hashes the page uses for the three operations
// we send, so a hash change on Twitch's side is picked up automatically.
browser.webRequest.onBeforeRequest.addListener(
  (req) => {
    if (req.method !== "POST" || !req.requestBody?.raw) return;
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

// "context": headers and hashes for content.js. "open": show a finished replay
// in player.html, in a background tab right after the Twitch tab.
browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === "context") return Promise.resolve({ headers: gqlHeaders, hashes });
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
