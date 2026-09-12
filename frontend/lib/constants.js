// Shared constants, defaults, and a tiny storage helper. Loaded as a classic
// script everywhere (importScripts in the service worker, <script src> in
// pages) so it hangs a `Presence` namespace off `self` — no bundler needed.
(function (root) {
  'use strict';

  // Preferences, stored as one object in chrome.storage.sync so the popup
  // (the whole settings surface) and the background worker always see the
  // same values.
  var DEFAULT_PREFS = {
    enabled: false,             // on/off toggle, tracking is paused until this is on
    consentGranted: false,      // webcam / face+eye tracking consent, granted in the popup
    vitalsConsentGranted: false,// separate consent for heart rate / breathing rate estimation
    deskModeEnabled: false,     // looking down at a desk still counts as "present"
    inactivityLimitSec: 60,     // continuous absence before Presence sends a notification
  };

  var INACTIVITY_PRESETS = [30, 60, 600]; // 30 sec, 1 min, 10 min — anything else is "Custom"

  var STORAGE_KEYS = {
    PREFS: 'prefs',
  };

  // "Warm dusk" palette — one warm accent on a soft, dark neutral ground.
  var COLORS = {
    bg: '#18151F',
    surface: '#211D2C',
    surface2: '#2A2438',
    border: 'rgba(255,255,255,0.08)',
    accent: '#F0A868',
    accentSoft: 'rgba(240,168,104,0.16)',
    text: '#F4EFE9',
    textDim: '#9C93A8',
  };

  // chrome.storage.sync only exists inside an actual extension context.
  // Falling back to localStorage lets popup.html still render sensibly if
  // it's ever opened outside the extension (e.g. a plain preview) — real
  // users always hit the chrome.storage branch.
  function hasChromeStorage() {
    return !!(root.chrome && root.chrome.storage && root.chrome.storage.sync);
  }

  function storageGet(key) {
    if (hasChromeStorage()) return root.chrome.storage.sync.get(key);
    var raw = null;
    try { raw = root.localStorage.getItem('presence_dev_' + key); } catch (e) { /* no-op */ }
    var out = {};
    out[key] = raw ? JSON.parse(raw) : undefined;
    return Promise.resolve(out);
  }

  function storageSet(obj) {
    if (hasChromeStorage()) return root.chrome.storage.sync.set(obj);
    try {
      Object.keys(obj).forEach(function (k) {
        root.localStorage.setItem('presence_dev_' + k, JSON.stringify(obj[k]));
      });
    } catch (e) { /* no-op */ }
    return Promise.resolve();
  }

  function getPrefs() {
    return storageGet(STORAGE_KEYS.PREFS).then(function (stored) {
      return Object.assign({}, DEFAULT_PREFS, stored[STORAGE_KEYS.PREFS] || {});
    });
  }

  function savePrefs(partial) {
    return getPrefs().then(function (current) {
      var next = Object.assign({}, current, partial || {});
      return storageSet({ prefs: next }).then(function () { return next; });
    });
  }

  root.Presence = root.Presence || {};
  root.Presence.DEFAULT_PREFS = DEFAULT_PREFS;
  root.Presence.INACTIVITY_PRESETS = INACTIVITY_PRESETS;
  root.Presence.STORAGE_KEYS = STORAGE_KEYS;
  root.Presence.COLORS = COLORS;
  root.Presence.getPrefs = getPrefs;
  root.Presence.savePrefs = savePrefs;
})(typeof self !== 'undefined' ? self : this);
