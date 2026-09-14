import { EventEmitter } from 'node:events';
import { SmartSpectraSDK, ValidationCode, decodeMetrics } from '@smartspectra/node-sdk';

/**
 * One SmartSpectra session shared by every tracker: the SDK owns the camera,
 * so there can be only one instance. Emits:
 *   'metrics'    — decoded metrics payload
 *   'validation' — SDK validation code name (kOk, kNoFaceFound, kTooDark, ...) when it changes
 *   'info' / 'error'
 */
export class Session extends EventEmitter {
  constructor({ apiKey = process.env.SMARTSPECTRA_API_KEY, camera = {}, requestedMetrics }) {
    super();
    if (!apiKey) throw new Error('SMARTSPECTRA_API_KEY is not set');
    this.camera = camera;
    this.validation = null;
    this.running = false;
    this._inputSet = false;

    this.sdk = new SmartSpectraSDK({ apiKey, requestedMetrics });
    this.sdk.on('metrics', (buf) => this.emit('metrics', decodeMetrics(buf)));
    this.sdk.on('error', (code, message) => {
      if (this._stopping) return; // the SDK reports an invalid-state error while tearing down a stop() we asked for
      this.emit('error', Object.assign(new Error(message), { code }));
    });

    const codeName = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
    this.sdk.on('validationStatus', (code, _ts, hint) => {
      const name = codeName[code] ?? String(code);
      if (name === this.validation) return;
      this.validation = name;
      this.emit('info', `${name}${hint ? ` — ${hint}` : ''}`);
      this.emit('validation', name);
    });
  }

  /** Open the camera and begin processing. No-op if already running. */
  start() {
    if (this.running) return this;
    // The input source is configured once; after a clean stop(), start()
    // reuses the SDK's existing pipeline.
    if (!this._inputSet) { this.sdk.useCamera(this.camera); this._inputSet = true; }
    this.sdk.start();
    this.running = true;
    this.validation = null;
    this.emit('info', 'camera started');
    return this;
  }

  /** Release the camera and stop processing; start() can be called again later. */
  async stop() {
    if (!this.running) return;
    this.running = false;
    this._stopping = true;
    try { await this.sdk.stopAsync(); } finally { this._stopping = false; }
    this.emit('info', 'camera stopped');
  }

  /** Stop and tear down the SDK for process exit. */
  async destroy() {
    await this.stop();
    await this.sdk.destroy();
  }
}
