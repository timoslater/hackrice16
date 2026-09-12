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
  settingsCard: document.getElementById('settingsCard'),
  lockHint: document.getElementById('lockHint'),
  deskModeToggle: document.getElementById('deskModeToggle'),
  limitSegmented: document.getElementById('limitSegmented'),
  customLimitRow: document.getElementById('customLimitRow'),
  customLimitInput: document.getElementById('customLimitInput'),
  shortcutHint: document.getElementById('shortcutHint'),
};

function isPreset(sec) { return PRESETS.indexOf(sec) !== -1; }

function updateGating() {
  var unlocked = els.consentToggle.checked;
  els.settingsCard.classList.toggle('settings-locked', !unlocked);
  els.lockHint.hidden = unlocked;
  els.vitalsCard.classList.toggle('settings-locked', !unlocked);
  els.vitalsLockHint.hidden = unlocked;
  els.enabledToggle.disabled = !unlocked;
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
  els.deskModeToggle.checked = prefs.deskModeEnabled;

  var radios = els.limitSegmented.querySelectorAll('input[name="inactivityPreset"]');
  if (isPreset(prefs.inactivityLimitSec)) {
    radios.forEach(function (r) { r.checked = Number(r.value) === prefs.inactivityLimitSec; });
    els.customLimitRow.hidden = true;
  } else {
    radios.forEach(function (r) { r.checked = r.value === 'custom'; });
    els.customLimitRow.hidden = false;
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
    }
    persist(partial).then(fillForm);
  });

  els.vitalsToggle.addEventListener('change', function () {
    persist({ vitalsConsentGranted: els.vitalsToggle.checked });
  });

  els.deskModeToggle.addEventListener('change', function () {
    persist({ deskModeEnabled: els.deskModeToggle.checked });
  });

  els.limitSegmented.querySelectorAll('input[name="inactivityPreset"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (radio.value === 'custom') {
        els.customLimitRow.hidden = false;
        var minutes = Number(els.customLimitInput.value) || 20;
        els.customLimitInput.value = minutes;
        els.customLimitInput.focus();
        persist({ inactivityLimitSec: minutes * 60 });
      } else {
        els.customLimitRow.hidden = true;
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
