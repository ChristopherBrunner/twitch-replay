# Twitch Clip Replay

A tiny Firefox extension: when you make a clip on Twitch, the raw MP4 opens in a new tab right away, so you can watch it back in Firefox's own video player. No more going from the editor popup to a new tab to "Open Video in New Tab". It has no UI, no settings, and no tracking.

## How it works

- When you open Twitch's "Create clip" window (the overlay or the popped-out editor), Twitch sends a `CreateRawMedia` request. That request starts rendering a temporary video of the last part of the stream. You don't have to save a clip.
- The editor then keeps asking Twitch (`GetRawMedia`) until that video is ready. The extension reads those responses for up to 2 minutes, and they reach Twitch unchanged. As soon as one contains the signed MP4 URL, it opens that MP4 in a tab next to the stream.
- It pauses the editor's own preview once, so the two don't play over each other. The live stream keeps playing, and you can still press play in the editor.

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

- `manifest.json`: permissions for `*.twitch.tv` (to read the clip editor's GQL responses and pause its preview) and `tabs` (to open the video).
- `background.js`: all of the logic, under 100 lines.
