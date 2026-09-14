// Popup. This IS the settings surface now — consent, on/off, and
// preferences all in one page. It reads/writes chrome.storage.sync directly
// via Presence.getPrefs/savePrefs; there's no separate page to open and
// nothing to message, so there's no cross-context handoff left to race or fail.

var els = {
  savedFlag: document.getElementById('savedFlag'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  enabledToggle: document.getElementById('enabledToggle'),
  consentToggle: document.getElementById('consentToggle'),
  vitalsCard: document.getElementById('vitalsCard'),
  vitalsLockHint: document.getElementById('vitalsLockHint'),
  vitalsToggle: document.getElementById('vitalsToggle'),
  peakHrInput: document.getElementById('peakHrInput'),
  smsCard: document.getElementById('smsCard'),
  smsLockHint: document.getElementById('smsLockHint'),
  phoneInput: document.getElementById('phoneInput'),
  smsToggle: document.getElementById('smsToggle'),
  smsConsentHint: document.getElementById('smsConsentHint'),
  settingsCard: document.getElementById('settingsCard'),
  lockHint: document.getElementById('lockHint'),
  deskModeToggle: document.getElementById('deskModeToggle'),
  limitSegmented: document.getElementById('limitSegmented'),
  customLimitRow: document.getElementById('customLimitRow'),
  customLimitInput: document.getElementById('customLimitInput'),
  breakSegmented: document.getElementById('breakSegmented'),
  breakCustomRow: document.getElementById('breakCustomRow'),
  breakCustomInput: document.getElementById('breakCustomInput'),
  shortcutHint: document.getElementById('shortcutHint'),
  calibrateBtn: document.getElementById('calibrateBtn'),
};

// A phone number is "valid enough" once it has a plausible number of digits.
// This is a UI gate, not real validation, since nothing here actually sends a text.
function hasValidPhone(value) {
  return (value || '').replace(/\D/g, '').length >= 7;
}

function updateGating() {
  var unlocked = els.consentToggle.checked;
  els.settingsCard.classList.toggle('settings-locked', !unlocked);
  els.lockHint.hidden = unlocked;
  els.vitalsCard.classList.toggle('settings-locked', !unlocked);
  els.vitalsLockHint.hidden = unlocked;
  els.smsCard.classList.toggle('settings-locked', !unlocked);
  els.smsLockHint.hidden = unlocked;
  els.enabledToggle.disabled = !unlocked;
  els.calibrateBtn.disabled = !unlocked; // needs the camera, which consent turns on
  updateSmsAvailability();
}

// Hold-to-calibrate: the backend samples head pose for as long as the button
// is held, then takes the median as "facing the screen". One socket is kept
// open for the duration of the press and closed on release.
function wireCalibrate() {
  var btn = els.calibrateBtn;
  var ws = null;

  btn.addEventListener('pointerdown', function (e) {
    if (btn.disabled || ws) return;
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('primary');
    btn.textContent = 'Calibrating…';
    try { ws = new WebSocket(Presence.BACKEND_WS_URL); } catch (err) { release(); return; }
    ws.onopen = function () { ws.send(JSON.stringify({ type: 'calibrate:start' })); };
    ws.onerror = release; // backend not running — drop back to idle
  });

  function release() {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'calibrate:end' }));
    if (ws) ws.close();
    ws = null;
    btn.classList.remove('primary');
    btn.textContent = 'Calibrate';
  }

  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  window.addEventListener('blur', release);
}

// A second, narrower gate inside the SMS card itself: even once camera
// consent unlocks the card, the toggle stays off until there's a phone
// number to actually text.
function updateSmsAvailability() {
  var valid = hasValidPhone(els.phoneInput.value);
  els.smsToggle.disabled = !valid;
  els.smsConsentHint.textContent = valid
    ? "Presence will text this number when you've been away past your limit."
    : 'Enter a phone number to turn this on.';
}

function updateStatus(prefs) {
  var isOn = prefs.enabled && prefs.consentGranted;
  els.statusDot.classList.toggle('on', isOn);
  if (!prefs.consentGranted) {
    els.statusText.textContent = 'Presence needs camera consent first.';
  } else {
    els.statusText.textContent = isOn ? 'Presence is tracking your focus.' : 'Presence is off.';
  }
}

var savedTimer = null;
function persist(partial) {
  return Presence.savePrefs(partial).then(function (prefs) {
    els.savedFlag.classList.add('show');
    clearTimeout(savedTimer);
    savedTimer = setTimeout(function () { els.savedFlag.classList.remove('show'); }, 1200);
    updateStatus(prefs);
    return prefs;
  });
}

// A segmented-presets-plus-custom-minutes control, shared between the
// inactivity limit and the break reminder. The custom row stays in the
// layout at all times (enabled/disabled, never hidden) so that picking any
// preset never changes the popup's content height — Chrome's popup
// auto-resizes to fit content, and toggling a row's visibility used to
// trigger that resize mid-click, which is what caused the popup to flash
// blank or jump/scroll on selection.
function createLimitControl(opts) {
  function isPreset(sec) { return opts.presets.indexOf(sec) !== -1; }
  function radios() { return opts.segmentedEl.querySelectorAll('input[type="radio"]'); }

  function setCustomActive(isCustom) {
    opts.customInputEl.disabled = !isCustom;
    opts.customRowEl.classList.toggle('disabled', !isCustom);
  }

  function fill(sec) {
    if (isPreset(sec)) {
      radios().forEach(function (r) { r.checked = Number(r.value) === sec; });
      setCustomActive(false);
    } else {
      radios().forEach(function (r) { r.checked = r.value === 'custom'; });
      setCustomActive(true);
      opts.customInputEl.value = Math.max(1, Math.round(sec / 60));
    }
  }

  function wire() {
    radios().forEach(function (radio) {
      radio.addEventListener('change', function () {
        var partial = {};
        if (radio.value === 'custom') {
          setCustomActive(true);
          var minutes = Number(opts.customInputEl.value) || opts.defaultCustomMinutes;
          opts.customInputEl.value = minutes;
          partial[opts.prefKey] = minutes * 60;
        } else {
          setCustomActive(false);
          partial[opts.prefKey] = Number(radio.value);
        }
        persist(partial);
      });
    });

    var timer = null;
    opts.customInputEl.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        var minutes = Math.max(1, Math.min(180, Number(opts.customInputEl.value) || 1));
        var partial = {};
        partial[opts.prefKey] = minutes * 60;
        persist(partial);
      }, 300);
    });
  }

  return { fill: fill, wire: wire };
}

