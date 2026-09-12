import { EventEmitter } from 'node:events';

export const VITALS_METRICS = [2, 15]; // BREATHING_RATE, PULSE_RATE

/**
 * Emits `vitals` → { pulse, breathing } whenever either updates. Each is
 * { value, confidence, stable, timestamp } or null before the first reading.
 * `stable` is the SDK's own flag: pulse within ±3 bpm (confidence ≥ 40),
 * breathing within ±1 br/min (confidence ≥ 45).
 */
export class VitalsTracker extends EventEmitter {
  constructor(session) {
    super();
    this.pulse = null;
    this.breathing = null;
    session.on('metrics', (m) => this._onMetrics(m));
  }

  _onMetrics(m) {
    const pulse = m.cardio?.pulseRate?.at(-1);
    const breathing = m.breathing?.rate?.at(-1);
    let changed = false;
    if (pulse && String(pulse.timestamp) !== this.pulse?.timestamp) { this.pulse = pick(pulse); changed = true; }
    if (breathing && String(breathing.timestamp) !== this.breathing?.timestamp) { this.breathing = pick(breathing); changed = true; }
    if (changed) this.emit('vitals', { pulse: this.pulse, breathing: this.breathing });
  }
}

const pick = (s) => ({ value: s.value, confidence: s.confidence, stable: !!s.stable, timestamp: String(s.timestamp) });
