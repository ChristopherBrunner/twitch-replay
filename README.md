# Twitch Clip Replay

A tiny Firefox extension that replays the last ~90 seconds of a live Twitch stream. Press **R** or click the **Replay** button next to the clip button. A background tab opens with the video, and the stream keeps playing with its sound. It doesn't open Twitch's clip window or create a clip, has no settings, and does no tracking.

## Using it

- **R** (on a channel page, when you're not typing in chat) or the **Replay** button in the player's control bar.
- A small message at the bottom of the page shows progress. Twitch takes a few seconds to render the video.
- The replay opens in a background tab next to the stream. It starts playing when you switch to that tab, at the last volume you used (30% the first time).
- Player keys: Space or K to play/pause, ←/→ to jump 5 seconds, M to mute. **Open raw MP4** opens the video file itself.
- If you use Twitch's own clip window, its video also opens in the replay player, and the editor's preview is paused so the two don't play over each other.

## How it works

- Twitch's clip window starts with a `CreateRawMedia` request, which renders a temporary video of the last part of the stream. It then polls `GetRawMedia` until a signed MP4 URL is ready. A clip is only created when you press "Save clip".
- Replay sends those same two requests from the Twitch page, with the headers Twitch's own requests use. `background.js` picks those headers up from the page's traffic.
- It finds the stream's ID and uptime with Twitch's `UseLive` query.
- The request templates are built in. If Twitch changes them, the extension uses whatever the page last sent instead. Open the clip window once to refresh them.

## Install

**To try it out** (the extension is removed when Firefox restarts):
1. Paste `about:debugging#/runtime/this-firefox` into Firefox's address bar.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.
3. Reload any open Twitch tabs.

**To keep it installed:** use one of these options.
- **Firefox Developer Edition or Nightly:** set `xpinstall.signatures.required` to `false` in `about:config`. Then zip the extension files (`manifest.json`, `background.js`, `content.js`, `player.html` and `player.js`, at the zip root), rename the zip to `.xpi`, and drag it into Firefox.
- **Regular Firefox:** sign it as an unlisted add-on, which is free and private:
  `npx web-ext sign --channel=unlisted --api-key=… --api-secret=…`
  (get the keys at https://addons.mozilla.org/developers/addon/api/key/), then install the `.xpi` it produces.

## Files

- `manifest.json`: permissions for `*.twitch.tv` (Twitch's GQL API and the page), `tabs` (to open the replay), and `storage` (volume and request templates).
- `content.js`: the Replay button, the R shortcut, and the replay requests.
- `background.js`: captures the page's GQL headers and templates, handles the clip-window flow, and opens the player tab.
- `player.html` / `player.js`: the replay player.
