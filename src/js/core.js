// Shared state, test bookkeeping, step runner, connection and storage.
// SAFETY: only reads (GET feature reports) and volatile output reports (rumble + LED) via hid.js.
import { $, esc, sleep, lsGet, lsSet } from './util.js';
import { t } from './i18n.js';
import { Hid } from './hid.js';
import ds4 from './devices/ds4.js';

// ---- Tunable limits (8-bit sticks, center = 128). Adjust here if needed. ----
export const LIMITS = {
  stickDrift:   { pass: 6, warn: 12 },     // |mean - 128| at rest
  stickNoise:   { pass: 3, warn: 6 },      // peak-to-peak at rest
  stickCirc:    { pass: 8, warn: 15 },     // % mean deviation from median radius
  stickRange:   { pass: 120, warn: 100 },  // worst-sector max radius (higher is better)
  stickReturn:  { pass: 8, warn: 14 },     // offset 500 ms after release
  trigRest:     { pass: 5, warn: 15 },
  trigMax:      { pass: 250, warn: 235 },
  gyroRestMean: { pass: 3, warn: 8 },      // deg/s
  gyroRestStd:  { pass: 1, warn: 2.5 },    // deg/s
  gyroMotion:   { pass: 100, warn: 30 },   // deg/s reached per axis
  accelErr:     { pass: 0.10, warn: 0.20 },// | |a| - 1 g |
  touchCover:   { pass: 90, warn: 70 },    // %
  usbDropPct:   { pass: 0.5, warn: 2 },    // % of frames lost (device frame counter)
  btDropPct:    { pass: 2, warn: 5 },
  btHz:         { pass: 60, warn: 30 },
};

// [key, tier]. Names come from i18n "test.<key>".
export const TESTS = [
  ['buttons', 'crit'], ['triggers', 'crit'],
  ['l_drift', 'crit'], ['l_noise', 'crit'], ['l_range', 'crit'], ['l_circ', 'crit'], ['l_return', 'crit'],
  ['r_drift', 'crit'], ['r_noise', 'crit'], ['r_range', 'crit'], ['r_circ', 'crit'], ['r_return', 'crit'],
  ['usb', 'crit'], ['charging', 'crit'],
  ['touchpad', 'sec'], ['gyro', 'sec'], ['accel', 'sec'], ['rumble_l', 'sec'], ['rumble_r', 'sec'],
  ['lightbar', 'sec'], ['bt', 'sec'], ['battery', 'sec'], ['battery_health', 'info'],
];

// Values/details are stored language-neutral: a plain string, or { k: i18nKey, v: vars }.
export const txt = x => x == null ? '' : typeof x === 'string' ? x : t(x.k, x.v);
export const L = (k, v) => ({ k, v });

export const ctx = {
  device: ds4, hid: new Hid(),
  transport: null, cal: null, S: null, link: null, led: [0, 0, 0],
  cur: null, session: lsGet('ct-session', []).filter(c => c.cls), registry: {}, storage: 'browser',
  pad: null, onReport: null, step: null, stepIdx: -1, queue: null, steps: [],
  hooks: { finish: () => {}, render: () => {} },
};

export const save = () => { if (!lsSet('ct-session', ctx.session)) warnStorage(); };
let storageWarned = false;
function warnStorage() { if (!storageWarned) { storageWarned = true; banner(t('err.storage')); } }

export function T(key, status, value, detail = '') { ctx.cur.tests[key] = { status, value, detail }; save(); }
export function E(key, ev) { ctx.cur.evidence[key] = ev; save(); }
export const missingTests = c => TESTS.filter(([k]) => k !== 'battery_health' && c.tests[k]?.status === 'na').map(([k]) => k);

// ---- UI primitives for steps ----
export const ui = {
  status: h => { const el = $('#readout'); if (el) el.innerHTML = h; },
  instr: h => { const el = $('#instr'); if (el) el.innerHTML = h; },
  hero: h => { const el = $('#hero'); if (el) el.innerHTML = h; },
  actions(list) {
    const a = $('#actions'); if (!a) return;
    a.innerHTML = '';
    for (const [label, fn, primary] of list) {
      const b = document.createElement('button');
      b.textContent = label; b.className = primary ? 'btn primary' : 'btn'; b.onclick = fn;
      a.appendChild(b);
    }
  },
  std(extra = []) {
    const s = ctx.step;
    ui.actions([...extra, ...(s.finish ? [[t('act.finishMeasured'), () => { s.finish(); next(); }]] : []), [t('act.skip'), skip]]);
  },
};

