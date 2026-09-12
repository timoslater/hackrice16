import { WebSocketServer } from 'ws';
import { HeadTracker } from './head.js';

const PORT = Number(process.env.PORT ?? 8787);

const tracker = new HeadTracker({
  camera: {
    deviceIndex: Number(process.env.CAMERA_INDEX ?? 0),
    width: Number(process.env.CAMERA_WIDTH ?? 1280),
    height: Number(process.env.CAMERA_HEIGHT ?? 720),
    fps: 30,
  },
});

const wss = new WebSocketServer({ port: PORT });
const broadcast = (msg) => {
  const data = JSON.stringify(msg);
  for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(data);
};

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'calibrate:start') tracker.startCalibration();
    if (msg.type === 'calibrate:end') tracker.endCalibration();
  });
});

tracker.on('head', (h) => broadcast({ type: 'head', ...h }));
tracker.on('info', (msg) => console.log('[head]', msg));
tracker.on('error', (err) => console.error('[sdk] error', err.code, err.message));

tracker.start();
console.log(`Head-pose server on ws://localhost:${PORT}`);

process.on('SIGINT', async () => { await tracker.stop(); process.exit(0); });
