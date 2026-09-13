import { WebSocketServer } from 'ws';
import { Session } from './session.js';
import { HeadTracker, HEAD_METRICS } from './head.js';
import { VitalsTracker, VITALS_METRICS } from './vitals.js';

// Textbelt (https://textbelt.com) needs no account or carrier registration.
// The public key 'textbelt' allows 1 text/day; a prepaid key lifts that.
const { TEXTBELT_KEY = 'textbelt', SMS_TO } = process.env;

const PORT = Number(process.env.PORT ?? 8787);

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
  if (!to) {
    console.warn('[sms] not sent — set SMS_TO (or pass `to`)');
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
  if (vitals.pulse) ws.send(JSON.stringify({ type: 'vitals', pulse: vitals.pulse }));
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'calibrate:start') head.startCalibration();
    if (msg.type === 'calibrate:end') head.endCalibration();
    if (msg.type === 'sms') sendSms(msg.text, msg.to).catch((err) => console.error('[sms] failed:', err.message));
  });
});

// Latest head reading, kept current by the tracker so the loop below can poll it.
let latestHead = { faceDetected: false, facingScreen: false };
head.on('head', (h) => { latestHead = h; broadcast({ type: 'head', ...h }); });

// Attention loop: checks every second; triggers once when the user has been
// looking away continuously for longer than INACTIVITY_LIMIT_MS, then re-arms
// after they look back.
const ATTENTION_INTERVAL_MS = 1000;
const INACTIVITY_LIMIT_MS = 10_000;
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
const PEAK_HEART_RATE = 30;  // bpm — placeholder, to be mapped per user
const BREAK_DURATION = 5;    // minutes
const BREAK_COOLDOWN_MS = 30 * 60_000;
let lastBreakAt = 0;
vitals.on('vitals', (v) => {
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

session.start();
console.log(`Server on ws://localhost:${PORT}`);
//sendSms('TEST TEXT: App Started').catch((err) => console.error('[sms] failed:', err.message));

process.on('SIGINT', async () => { await session.stop(); process.exit(0); });