export function banner(msg, actions = []) {
  const b = $('#banner'); if (!b) return;
  b.hidden = false;
  b.innerHTML = `<p>${msg}</p>`;
  for (const [label, fn] of actions) { const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = label; btn.onclick = fn; b.appendChild(btn); }
  const x = document.createElement('button'); x.className = 'btn ghost'; x.textContent = t('act.dismiss'); x.onclick = hideBanner; b.appendChild(x);
}
export const hideBanner = () => { const b = $('#banner'); if (b) b.hidden = true; };

// ---- Step runner. Each step gets a token; async work and timers check it so a skip never leaks. ----
let token = 0;
export const stepToken = () => token;
export const alive = tok => tok === token;
export const later = (fn, ms) => { const tok = token; return setTimeout(() => alive(tok) && fn(), ms); };

export function go(i) {
  ctx.step?.leave?.();
  token++;
  ctx.onReport = null; answer = null;
  ctx.stepIdx = i; const s = ctx.step = ctx.steps[i];
  s.finish = null; s.draw = null; s.onDisconnect = null;
  ctx.pad?.setCallouts([]); ctx.pad?.setShake(0); ctx.pad?.setImu(false); ctx.pad?.setTurntable(false);
  ctx.pad?.setCamera(s.camera || 'idle');
  ctx.hooks.render(s, i);
  ui.status(''); ui.hero(''); ui.actions([]);
  doneButtons.clear();
  s.enter();
  const cv = $('#cv'); if (cv && ctx.step === s) cv.hidden = !s.draw; // draw is assigned inside enter()
}
export function next() {
  if (ctx.queue) return ctx.queue.length ? go(ctx.queue.shift()) : ctx.hooks.finish();
  if (ctx.stepIdx < ctx.steps.length - 1) go(ctx.stepIdx + 1); else ctx.hooks.finish();
}
export function skip() {
  for (const k of ctx.step?.keys || []) if (!ctx.cur.tests[k]) T(k, 'na', L('val.notTested'), L('det.skipped'));
  next();
}
export function stopRun() { ctx.step?.leave?.(); token++; ctx.step = null; ctx.onReport = null; answer = null; }

// ---- Input ----
export const doneButtons = new Set();
let optionsSince = 0, answer = null;

function onInput(e) {
  const r = ctx.device.parse(e, ctx.cal, ctx.transport);
  if (!r) return;
  const s = r.state;
  ctx.transport = r.transport;
  s.pressed = new Set(ctx.device.buttons.filter(b => b.test(s)).map(b => b.id));
  const l = ctx.link;
  if (l) {
    // While the tab is hidden the browser may throttle delivery, so gaps there are not the controller's fault.
    const tt = e.timeStamp;
    if (l.n === 0) l.t0 = tt;
    else if (document.hidden) l.hidden = true;
    else {
      l.maxGap = Math.max(l.maxGap, tt - l.last);
      const d = (s.counter - l.counter) & 63; // 6-bit frame counter: gaps are frames the device sent but we never got
      if (d > 1) l.drops += d - 1;
    }
    if (e.reportId === 0x11) l.saw11 = true;
    l.n++; l.last = tt; l.counter = s.counter;
  }
  if (s.gyro && ctx.prevT) ctx.pad?.imu(s.gyro, Math.min(0.05, (e.timeStamp - ctx.prevT) / 1000));
  ctx.prevT = e.timeStamp;
  ctx.S = s;
  remote(s, e.timeStamp);
  ctx.onReport?.(s, e.timeStamp);
}
ctx.hid.onInput = onInput;
ctx.hid.onDisconnect = () => {
  if (ctx.link) ctx.link.disc++;
  ctx.S = null;
  if (ctx.step?.onDisconnect) ctx.step.onDisconnect();
  else if (ctx.step) banner(t('err.disconnected'), [[t('act.reconnect'), reconnect]]);
};

export const resetLink = () => { ctx.link = { n: 0, drops: 0, last: 0, t0: 0, counter: 0, disc: 0, maxGap: 0, saw11: false, hidden: false }; };
export const pressed = (s, id) => !!s?.pressed?.has(id);

