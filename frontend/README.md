# Presence

A study-focus tracker. This slice of the build is the extension shell: one
popup that handles camera consent, the on/off toggle, and preferences. The
actual face/head/eye tracking is a separate module and isn't part of this code.

## Load the extension

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Pin the "Presence" icon to the toolbar if you'd like quick access.

After editing `background.js` or `manifest.json`, click the reload icon on
the extension's card in `chrome://extensions` — unlike the popup, the
service worker doesn't pick up changes until you do.

## What each piece does

- **`popup.html` / `popup.js`** — the whole settings surface, in one popup:
  camera consent, an on/off toggle (disabled until consent is granted —
  revoking consent turns tracking off too), desk mode, and an inactivity
  limit (30 sec / 1 min / 10 min / **Custom**, in minutes). Reaching the
  limit always just sends a browser notification — there's no site blocking
  and no other action to pick. It reads/writes `chrome.storage.sync`
  directly via `Presence.getPrefs`/`savePrefs` — no message passing to
  the background worker for any of this, so there's no cross-context
  handoff that can race or silently fail.
- **`background.js`** — handles only what a popup's page can't: the global
  keyboard shortcut (toggles `enabled`), and keeping the toolbar badge in
  sync whenever prefs change, from anywhere.
- **`lib/constants.js`** — shared preference defaults, the "warm dusk"
  color tokens, and the `getPrefs`/`savePrefs` storage helpers used by
  both files above.

## Dev preview (no extension needed)

`popup.js` falls back to `localStorage` when `chrome.storage` isn't
available, so you can eyeball the design without loading the extension:

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/popup.html`. This is for visual/layout
checks only — a couple of chrome-only bits (the keyboard-shortcut hint,
live updates via `chrome.storage.onChanged`) are skipped outside the real
extension context, but the form itself loads and saves normally.
