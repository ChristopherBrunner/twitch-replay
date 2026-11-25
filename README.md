# Twitch Clip Replay

A tiny Firefox extension: when you make a clip on Twitch, the raw MP4 opens in a new tab right away, so you can watch it back in Firefox's own video player. No more going from the editor popup to a new tab to "Open Video in New Tab". It has no UI, no settings, and no tracking.

## How it works

- It watches for Twitch's `createClip` request and reads the new clip's ID from the response. The response reaches Twitch unchanged.
- As a fallback, it also reacts when a tab opens the clip editor (`…/clip/<slug>/edit`).
- It asks Twitch's public GQL API for the clip's signed MP4 URL. If Twitch is still processing the clip, it retries for up to about 60 seconds. Then it opens the highest-quality MP4 in a tab next to the stream.

## Install

**To try it out** (the extension is removed when Firefox restarts):
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick `manifest.json`.

**To keep it installed:** use one of these options.
- **Firefox Developer Edition or Nightly:** set `xpinstall.signatures.required` to `false` in `about:config`. Then zip the folder (`manifest.json` and `background.js` at the zip root), rename the zip to `.xpi`, and drag it into Firefox.
- **Regular Firefox:** sign it as an unlisted add-on, which is free and private:
  `npx web-ext sign --channel=unlisted --api-key=… --api-secret=…`
  (get the keys at https://addons.mozilla.org/developers/addon/api/key/), then install the `.xpi` it produces.

## Files

- `manifest.json`: permissions for `*.twitch.tv` (to see the clip request and call GQL) and `tabs` (to open the video).
- `background.js`: all of the logic, about 100 lines.