var limitControl = createLimitControl({
  presets: Presence.INACTIVITY_PRESETS,
  segmentedEl: els.limitSegmented,
  customRowEl: els.customLimitRow,
  customInputEl: els.customLimitInput,
  prefKey: 'inactivityLimitSec',
  defaultCustomMinutes: 20,
});

var breakControl = createLimitControl({
  presets: Presence.BREAK_PRESETS,
  segmentedEl: els.breakSegmented,
  customRowEl: els.breakCustomRow,
  customInputEl: els.breakCustomInput,
  prefKey: 'activeLimitSec',
  defaultCustomMinutes: 90,
});

function fillForm(prefs) {
  els.enabledToggle.checked = prefs.enabled;
  els.consentToggle.checked = prefs.consentGranted;
  els.vitalsToggle.checked = prefs.vitalsConsentGranted;
  els.peakHrInput.value = prefs.peakHeartRate == null ? '' : prefs.peakHeartRate;
  els.phoneInput.value = prefs.phoneNumber;
  els.smsToggle.checked = prefs.smsConsentGranted;
  els.deskModeToggle.checked = prefs.deskModeEnabled;

  limitControl.fill(prefs.inactivityLimitSec);
  breakControl.fill(prefs.activeLimitSec);

  updateGating();
  updateStatus(prefs);
}

function wireForm() {
  els.enabledToggle.addEventListener('change', function () {
    persist({ enabled: els.enabledToggle.checked });
  });

  els.consentToggle.addEventListener('change', function () {
    updateGating(); // instant feedback, no round trip to wait on
    var partial = { consentGranted: els.consentToggle.checked };
    if (!els.consentToggle.checked) {
      // Revoking camera consent takes away everything that depends on it.
      partial.enabled = false;
      partial.vitalsConsentGranted = false;
      partial.smsConsentGranted = false;
    }
    // Only refresh the toggles this cascade can actually change — never the
    // full form. fillForm() would also stomp on anything else the user is
    // mid-typing (e.g. the heart rate field) whose own debounced save
    // hasn't landed yet, overwriting it with a stale read.
    persist(partial).then(function (prefs) {
      els.enabledToggle.checked = prefs.enabled;
      els.vitalsToggle.checked = prefs.vitalsConsentGranted;
      els.smsToggle.checked = prefs.smsConsentGranted;
    });
  });

  els.vitalsToggle.addEventListener('change', function () {
    persist({ vitalsConsentGranted: els.vitalsToggle.checked });
  });

  var hrTimer = null;
  els.peakHrInput.addEventListener('input', function () {
    clearTimeout(hrTimer);
    hrTimer = setTimeout(function () {
      var raw = els.peakHrInput.value.trim();
      persist({ peakHeartRate: raw === '' ? null : Number(raw) });
    }, 300);
  });

  var phoneTimer = null;
  els.phoneInput.addEventListener('input', function () {
    updateSmsAvailability(); // instant feedback on whether the toggle can turn on
    clearTimeout(phoneTimer);
    phoneTimer = setTimeout(function () {
      var value = els.phoneInput.value.trim();
      var partial = { phoneNumber: value };
      if (!hasValidPhone(value) && els.smsToggle.checked) {
        // No number left to text, so the consent can't stand on its own.
        els.smsToggle.checked = false;
        partial.smsConsentGranted = false;
      }
      persist(partial);
    }, 300);
  });

  els.smsToggle.addEventListener('change', function () {
    persist({ smsConsentGranted: els.smsToggle.checked });
  });

  els.deskModeToggle.addEventListener('change', function () {
    persist({ deskModeEnabled: els.deskModeToggle.checked });
  });

  limitControl.wire();
  breakControl.wire();
}

wireForm();
wireCalibrate();
Presence.getPrefs().then(function (prefs) {
  fillForm(prefs);
  // Re-sync the backend on every open, so one started after the browser
  // (which missed the onStartup push) still learns the current consent.
  Presence.pushSettings(prefs);
});

// These two are chrome-extension-only APIs (absent in the dev-preview
// fallback used for design QA outside the extension); guard them so that
// path still renders the form via Presence.getPrefs() above.
if (window.chrome && chrome.commands) {
  chrome.commands.getAll(function (commands) {
    var cmd = commands && commands.find(function (c) { return c.name === 'toggle-tracking'; });
    if (cmd && cmd.shortcut) els.shortcutHint.textContent = cmd.shortcut + ' toggles tracking';
  });
}

if (window.chrome && chrome.storage && chrome.storage.onChanged) {
  // Stay live if prefs change elsewhere (e.g. the keyboard shortcut) while
  // the popup happens to be open.
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'sync' && changes.prefs) fillForm(changes.prefs.newValue);
  });
}
