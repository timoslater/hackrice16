// Shared constants, defaults, and a tiny storage helper. Loaded as a classic
// script everywhere (importScripts in the service worker, <script src> in
// pages) so it hangs a `Presence` namespace off `self` — no bundler needed.
(function (root) {
  'use strict';

  // Preferences, stored as one object in chrome.storage.sync so the popup
  // (the whole settings surface) and the background worker always see the
  // same values.
  var DEFAULT_PREFS = {
    enabled: false,               // on/off toggle, tracking is paused until this is on
    consentGranted: false,        // webcam / face+eye tracking consent, granted in the popup
    vitalsConsentGranted: false,  // separate consent for heart rate estimation
    peakHeartRate: null,          // optional, bpm — highest "normal" rate; above it, suggest a break
    phoneNumber: '',              // for SMS notifications, stored locally only
    smsConsentGranted: false,     // separate consent for texting the number above
    deskModeEnabled: false,       // looking down at a desk still counts as "present"
    inactivityLimitSec: 60,       // continuous absence before Presence sends a notification
    activeLimitSec: 1500,         // continuous focus before Presence suggests a break (25 min)
  };

  var INACTIVITY_PRESETS = [30, 60, 600];    // 30 sec, 1 min, 10 min — anything else is "Custom"
  var BREAK_PRESETS = [1500, 2700, 3600];    // 25 min, 45 min, 60 min — anything else is "Custom"

  var STORAGE_KEYS = {
    PREFS: 'prefs',
  };

  // The local tracking backend (backend/src/server.js) listens on this socket.
  var BACKEND_WS_URL = 'ws://localhost:8787';

  // Normalize a user-typed phone number to E.164 for the backend's SMS_TO.
  // Bare 10-digit numbers are assumed to be US.
  function toE164(value) {
    var digits = (value || '').replace(/\D/g, '');
    if (!digits) return '';
    if (digits.length === 10) digits = '1' + digits;
    return '+' + digits;
  }

  // Map stored prefs onto the backend's variables (its names and units).
  //   consentGranted      -> CAMERA_ENABLED       (the backend opens/releases the webcam)
  //   vitalsConsentGranted-> VITALS_ENABLED       (the backend reports pulse and sends break texts)
  //   inactivityLimitSec  -> INACTIVITY_LIMIT_MS  (seconds -> ms)
  //   peakHeartRate       -> PEAK_HEART_RATE      (bpm; the threshold a stable pulse must exceed)
  //   smsConsentGranted   -> SMS_ENABLED          (the backend sends no texts while off)
  //   phoneNumber         -> SMS_TO               (E.164)
  // Anything null/undefined is left out so the backend keeps its own default.
  function toBackendSettings(prefs) {
    var out = {
      CAMERA_ENABLED: !!prefs.consentGranted,
      VITALS_ENABLED: !!prefs.vitalsConsentGranted,
      INACTIVITY_LIMIT_MS: prefs.inactivityLimitSec * 1000,
      SMS_ENABLED: !!prefs.smsConsentGranted,
      SMS_TO: toE164(prefs.phoneNumber),
    };
    if (prefs.peakHeartRate != null) out.PEAK_HEART_RATE = prefs.peakHeartRate;
    return out;
  }

  // Push prefs to the local tracking backend as a one-shot `settings` message.
  // Fire-and-forget: if the backend isn't running the socket just errors, and
  // the next prefs change, popup open, or browser startup tries again.
  function pushSettings(prefs) {
    var ws;
    try { ws = new WebSocket(BACKEND_WS_URL); } catch (e) { return; }
    ws.onopen = function () {
      ws.send(JSON.stringify(Object.assign({ type: 'settings' }, toBackendSettings(prefs))));
      ws.close();
    };
    ws.onerror = function () { /* backend not running — nothing to do */ };
  }

  // "Clarity blue" palette — one indigo accent on a cool, light neutral ground.
  var COLORS = {
    bg: '#F7F9FC',
    surface: '#FFFFFF',
    surface2: '#EAF0F8',
    border: '#DCE5F0',
    accent: '#3763E0',
    accentSoft: 'rgba(55,99,224,0.12)',
    text: '#1C2536',
    textDim: '#5B6B85',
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

  // savePrefs does a read-modify-write, so two calls fired close together
  // (e.g. typing in one field right after toggling a switch, both still
  // inside their own debounce windows) can race: both read the same "before"
  // snapshot, and whichever write lands second silently erases the first
  // one's change. Chaining every call through one promise queue serializes
  // them, so each write's read always sees the previous write's result.
  var writeQueue = Promise.resolve();
  function savePrefs(partial) {
    var result = writeQueue.then(function () {
      return getPrefs().then(function (current) {
        var next = Object.assign({}, current, partial || {});
        return storageSet({ prefs: next }).then(function () { return next; });
      });
    });
    // The queue tail always resolves, even if this particular write fails,
    // so one rejected save can't permanently block every save after it.
    // Callers of THIS savePrefs still get the real outcome via `result`.
    writeQueue = result.catch(function () {});
    return result;
  }

  root.Presence = root.Presence || {};
  root.Presence.DEFAULT_PREFS = DEFAULT_PREFS;
  root.Presence.INACTIVITY_PRESETS = INACTIVITY_PRESETS;
  root.Presence.BREAK_PRESETS = BREAK_PRESETS;
  root.Presence.STORAGE_KEYS = STORAGE_KEYS;
  root.Presence.BACKEND_WS_URL = BACKEND_WS_URL;
  root.Presence.COLORS = COLORS;
  root.Presence.getPrefs = getPrefs;
  root.Presence.savePrefs = savePrefs;
  root.Presence.toE164 = toE164;
  root.Presence.toBackendSettings = toBackendSettings;
  root.Presence.pushSettings = pushSettings;
})(typeof self !== 'undefined' ? self : this);
