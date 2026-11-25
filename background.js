// Twitch Clip Replay — open the MP4 of a clip the moment you make it.
//
// Two ways we notice a new clip (whichever fires first wins, deduped by slug):
//  1. Twitch's own `createClip` GQL mutation — we read its response (passed
//     through untouched) and pull out the new clip's slug.
//  2. A tab landing on the clip editor (clips.twitch.tv/<slug>/edit or
//     twitch.tv/<channel>/clip/<slug>/edit) — fallback if (1) ever changes.
//
// Then we ask GQL for the clip's signed video URL, polling while Twitch is
// still processing it, and open the best-quality MP4 next to the Twitch tab.

const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko"; // Twitch's public web client id
const CLIP_HASH = "36b89d2507fce29e5ca551df756d27c1cfe079e2609642b4390aa4c35796eb11"; // VideoAccessToken_Clip
const POLL_MS = 1500;
const POLL_TRIES = 40; // ~60s for Twitch to finish processing

const handled = new Set();

// --- 1. Catch the createClip mutation ---------------------------------------

browser.webRequest.onBeforeRequest.addListener(
  (req) => {
    if (req.method !== "POST" || !isCreateClip(req.requestBody)) return;

    const filter = browser.webRequest.filterResponseData(req.requestId);
    const decoder = new TextDecoder();
    let body = "";
    filter.ondata = (e) => {
      body += decoder.decode(e.data, { stream: true });
      filter.write(e.data); // pass through unchanged
    };
    filter.onstop = () => {
      filter.close();
      const m = body.match(/"slug"\s*:\s*"([A-Za-z0-9_-]+)"/);
      if (m) openClip(m[1], req.tabId);
    };
    filter.onerror = () => {};
  },
  { urls: ["*://gql.twitch.tv/gql*"] },
  ["blocking", "requestBody"]
);

function isCreateClip(requestBody) {
  const raw = requestBody?.raw;
  if (!raw) return false;
  const decoder = new TextDecoder();
  const text = raw.map((p) => (p.bytes ? decoder.decode(p.bytes) : "")).join("");
  return /createclip/i.test(text);
}

// --- 2. Fallback: the clip editor opened in a tab ---------------------------

const EDIT_URL = /^https:\/\/(?:clips\.twitch\.tv\/([A-Za-z0-9_-]+)\/edit|(?:www\.)?twitch\.tv\/[^/]+\/clip\/([A-Za-z0-9_-]+)\/edit)/;

browser.tabs.onUpdated.addListener((tabId, info) => {
  const m = info.url && info.url.match(EDIT_URL);
  if (m) openClip(m[1] || m[2], tabId);
});

// --- Resolve + open ---------------------------------------------------------

async function openClip(slug, sourceTabId) {
  if (!slug || handled.has(slug)) return;
  handled.add(slug);

  for (let i = 0; i < POLL_TRIES; i++) {
    try {
      const url = await mp4Url(slug);
      if (url) {
        const opts = { url, active: true };
        if (sourceTabId >= 0) {
          try {
            const tab = await browser.tabs.get(sourceTabId);
            opts.windowId = tab.windowId;
            opts.index = tab.index + 1;
          } catch {}
        }
        await browser.tabs.create(opts);
        return;
      }
    } catch (e) {
      console.warn("[clip-replay]", slug, e);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  handled.delete(slug); // gave up; allow a later retry (e.g. via the editor tab)
}

async function mp4Url(slug) {
  const clip = (await persistedQuery(slug)) || (await rawQuery(slug));
  if (!clip) return null;

  const token = clip.playbackAccessToken;
  const qualities = [
    ...(clip.videoQualities || []),
    ...(clip.assets || []).flatMap((a) => a.videoQualities || []),
  ].filter((q) => q?.sourceURL);
  if (!token || !qualities.length) return null; // still processing

  qualities.sort((a, b) => (parseInt(b.quality) || 0) - (parseInt(a.quality) || 0) || (b.frameRate || 0) - (a.frameRate || 0));
  return `${qualities[0].sourceURL}?sig=${encodeURIComponent(token.signature)}&token=${encodeURIComponent(token.value)}`;
}

async function gql(body) {
  const res = await fetch("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: { "Client-ID": CLIENT_ID, "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  const json = await res.json();
  return json?.data?.clip || null;
}

const persistedQuery = (slug) =>
  gql({
    operationName: "VideoAccessToken_Clip",
    variables: { slug },
    extensions: { persistedQuery: { version: 1, sha256Hash: CLIP_HASH } },
  });

const rawQuery = (slug) =>
  gql({
    query: `query($slug: ID!) { clip(slug: $slug) {
      playbackAccessToken(params: {platform: "web", playerBackend: "mediaplayer", playerType: "site"}) { signature value }
      videoQualities { quality frameRate sourceURL }
    } }`,
    variables: { slug },
  });
