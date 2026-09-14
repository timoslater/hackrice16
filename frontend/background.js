// Service worker. This build is intentionally thin: no camera, no offscreen
// document, no classification. The popup is the entire settings surface and
// talks to chrome.storage.sync directly (via Presence.getPrefs/savePrefs) —
// this file only handles the two things that have to live outside a popup's
// short-lived page: the global keyboard shortcut, and keeping the toolbar
// badge in sync with `enabled` no matter who changed it.
importScripts('lib/constants.js');

function setBadge(prefs) {
  try {
    chrome.action.setBadgeText({ text: prefs.enabled ? 'ON' : '' });
    chrome.action.setBadgeBackgroundColor({ color: Presence.COLORS.accent });
  } catch (e) {
    console.error('Presence: setBadge failed', e);
  }
}

chrome.commands.onCommand.addListener(function (command) {
  if (command !== 'toggle-tracking') return;
  Presence.getPrefs()
    .then(function (prefs) { return Presence.savePrefs({ enabled: !prefs.enabled }); })
    .catch(function (e) { console.error('Presence toggle-tracking failed', e); });
});

chrome.runtime.onInstalled.addListener(function () {
  Presence.getPrefs()
    .then(function (prefs) { return Presence.savePrefs(prefs); }) // writes defaults merged with anything already stored
    .catch(function (e) { console.error('Presence onInstalled failed', e); });
});

chrome.runtime.onStartup.addListener(function () {
  Presence.getPrefs()
    .then(function (prefs) { setBadge(prefs); Presence.pushSettings(prefs); })
    .catch(function (e) { console.error('Presence onStartup failed', e); });
});

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area !== 'sync' || !changes.prefs) return;
  setBadge(changes.prefs.newValue);
  Presence.pushSettings(changes.prefs.newValue);
});
