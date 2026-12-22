// Simulated DualShock 4 for the demo: a HID device in memory that performs whatever the open test asks for.
// It feeds the same parser and grading as a real controller. Nothing it produces is saved or counted.
import { ctx } from './core.js';

const HAT_IDLE = 8;
const PRESSES = [[0x28], [0x48], [0x18], [0x88], [8, 1], [8, 2], [8, 4], [8, 8], [8, 16], [8, 32], [8, 64], [8, 128], [0], [2], [4], [6], [8, 0, 1], [8, 0, 2]]; // bytes 4-6 per button
const REST = { lx: 128, ly: 128, rx: 129, ry: 127, b4: HAT_IDLE, b5: 0, b6: 0, l2: 0, r2: 0, gyro: [0, 0, 0], touches: [] };
const pull = x => Math.round(255 * Math.sin(Math.min(Math.PI, Math.max(0, x))));
const circle = (a, r) => [128 + Math.round(r * Math.cos(a)), 128 + Math.round(r * Math.sin(a))];
const pressCross = t => (t % 2.5 > 1.6 && t % 2.5 < 1.8 ? { b4: 0x28 } : {});

// What the hands do in each test, t seconds after it opened.
const ACTS = {
  identity: pressCross, rumble: pressCross, lightbar: t => pressCross(t - 2.5),
  buttons(t) {
    const i = Math.floor(t / 0.45) % PRESSES.length, [b4, b5 = 0, b6 = 0] = PRESSES[i];
    return t % 0.45 < 0.33 ? { b4, b5, b6, l2: i === 6 ? 255 : 0, r2: i === 7 ? 255 : 0 } : {};
  },
  triggers(t) { const l2 = pull(t * 1.4), r2 = pull((t - 1.6) * 1.4); return { l2, r2, b5: (l2 > 40 ? 4 : 0) | (r2 > 40 ? 8 : 0) }; },
  sticks(t) { const [lx, ly] = circle(t * 2.2, 126), [rx, ry] = circle(-t * 2.2, 125); return { lx, ly, rx, ry }; },
  return: t => (t % 1.2 < 0.45 ? { [Math.floor(t / 1.2) % 2 ? 'rx' : 'lx']: 250 } : {}),
  touchpad(t) {
    const row = Math.floor(t / 1.5), p = t % 1.5 / 1.5;
    return { touches: row < 4 ? [{ x: Math.round((row % 2 ? 1 - p : p) * 1900) + 5, y: 120 + row * 235 }] : [{ x: 600, y: 470 }, { x: 1300, y: 470 }] };
  },
  motion(t) { const gyro = [0, 0, 0]; gyro[Math.floor(t / 1.6) % 3] = Math.round(140 * Math.sin(t * 5)); return { gyro }; },
};

function feature(id) {
  const b = new Uint8Array({ 0x02: 37, 0xA3: 49, 0x81: 8 }[id] || 0), d = new DataView(b.buffer);
  if (!b.length) throw new Error('unsupported');
  b[0] = id;
  if (id === 0xA3) { b.set(new TextEncoder().encode('Sep 21 2018'), 1); b.set(new TextEncoder().encode('04:50:51'), 17); b[0x22] = 1; b.set([0x0C, 0xB4, 1, 0, 0, 0, 0x0A, 0xA0, 0x10, 0x20], 0x23); }
  if (id === 0x02) [0, 0, 0, 8640, -8640, 8640, -8640, 8640, -8640, 540, 540, 8192, -8192, 8192, -8192, 8192, -8192].forEach((v, i) => d.setInt16(1 + i * 2, v, true));
  return d;
}

const device = {
  vendorId: 0x054C, productId: 0x09CC, productName: 'Demo', opened: true,
  collections: [{ usagePage: 1, inputReports: [{ reportId: 1 }], featureReports: [0x02, 0xA3, 0x81].map(reportId => ({ reportId })) }],
  async sendReport() {}, async close() {}, async receiveFeatureReport(id) { return feature(id); },
};

let timer = 0;
export async function plugIn() {
  await ctx.hid.dev?.close().catch(() => {}); // a real controller must not mix its reports in
  let n = 0, open = '', t0 = 0;
  ctx.hid.dev = device; ctx.hid.timedOut = false; ctx.transport = null; ctx.cal = null;
  clearInterval(timer);
  timer = setInterval(() => {
    const now = performance.now(), id = ctx.result ? '' : ctx.step?.id || '';
    if (id !== open) { open = id; t0 = now; }
    const t = (now - t0) / 1000 - 0.8; // time to read the instruction
    const s = { ...REST, ...(t > 0 ? ACTS[id]?.(t) : {}) };
    const d = new DataView(new ArrayBuffer(63));
    [s.lx, s.ly, s.rx, s.ry, s.b4, s.b5, s.b6 | (++n & 63) << 2, s.l2, s.r2].forEach((v, i) => d.setUint8(i, v));
    s.gyro.forEach((g, i) => d.setInt16(12 + i * 2, g * 16 + Math.round(Math.random() * 4 - 2), true)); // sensor noise
    d.setInt16(20, 8192, true); d.setUint8(29, 0x18); // 1 g on Y; cable in, charging
    d.setUint8(34, 0x80); d.setUint8(38, 0x80);
    s.touches.forEach(({ x, y }, i) => { const o = 34 + i * 4; d.setUint8(o, i + 1); d.setUint8(o + 1, x & 255); d.setUint8(o + 2, x >> 8 | (y & 15) << 4); d.setUint8(o + 3, y >> 4); });
    ctx.hid.onInput?.({ reportId: 1, data: d, device, timeStamp: now });
  }, 8);
}
export function unplug() { clearInterval(timer); if (ctx.hid.dev === device) ctx.hid.dev = null; ctx.S = null; ctx.transport = null; }
