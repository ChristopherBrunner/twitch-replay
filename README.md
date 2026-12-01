# Instant Replay for Twitch

![Instant Replay for Twitch demo](docs/demo.gif)

A tiny Firefox extension that replays the last ~90 seconds of a live Twitch stream. Press **R** or click the **Replay** button next to the clip button. A background tab opens with the video, and the stream keeps playing with its sound. It doesn't open Twitch's clip window or create a clip, has no settings, and does no tracking.

## Using it

- **R** (on a live channel page, when you're not typing in chat) or the **Replay** button in the player's control bar.
- A small notice at the top of the player (and the button's label) shows progress. Twitch takes about 3–4 seconds to render the video, the same as in its own clip window.
- The replay opens in a background tab next to the stream and starts buffering right away. It starts playing when you switch to that tab, at the last volume you used (30% the first time). The tab also keeps a full copy of the video in memory (not on disk), so the replay keeps working for as long as the tab is open.
- Player keys: Space or K to play/pause, ←/→ to jump 5 seconds, M to mute.
- **Download** saves the MP4, also after Twitch's link has expired. The first time, Firefox asks for permission to download files. **Open raw MP4** opens Twitch's link to the file, which expires after about an hour.
- Twitch's own clip button works as usual. The extension doesn't touch it.

## How it differs from rewind add-ons

Rewind add-ons move the live player back in time, so you're behind live until you jump forward again. This one leaves the live player alone. Each replay waits in its own tab, so you can keep watching and look at it whenever you like, or press R a few more times and collect several. It also doesn't need the channel to keep VODs. The video is the same one Twitch renders for its clip editor, at full quality.

## How it works

- Twitch's clip window starts with a `CreateRawMedia` request, which renders a temporary video of the last part of the stream. It then polls `GetRawMedia` until a signed MP4 URL is ready. A clip is only created when you press "Save clip".
- Replay sends those same two requests from the Twitch page, with the headers Twitch's own requests use. `background.js` picks those headers up from the page's traffic.
- It finds the stream's ID and uptime with Twitch's `UseLive` query and reuses them for 5 minutes.
- The persisted query hashes are built in. If Twitch changes them, the extension uses whatever hashes the page last sent instead. Opening the clip window once refreshes them.

## Privacy

The developer receives no data, and there are no analytics. When you start a replay, the extension sends Twitch's own API (`gql.twitch.tv`) what it needs to make the video. Firefox lists these data types when you install it:

- **Authentication information:** your Twitch login token, if you're logged in.
- **Website content:** details from Twitch's own requests and cookies, such as the device ID, session ID, anti-bot token, web client ID and version, and language.
- **Browsing activity:** the channel you're watching, the stream's ID, and your position in the stream.

The extension reads the headers of Twitch's API requests while you browse Twitch. It keeps them in memory, separately for each tab, so different Twitch accounts (for example in containers or private windows) don't get mixed up. It only sends them to Twitch for a replay, and clears them when the tab closes or Twitch fully reloads. The replay video loads directly from Twitch's video servers. Only your volume setting and Twitch's query hashes are saved, and they stay in Firefox on your device.

## Install

**To try it out** (the extension is removed when Firefox restarts):
1. Paste `about:debugging#/runtime/this-firefox` into Firefox's address bar.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.
3. Reload any open Twitch tabs.

**To keep it installed:** use one of these options.
- **Firefox Developer Edition or Nightly:** set `xpinstall.signatures.required` to `false` in `about:config`. Then zip the extension files (`manifest.json`, `background.js`, `content.js`, `player.html`, `player.js` and the `icons` folder, at the zip root), rename the zip to `.xpi`, and drag it into Firefox.
- **Regular Firefox:** sign it as an unlisted add-on, which is free and private:
  `npx web-ext sign --channel=unlisted --api-key=… --api-secret=…`
  (get the keys at https://addons.mozilla.org/developers/addon/api/key/), then install the `.xpi` it produces.

## Files

- `manifest.json`: access to `www.twitch.tv` and `gql.twitch.tv`, `webRequest` (to read the headers of Twitch's own GQL requests, read-only), `storage` (volume and query hashes), and optionally `downloads` (only requested when you first click Download).
- `content.js`: the Replay button, the R shortcut, and the replay requests.
- `background.js`: captures the page's GQL headers and query hashes, and opens the player tab.
- `player.html` / `player.js`: the replay player.
- `icons/`: the add-on icon. `icon.svg` is the source, and the PNGs are rendered from it.

## License

MIT. See [LICENSE](LICENSE).
