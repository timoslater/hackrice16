import { WebSocketServer } from 'ws';
import { Session } from './session.js';
import { HeadTracker, HEAD_METRICS } from './head.js';
import { VitalsTracker, VITALS_METRICS } from './vitals.js';

// Textbelt (https://textbelt.com) needs no account or carrier registration.
// The public key 'textbelt' allows 1 text/day; a prepaid key lifts that.
const { TEXTBELT_KEY = 'textbelt' } = process.env;
let SMS_TO = process.env.SMS_TO;

// SMS consent from the extension. Nothing is texted while this is off, whatever
// SMS_TO holds. Off until the extension says otherwise (SMS_ENABLED=true in .env
// to override, e.g. for the standalone demo page).
let SMS_ENABLED = process.env.SMS_ENABLED === 'true';

const PORT = Number(process.env.PORT ?? 8787);

// The camera stays off until the extension grants camera consent (a `settings`
// message with CAMERA_ENABLED). Set CAMERA_ENABLED=true in .env to start it at
// boot instead, e.g. for the standalone demo page.
let CAMERA_ENABLED = process.env.CAMERA_ENABLED === 'true';

// Heart-rate consent from the extension. The SDK computes pulse whenever the
// camera runs; with this off the readings are dropped here — not broadcast,
// and never used for break texts. Off until the extension says otherwise.
let VITALS_ENABLED = process.env.VITALS_ENABLED === 'true';

// Short guidance for the SDK's validation codes; vitals are withheld until it reports kOk.
const HINTS = {
  kNoFaceFound: 'No face found', kMultipleFacesFound: 'More than one face in view',
  kFaceNotCentered: 'Center your face', kFaceTooClose: 'Move back', kFaceTooFar: 'Move closer',
  kFaceTooHigh: 'Move down', kFaceTooLow: 'Move up or tilt the camera down',
  kChestNotVisible: 'Show more of your chest', kTooDark: 'Too dark', kTooBright: 'Too bright',
  kExcessiveMotion: 'Hold still', kFrameRateTooLow: 'Camera frame rate too low', kFaceNotForward: 'Face the camera',
};

const session = new Session({
  camera: {
    deviceIndex: Number(process.env.CAMERA_INDEX ?? 0),
    width: Number(process.env.CAMERA_WIDTH ?? 1280),
    height: Number(process.env.CAMERA_HEIGHT ?? 720),
    fps: 30,
  },
  requestedMetrics: [...HEAD_METRICS, ...VITALS_METRICS],
});

/**
 * Send an SMS via Textbelt. `to` defaults to SMS_TO (E.164, e.g. +15551234567).
 * Resolves to Textbelt's response ({ textId, quotaRemaining }); throws on failure.
 */
async function sendSms(text, to = SMS_TO) {
  if (!SMS_ENABLED) {
    console.log('[sms] suppressed (SMS notifications are off):', text);
    return null;
  }
  if (!to) {
    console.warn('[sms] not sent — no phone number set');
    return null;
  }
  const res = await fetch('https://textbelt.com/text', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: to, message: text, key: TEXTBELT_KEY }),
  });
  const r = await res.json();
  if (!r.success) throw new Error(`textbelt: ${r.error}`);
  console.log(`[sms] sent to ${to}: ${r.textId} (${r.quotaRemaining} left on key)`);
  return r;
}


const head = new HeadTracker(session);
const vitals = new VitalsTracker(session);

const wss = new WebSocketServer({ port: PORT });
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(data);
};

wss.on('connection', (ws) => {
  if (VITALS_ENABLED && vitals.pulse) ws.send(JSON.stringify({ type: 'vitals', pulse: vitals.pulse }));
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'calibrate:start') head.startCalibration();
    if (msg.type === 'calibrate:end') head.endCalibration();
    if (msg.type === 'sms') sendSms(msg.text, msg.to).catch((err) => console.error('[sms] failed:', err.message));
    if (msg.type === 'settings') applySettings(msg);
  });
});

