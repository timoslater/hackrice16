import { EventEmitter } from 'node:events';

export const VITALS_METRICS = [15]; // PULSE_RATE

/**
 * Emits `vitals` → { pulse } whenever the SDK delivers a new pulse sample.
 * pulse is { value, confidence, stable, timestamp } or null before the first
 * reading. `stable` is the SDK's own flag: within ±3 bpm (confidence ≥ 40).
 */
export class VitalsTracker extends EventEmitter {
  constructor(session) {
    super();
    this.pulse = null;
    session.on('metrics', (m) => this._onMetrics(m));
  }

  _onMetrics(m) {
    const s = m.cardio?.pulseRate?.at(-1);
    if (!s || String(s.timestamp) === this.pulse?.timestamp) return;
    this.pulse = { value: s.value, confidence: s.confidence, stable: !!s.stable, timestamp: String(s.timestamp) };
    this.emit('vitals', { pulse: this.pulse });
  }
}
