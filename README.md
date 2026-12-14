# Instant Replay for Twitch

![Instant Replay for Twitch demo](docs/demo.gif)

A tiny Firefox extension that replays the last ~90 seconds of a live Twitch stream. Press **R** or click the **Replay** button next to the clip button. A background tab opens with the video, and the stream keeps playing with its sound. It doesn't open Twitch's clip window or create a clip, has no settings, and does no tracking.

**[Get it on Firefox Add-ons](https://addons.mozilla.org/firefox/addon/instant-replay-for-twitch/)** (Firefox 140 or later, desktop)

## Using it

- Log in to Twitch first. The **Replay** button sits next to Twitch's Clip button, which Twitch may not show when you're logged out.
- **R** (on a live channel page, when you're not typing in chat) or the **Replay** button in the player's control bar.
- A small notice at the top of the player (and the button's label) shows progress. Twitch takes about 3–4 seconds to render the video, the same as in its own clip window.
- The replay opens in a background tab next to the stream and starts buffering right away. It starts playing when you switch to that tab, at the last volume you used (30% the first time). The tab also keeps a full copy of the video in memory (not on disk), so the replay keeps working for as long as the tab is open.
- Player keys: Space or K to play/pause, ←/→ to jump 5 seconds, M to mute, < and > to change the speed.
- **Speed:** pick 0.25×, 0.5×, 1×, 1.5× or 2× below the video. Every replay starts at 1×.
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

Install it from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/instant-replay-for-twitch/). Firefox installs updates automatically.

## Development

- **Try a change:** disable the version from Firefox Add-ons, paste `about:debugging#/runtime/this-firefox` into the address bar, click **Load Temporary Add-on…** and pick `manifest.json`. Then reload any open Twitch tabs. Firefox removes the temporary add-on when it restarts.
- **Check it:** `npx web-ext lint`
- **Release it:** raise `version` in `manifest.json`, then build the zip:
  ```
  npx web-ext build --ignore-files README.md LICENSE icons/icon.svg docs
  ```
  Upload the zip from `web-ext-artifacts/` in the [Developer Hub](https://addons.mozilla.org/developers/addons) as a new version.

## Files

- `manifest.json`: access to `www.twitch.tv` and `gql.twitch.tv`, `webRequest` (to read the headers of Twitch's own GQL requests, read-only), `storage` (volume and query hashes), and optionally `downloads` (only requested when you first click Download).
- `content.js`: the Replay button, the R shortcut, and the replay requests.
- `background.js`: captures the page's GQL headers and query hashes, and opens the player tab.
- `player.html` / `player.js`: the replay player.
- `icons/`: the add-on icon. `icon.svg` is the source, and the PNGs are rendered from it.
- `docs/demo.gif`: the demo at the top of this page. It isn't part of the add-on.

## License

MIT. See [LICENSE](LICENSE).