// Settings pushed by the extension (see frontend/lib/constants.js toBackendSettings).
// Fields that are absent keep their current value.
function applySettings(s) {
  if (typeof s.INACTIVITY_LIMIT_MS === 'number') INACTIVITY_LIMIT_MS = s.INACTIVITY_LIMIT_MS;
  if (typeof s.PEAK_HEART_RATE === 'number') PEAK_HEART_RATE = s.PEAK_HEART_RATE;
  if (typeof s.SMS_TO === 'string') SMS_TO = s.SMS_TO;
  if (typeof s.SMS_ENABLED === 'boolean') SMS_ENABLED = s.SMS_ENABLED;
  if (typeof s.VITALS_ENABLED === 'boolean' && s.VITALS_ENABLED !== VITALS_ENABLED) {
    VITALS_ENABLED = s.VITALS_ENABLED;
    if (!VITALS_ENABLED) broadcast({ type: 'vitals', pulse: null });
  }
  if (typeof s.CAMERA_ENABLED === 'boolean' && s.CAMERA_ENABLED !== CAMERA_ENABLED) {
    CAMERA_ENABLED = s.CAMERA_ENABLED;
    if (CAMERA_ENABLED) {
      session.start();
    } else {
      session.stop().catch((err) => console.error('[sdk] stop failed:', err.message));
      // No camera means no evidence either way: forget the last reading so the
      // attention loop doesn't keep counting (or texting) from stale state.
      latestHead = { faceDetected: false, facingScreen: false };
      armed = false;
      broadcast({ type: 'head', ...latestHead, validation: 'camera off' });
    }
  }
  console.log(`[settings] camera=${CAMERA_ENABLED} vitals=${VITALS_ENABLED} inactivity=${INACTIVITY_LIMIT_MS}ms peakHr=${PEAK_HEART_RATE} sms=${SMS_ENABLED} smsTo=${SMS_TO || '(none)'}`);
}

// Latest head reading, kept current by the tracker so the loop below can poll it.
let latestHead = { faceDetected: false, facingScreen: false };
head.on('head', (h) => { latestHead = h; broadcast({ type: 'head', ...h }); });

// Attention loop: checks every second; triggers once when the user has been
// looking away continuously for longer than INACTIVITY_LIMIT_MS, then re-arms
// after they look back.
const ATTENTION_INTERVAL_MS = 1000;
let INACTIVITY_LIMIT_MS = 10_000;
let awaySince = null;   // when the current look-away started, or null while facing the screen
let triggered = false;  // whether this look-away has already fired
let armed = false;      // set once the user has been seen facing the screen; until then
                        // "no face" just means the camera/SDK is still starting up
setInterval(() => {
  const lookingAway = !latestHead.faceDetected || !latestHead.facingScreen;

  if (!lookingAway) {
    armed = true;
    awaySince = null;
    triggered = false;
    broadcast({ type: 'away', seconds: 0 });
    return;
  }
  if (!armed) return;
  awaySince ??= Date.now();
  broadcast({ type: 'away', seconds: Math.round((Date.now() - awaySince) / 1000) });
  if (triggered || Date.now() - awaySince < INACTIVITY_LIMIT_MS) return;
  triggered = true;

  const awaySeconds = Math.round((Date.now() - awaySince) / 1000);
  console.log(`[attention] user has been looking away for ${awaySeconds}s`);
  sendSms(`You've been looking away from your screen for ${awaySeconds}s — time to refocus?`)
    .catch((err) => console.error('[sms] failed:', err.message));
}, ATTENTION_INTERVAL_MS);

// Break reminder: texts when a stable pulse reading exceeds PEAK_HEART_RATE,
// then not again until BREAK_COOLDOWN_MS has passed.
let PEAK_HEART_RATE = 30;    // bpm — overridden by the extension's heart-rate setting
const BREAK_DURATION = 5;    // minutes
const BREAK_COOLDOWN_MS = 30 * 60_000;
let lastBreakAt = 0;
vitals.on('vitals', (v) => {
  if (!VITALS_ENABLED) return;
  broadcast({ type: 'vitals', ...v });

  const pulse = v.pulse;
  if (!pulse?.stable || pulse.value <= PEAK_HEART_RATE) return;
  if (Date.now() - lastBreakAt < BREAK_COOLDOWN_MS) return;
  lastBreakAt = Date.now();

  console.log(`[break] pulse ${Math.round(pulse.value)} bpm is above peak ${PEAK_HEART_RATE} bpm`);
  sendSms(`Your heart rate is ${Math.round(pulse.value)} bpm — take a ${BREAK_DURATION}-minute break.`)
    .catch((err) => console.error('[sms] failed:', err.message));
});

session.on('validation', (name) => broadcast({ type: 'validation', name, hint: HINTS[name] ?? '' }));
for (const src of [session, head]) src.on('info', (msg) => console.log('[sdk]', msg));
session.on('error', (err) => console.error('[sdk] error', err.code, err.message));

if (CAMERA_ENABLED) session.start();
console.log(`Server on ws://localhost:${PORT} — camera ${CAMERA_ENABLED ? 'on' : 'off until consent is granted'}`);
//sendSms('TEST TEXT: App Started').catch((err) => console.error('[sms] failed:', err.message));

process.on('SIGINT', async () => { await session.destroy(); process.exit(0); });