// Controller as remote: hold Options 1.5 s to skip; ✕ = yes, ○ = no while a question is armed.
function remote(s, tt) {
  if (!ctx.step) return;
  if (pressed(s, 'options') && ctx.step.allowOptionsSkip !== false) {
    if (!optionsSince) optionsSince = tt;
    else if (tt - optionsSince > 1500) { optionsSince = 0; skip(); return; }
  } else optionsSince = 0;
  if (answer) {
    const yes = pressed(s, 'cross'), no = pressed(s, 'circle');
    if ((yes || no) && !answer.held) { const a = answer; answer = null; a.fn(yes); }
  }
}
// Arm a yes/no question; waits until ✕/○ are released so a held button doesn't auto-answer.
export function ask(fn) {
  const tok = token;
  answer = { fn, held: true };
  const release = () => {
    if (!answer || !alive(tok)) return;
    if (ctx.S && !pressed(ctx.S, 'cross') && !pressed(ctx.S, 'circle')) answer.held = false; else setTimeout(release, 50);
  };
  release();
}
document.addEventListener('keydown', e => {
  if (!ctx.step || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 's' || e.key === 'S') skip();
  else if (e.key === 'Enter' && answer) { const a = answer; answer = null; a.fn(true); }
  else if (e.key === 'Escape' && answer) { const a = answer; answer = null; a.fn(false); }
});

// ---- Connection ----
const LINUX_RULE = 'KERNEL=="hidraw*", ATTRS{idVendor}=="054c", ATTRS{idProduct}=="05c4|09cc|0ba0", MODE="0660", TAG+="uaccess"\nKERNEL=="hidraw*", KERNELS=="*054C:05C4*", MODE="0660", TAG+="uaccess"\nKERNEL=="hidraw*", KERNELS=="*054C:09CC*", MODE="0660", TAG+="uaccess"';

export async function connect() {
  if (!Hid.supported()) { banner(t('err.noWebhid')); return false; }
  const res = await ctx.hid.request(ctx.device.filters);
  if (res.error) {
    if (res.error === 'cancel') return false;
    const linux = /Linux/.test(navigator.userAgent) && !/Android|CrOS/.test(navigator.userAgent);
    if (res.error === 'open' && linux) {
      banner(`${t('err.openLinux')}<pre class="code">${esc(LINUX_RULE)}</pre><p class="small">${t('err.openLinux2')}</p>`, [[t('act.copy'), () => navigator.clipboard?.writeText(LINUX_RULE)]]);
    } else banner(t('err.' + res.error));
    return false;
  }
  ctx.S = null; ctx.prevT = 0;
  ctx.transport = ctx.device.initialTransport(res.device);
  for (let i = 0; i < 30 && !ctx.S; i++) await sleep(100);
  if (!ctx.S) { banner(t('err.noData')); return false; }
  hideBanner();
  return true;
}

// After an unplug mid-test: reconnect and re-run the interrupted step from the start.
async function reconnect() {
  if (!(await connect())) return;
  if (ctx.step) go(ctx.stepIdx);
}

export async function setOutput(left, right, rgb) {
  ctx.led = rgb;
  if (!ctx.hid.dev) return;
  await ctx.device.output(ctx.hid, ctx.transport, left, right, rgb);
}

// ---- Storage: 'server' (bin/server.py on localhost writes data/) or 'browser' (localStorage) ----
async function api(path, obj) {
  try {
    const r = await fetch(path, obj === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch { return null; }
}
export async function loadRegistry() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const r = local ? await api('/api/registry') : null;
  ctx.storage = r ? 'server' : 'browser';
  ctx.registry = r || lsGet('ct-registry', {});
}
export const saveRegistry = () => ctx.storage === 'server' ? api('/api/registry', ctx.registry) : (lsSet('ct-registry', ctx.registry) || warnStorage());
export function saveLog(rec) {
  if (ctx.storage === 'server') return api('/api/log', rec);
  // ponytail: capped at 300 entries to stay under the localStorage quota
  if (!lsSet('ct-history', [...lsGet('ct-history', []), rec].slice(-300))) warnStorage();
}
export const saveSummary = md => ctx.storage === 'server' && api('/api/summary', { markdown: md });
export const history = () => lsGet('ct-history', []);
