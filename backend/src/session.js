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

    this.sdk = new SmartSpectraSDK({ apiKey, requestedMetrics });
    this.sdk.on('metrics', (buf) => this.emit('metrics', decodeMetrics(buf)));
    this.sdk.on('error', (code, message) => this.emit('error', Object.assign(new Error(message), { code })));

    const codeName = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
    this.sdk.on('validationStatus', (code, _ts, hint) => {
      const name = codeName[code] ?? String(code);
      if (name === this.validation) return;
      this.validation = name;
      this.emit('info', `${name}${hint ? ` — ${hint}` : ''}`);
      this.emit('validation', name);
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
}
