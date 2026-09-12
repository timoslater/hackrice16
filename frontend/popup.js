// Popup. This IS the settings surface now — consent, on/off, and
// preferences all in one page. It reads/writes chrome.storage.sync directly
// via Presence.getPrefs/savePrefs; there's no separate page to open and
// nothing to message, so there's no cross-context handoff left to race or fail.
var PRESETS = Presence.INACTIVITY_PRESETS; // [30, 60, 600]

var els = {
  savedFlag: document.getElementById('savedFlag'),
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  enabledToggle: document.getElementById('enabledToggle'),
  consentToggle: document.getElementById('consentToggle'),
  vitalsCard: document.getElementById('vitalsCard'),
  vitalsLockHint: document.getElementById('vitalsLockHint'),
  vitalsToggle: document.getElementById('vitalsToggle'),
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
  shortcutHint: document.getElementById('shortcutHint'),
};

function isPreset(sec) { return PRESETS.indexOf(sec) !== -1; }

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
  updateSmsAvailability();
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

// The custom-minutes row stays in the layout at all times (enabled/disabled,
// never hidden) so that picking any preset never changes the popup's
// content height. Chrome's popup auto-resizes to fit content, and toggling
// this row's visibility used to trigger that resize mid-click, which is
// what caused the popup to flash blank or jump/scroll on selection.
function setCustomLimitActive(isCustom) {
  els.customLimitInput.disabled = !isCustom;
  els.customLimitRow.classList.toggle('disabled', !isCustom);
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

function fillForm(prefs) {
  els.enabledToggle.checked = prefs.enabled;
  els.consentToggle.checked = prefs.consentGranted;
  els.vitalsToggle.checked = prefs.vitalsConsentGranted;
  els.phoneInput.value = prefs.phoneNumber;
  els.smsToggle.checked = prefs.smsConsentGranted;
  els.deskModeToggle.checked = prefs.deskModeEnabled;

  var radios = els.limitSegmented.querySelectorAll('input[name="inactivityPreset"]');
  if (isPreset(prefs.inactivityLimitSec)) {
    radios.forEach(function (r) { r.checked = Number(r.value) === prefs.inactivityLimitSec; });
    setCustomLimitActive(false);
  } else {
    radios.forEach(function (r) { r.checked = r.value === 'custom'; });
    setCustomLimitActive(true);
    els.customLimitInput.value = Math.max(1, Math.round(prefs.inactivityLimitSec / 60));
  }

  updateGating();
  updateStatus(prefs);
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
    persist(partial).then(fillForm);
  });

  els.vitalsToggle.addEventListener('change', function () {
    persist({ vitalsConsentGranted: els.vitalsToggle.checked });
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

  els.limitSegmented.querySelectorAll('input[name="inactivityPreset"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (radio.value === 'custom') {
        setCustomLimitActive(true);
        var minutes = Number(els.customLimitInput.value) || 20;
        els.customLimitInput.value = minutes;
        persist({ inactivityLimitSec: minutes * 60 });
      } else {
        setCustomLimitActive(false);
        persist({ inactivityLimitSec: Number(radio.value) });
      }
    });
  });

  var customTimer = null;
  els.customLimitInput.addEventListener('input', function () {
    clearTimeout(customTimer);
    customTimer = setTimeout(function () {
      var minutes = Math.max(1, Math.min(180, Number(els.customLimitInput.value) || 1));
      persist({ inactivityLimitSec: minutes * 60 });
    }, 300);
  });
}

wireForm();
Presence.getPrefs().then(fillForm);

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
