import { EventEmitter } from 'node:events';
import { SmartSpectraSDK, ValidationCode, decodeMetrics } from '@smartspectra/node-sdk';

const FACE_LANDMARKS = 11; // SmartSpectra metric code; EXPRESSIONS (14) needs a Vulkan GPU, so it's not requested

// MediaPipe Face Mesh indices (the SDK returns the 478-point refined mesh).
const NOSE_TIP = 1, CHIN = 152, LEFT_EYE_OUTER = 33, RIGHT_EYE_OUTER = 263;

// Approximate face proportions used to turn 2D landmark offsets into angles:
// nose protrusion is ~0.4 of the outer-eye span and ~0.23 of eye-line-to-chin.
const NOSE_DEPTH_PER_EYE_SPAN = 0.4;
const NOSE_DEPTH_PER_FACE_HEIGHT = 0.23;
const deg = (rad) => (rad * 180) / Math.PI;

/** Raw yaw/pitch ratios from where the nose tip sits relative to the eye line and chin. */
function nosePose(p) {
  const nose = p[NOSE_TIP], chin = p[CHIN], le = p[LEFT_EYE_OUTER], re = p[RIGHT_EYE_OUTER];
  const mx = (le.x + re.x) / 2, my = (le.y + re.y) / 2;
  const eyeSpan = Math.hypot(re.x - le.x, re.y - le.y) || 1e-6;
  const faceH = Math.hypot(chin.x - mx, chin.y - my) || 1e-6;
  return { yaw: (nose.x - mx) / eyeSpan, pitch: (nose.y - my) / faceH };
}

/**
 * Emits `head` → { yaw, pitch, facingScreen, faceDetected, calibrated, calibrating }.
 * yaw/pitch are approximate degrees relative to the calibrated "facing the
 * screen" pose, from the user's perspective: yaw > 0 = turned to their right,
 * pitch > 0 = tilted down. facingScreen is true when both are within `maxAngle`.
 */
export class HeadTracker extends EventEmitter {
  constructor({
    apiKey = process.env.SMARTSPECTRA_API_KEY,
    camera = {},
    maxAngle = 15,     // degrees of yaw or pitch still counted as facing the screen
    smoothing = 0.2,   // EMA alpha; lower = smoother but laggier
  } = {}) {
    super();
    if (!apiKey) throw new Error('SMARTSPECTRA_API_KEY is not set');
    Object.assign(this, { camera, maxAngle, smoothing });
    this.baseline = null;  // raw { yaw, pitch } while facing the screen
    this.smoothed = null;
    this._calib = null;
    this._lastTs = null;

    this.sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: [FACE_LANDMARKS] });
    this.sdk.on('metrics', (buf) => this._onMetrics(decodeMetrics(buf)));
    this.sdk.on('error', (code, message) => this.emit('error', Object.assign(new Error(message), { code })));
    // Surface the SDK's own diagnosis (no face, too dark, ...) so silence is explainable.
    const codeName = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
    this.sdk.on('validationStatus', (code, _ts, hint) => {
      const name = codeName[code] ?? String(code);
      if (name !== this._validation) { this._validation = name; this.emit('info', `${name}${hint ? ` — ${hint}` : ''}`); }
      if (code !== ValidationCode.kOk) this.emit('head', { faceDetected: false, facingScreen: false, validation: name });
    });
  }

  start() {
    this.sdk.useCamera(this.camera).start();
    return this;
  }

  async stop() {
    await this.sdk.stopAsync();
    await this.sdk.destroy();
  }

  /** Begin collecting samples; the user should be facing the screen. */
  startCalibration() {
    this._calib = { yaw: [], pitch: [] };
    this.emit('info', 'calibrating — face the screen');
  }

  /** Stop collecting; the median of the samples becomes the zero pose. */
  endCalibration() {
    const c = this._calib;
    this._calib = null;
    if (!c || c.yaw.length < 5) {
      return this.emit('info', `calibration discarded: ${c?.yaw.length ?? 0} samples (face not tracked — last SDK status: ${this._validation ?? 'none'})`);
    }
    const med = (v) => v.sort((a, b) => a - b)[v.length >> 1];
    this.baseline = { yaw: med(c.yaw), pitch: med(c.pitch) };
    this.emit('info', `calibrated from ${c.yaw.length} samples: ${JSON.stringify(this.baseline)}`);
  }

  _onMetrics(metrics) {
    const lm = metrics?.face?.landmarks?.at(-1);
    const p = lm?.value;
    if (!p || p.length !== 478 || !lm.stable) return this.emit('head', { faceDetected: false, facingScreen: false });
    if (String(lm.timestamp) === this._lastTs) return; // SDK re-sends the last frame; skip duplicates
    this._lastTs = String(lm.timestamp);

    const raw = nosePose(p);
    const a = this.smoothing, s = this.smoothed ?? raw;
    this.smoothed = { yaw: s.yaw + a * (raw.yaw - s.yaw), pitch: s.pitch + a * (raw.pitch - s.pitch) };
    if (this._calib) { this._calib.yaw.push(raw.yaw); this._calib.pitch.push(raw.pitch); }

    // Angles relative to baseline. The camera sees the user un-mirrored, so a
    // turn to the user's right moves the nose to the image's left: negate yaw.
    const b = this.baseline ?? { yaw: 0, pitch: 0.45 }; // typical resting nose position until calibrated
    const yaw = -deg(Math.atan((this.smoothed.yaw - b.yaw) / NOSE_DEPTH_PER_EYE_SPAN));
    const pitch = deg(Math.atan((this.smoothed.pitch - b.pitch) / NOSE_DEPTH_PER_FACE_HEIGHT));
    this.emit('head', {
      yaw, pitch,
      facingScreen: !!this.baseline && Math.abs(yaw) <= this.maxAngle && Math.abs(pitch) <= this.maxAngle,
      faceDetected: true, calibrated: !!this.baseline, calibrating: !!this._calib,
    });
  }
}
