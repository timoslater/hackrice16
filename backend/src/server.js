import { WebSocketServer } from 'ws';
import { Session } from './session.js';
import { HeadTracker, HEAD_METRICS } from './head.js';
import { VitalsTracker, VITALS_METRICS } from './vitals.js';

const PORT = Number(process.env.PORT ?? 8787);

// Short guidance for the SDK's validation codes; vitals are withheld until it reports kOk.
const HINTS = {
  kNoFaceFound: 'No face found', kMultipleFacesFound: 'More than one face in view',
  kFaceNotCentered: 'Center your face', kFaceTooClose: 'Move back', kFaceTooFar: 'Move closer',
  kFaceTooHigh: 'Move down', kFaceTooLow: 'Move up or tilt the camera down',
  kChestNotVisible: 'Show more of your chest for breathing', kTooDark: 'Too dark', kTooBright: 'Too bright',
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
const head = new HeadTracker(session);
const vitals = new VitalsTracker(session);

const wss = new WebSocketServer({ port: PORT });
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(data);
};

wss.on('connection', (ws) => {
  if (vitals.pulse || vitals.breathing) ws.send(JSON.stringify({ type: 'vitals', pulse: vitals.pulse, breathing: vitals.breathing }));
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'calibrate:start') head.startCalibration();
    if (msg.type === 'calibrate:end') head.endCalibration();
  });
});

head.on('head', (h) => broadcast({ type: 'head', ...h }));
session.on('validation', (name) => broadcast({ type: 'validation', name, hint: HINTS[name] ?? '' }));
vitals.on('vitals', (v) => broadcast({ type: 'vitals', ...v }));
for (const src of [session, head]) src.on('info', (msg) => console.log('[sdk]', msg));
session.on('error', (err) => console.error('[sdk] error', err.code, err.message));

session.start();
console.log(`Server on ws://localhost:${PORT}`);

process.on('SIGINT', async () => { await session.stop(); process.exit(0); });
