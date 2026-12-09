// Device-agnostic WebHID wrapper: error mapping, serialized feature reads with timeouts,
// descriptor gating. SAFETY: exposes GET feature reports and output reports only.
// There is deliberately no sendFeatureReport here, so nothing can write controller memory.
import { sleep } from './util.js';

export class Hid {
  constructor() {
    this.dev = null;
    this.onInput = null;
    this.onDisconnect = null;
    this.queue = Promise.resolve();
    this.timedOut = false;
    navigator.hid?.addEventListener('disconnect', e => {
      if (e.device !== this.dev) return;
      this.dev = null;
      this.onDisconnect?.();
    });
  }

  static supported() { return 'hid' in navigator && window.isSecureContext; }

  // Returns { device } or { error: 'cancel' | 'security' | 'open' | 'unknown-device' }.
  async request(filters) {
    let device;
    try { [device] = await navigator.hid.requestDevice({ filters }); }
    catch (e) { return { error: e.name === 'SecurityError' ? 'security' : 'cancel' }; }
    if (!device) return { error: 'cancel' };
    if (!filters.some(f => f.vendorId === device.vendorId && f.productId === device.productId)) return { error: 'unknown-device' };
    try { if (!device.opened) await device.open(); }
    catch (e) { return { error: 'open', detail: e.message }; }
    if (this.dev && this.dev !== device) await this.dev.close().catch(() => {});
    this.dev = device;
    this.timedOut = false;
    device.oninputreport = e => this.onInput?.(e);
    return { device };
  }

  // Whether the HID descriptor declares this feature report. Unknown descriptor => assume yes.
  hasFeature(id) {
    const cols = this.dev?.collections || [];
    const all = cols.flatMap(c => c.featureReports || []);
    return !all.length || all.some(r => r.reportId === id);
  }

  featureIds() {
    return [...new Set((this.dev?.collections || []).flatMap(c => (c.featureReports || []).map(r => r.reportId)))];
  }

  // Serialized GET feature report. Resolves { data } or { error: 'unsupported'|'timeout'|'disconnected'|'failed' }.
  getFeature(id, ms = 1000) {
    const run = async () => {
      if (!this.dev) return { error: 'disconnected' };
      if (!this.hasFeature(id)) return { error: 'unsupported' };
      let timer;
      try {
        const data = await Promise.race([
          this.dev.receiveFeatureReport(id),
          new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), ms); }),
        ]);
        return { data };
      } catch (e) {
        if (!this.dev) return { error: 'disconnected' };
        if (e.message === 'timeout') { this.timedOut = true; return { error: 'timeout' }; }
        return { error: 'failed' };
      } finally { clearTimeout(timer); }
    };
    const p = this.queue.then(run);
    this.queue = p.then(() => sleep(10));
    return p;
  }

  async send(reportId, data) { if (this.dev) await this.dev.sendReport(reportId, data); }
}

// Feature report DataViews usually include the report ID at byte 0 in Chrome. Strip it when present.
export function featureBody(res, id, minLen) {
  const dv = res?.data;
  if (!dv) return null;
  const b = dv.byteLength > 0 && dv.getUint8(0) === id ? new DataView(dv.buffer, dv.byteOffset + 1, dv.byteLength - 1) : dv;
  return b.byteLength >= minLen ? b : null;
}
