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
  cur: null, session: lsGet('ct-session', []).filter(c => c.cls), registry: {}, history: [], storage: 'browser',
  pad: null, onReport: null, step: null, stepIdx: -1, queue: null, steps: [],
  manual: false,  // steps picked by hand: results wait for the user instead of advancing
  target: null,   // step to open once a controller is connected and identified
  demo: false,    // simulated controller: nothing is saved or counted, and there is no Bluetooth part
  result: false,  // the current step is over and its result is on screen
  hooks: { finish: () => {}, render: () => {}, result: () => {} },
};

export const save = () => { if (!ctx.demo && !lsSet('ct-session', ctx.session)) warnStorage(); };
let storageWarned = false;
function warnStorage() { if (!storageWarned) { storageWarned = true; toast(t('err.storage')); } }

const fresh = new Set(); // tests measured since the current step started
export function T(key, status, value, detail = '') { ctx.cur.tests[key] = { status, value, detail }; fresh.add(key); save(); }
export function E(key, ev) { ctx.cur.evidence[key] = ev; save(); }
// Tests without a result: reported as "not tested", or (all) also those never reached.
export const missingTests = (c, all) => TESTS.filter(([k]) => k !== 'battery_health' && (c.tests[k] ? c.tests[k].status === 'na' : all)).map(([k]) => k);

// ---- UI primitives for steps ----
// Live values repaint every frame: skip the DOM write when nothing changed.
const put = (sel, h) => { const el = $(sel); if (el && el._html !== h) { el._html = h; el.innerHTML = h; } };
export const ui = {
  status: h => put('#readout', h),
  instr: h => put('#instr', h),
  hero: h => put('#hero', h),
  // Screen readers get events only (a result, a question, a restart), never the live values.
  say: text => { const el = $('#say'); if (el && el.textContent !== text) el.textContent = text; },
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

// One notification at a time, floating over the page: it never moves what is under it, and a new one replaces the last.
// Leaves by itself (hover or focus holds it) unless something has to be done about it.
const ICON = {
  info: '<path d="M7 7h10c3 0 4.5 3 4.5 7.5S20 19 18.5 19 16 15.5 15 15.5H9C8 15.5 7 19 5.5 19S2.5 19 2.5 14.5 4 7 7 7Z"/><path d="M7 10v3M5.5 11.5h3M16 10.5h.01M18 12.5h.01"/>',
  ok: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  warn: '<path d="M12 4 21.5 20h-19Z"/><path d="M12 10v4.5M12 17.200h.01"/>',
};
let toastTimer = 0;
export function toast(msg, actions = [], kind = 'warn', ms = kind === 'warn' && actions.length ? 0 : 8000) {
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  if (kind === 'warn') el.setAttribute('role', 'alert');
  el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[kind]}</svg><div class="toast-body"><div>${msg}</div></div>
    <button class="toast-x" aria-label="${esc(t('act.dismiss'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button>`;
  if (actions.length) {
    const row = document.createElement('div'); row.className = 'actions';
    for (const [label, fn, lang] of actions) { const b = document.createElement('button'); b.className = 'btn small'; b.textContent = label; if (lang) b.lang = lang; b.onclick = () => { clearToast(); fn(); }; row.append(b); }
    el.querySelector('.toast-body').append(row);
  }
  el.querySelector('.toast-x').onclick = clearToast;
  $('#toasts').replaceChildren(el);
  if (!ms) return;
  const arm = () => { clearTimeout(toastTimer); toastTimer = setTimeout(clearToast, ms); }, hold = () => clearTimeout(toastTimer);
  el.onmouseenter = el.onfocusin = hold; el.onmouseleave = el.onfocusout = arm;
  arm();
}
export function clearToast() {
  clearTimeout(toastTimer);
  const el = $('#toasts')?.firstElementChild; if (!el) return;
  el.classList.add('out'); setTimeout(() => el.remove(), 220);
}

// Copies to the clipboard and says so. Resolves false where the browser blocks it.
export async function copyText(text, done) {
  try { await navigator.clipboard.writeText(text); } catch { return false; }
  toast(done, [], 'ok', 3000);
  return true;
}

// Confirmation in a native modal dialog. Resolves true only for the named action.
export function sure(msg, label, danger = true) {
  const d = document.createElement('dialog');
  d.className = 'sure';
  d.innerHTML = `<form method="dialog"><p>${esc(msg)}</p><div class="actions"><button class="btn" value="no" autofocus>${esc(t('act.cancel'))}</button><button class="btn ${danger ? 'danger' : 'primary'}" value="yes">${esc(label)}</button></div></form>`;
  document.body.append(d);
  d.showModal();
  return new Promise(res => d.addEventListener('close', () => { d.remove(); res(d.returnValue === 'yes'); }));
}

// ---- Step runner. Each step gets a token; async work and timers check it so a skip never leaks. ----
let token = 0;
export const stepToken = () => token;
export const alive = tok => tok === token;
export const later = (fn, ms) => { const tok = token; return setTimeout(() => alive(tok) && fn(), ms); };

export function go(i) {
  if (!ctx.result) ctx.step?.leave?.();
  token++; fresh.clear();
  ctx.onReport = null; answer = null; ctx.result = false;
  // Results need an owner: read who the connected controller is before measuring it.
  if (ctx.steps[i].keys && ctx.steps[i].needsPad !== false && ctx.hid.dev && !ctx.cur.identity.pid) { ctx.target = i; i = ctx.steps.findIndex(s => s.id === 'identity'); }
  ctx.stepIdx = i; const s = ctx.step = ctx.steps[i];
  s.finish = null; s.draw = null; s.paint = null; s.onDisconnect = null;
  ctx.pad?.setCallouts([]); ctx.pad?.setShake(0); ctx.pad?.setImu(false); ctx.pad?.setTurntable(false);
  ctx.pad?.setCamera(s.camera || 'idle');
  ctx.hooks.render(s, i);
  ui.status(''); ui.hero(''); ui.actions([]);
  doneButtons.clear();
  // Any step can be opened first; the ones that measure need a controller.
  if (s.needsPad !== false && !ctx.hid.dev) gate(i); else s.enter();
  const cv = $('#cv'); if (cv && ctx.step === s) cv.hidden = !s.draw; // draw is assigned inside enter()
}
// Opens a step by hand: from here on nothing advances on its own.
export function jump(i) { ctx.manual = true; ctx.queue = null; ctx.target = null; go(i); }

// Back to the guided run: only what has no result yet.
export function continueAll() {
  const missing = new Set(missingTests(ctx.cur, true));
  ctx.manual = false; ctx.target = null;
  ctx.queue = ctx.steps.map((_, i) => i).filter(i => i <= lastStep() && (ctx.steps[i].keys || []).some(k => missing.has(k)));
  advance();
}

function gate(i) {
  ui.instr(t('run.needsPad')); ui.status(t('step.usb.help'));
  ui.actions([[t('act.connect'), async () => {
    const tok = token;
    if (!(await connect()) || !alive(tok)) return;
    if (!samePad()) return;
    resetLink();
    ctx.cur.identity.transport ||= ctx.transport;
    if (ctx.cur.identity.pid || ctx.steps[i].id === 'identity') return go(i);
    ctx.target = i; go(ctx.steps.findIndex(s => s.id === 'identity'));
  }, true], [t('act.skip'), skip]]);
}
// The controller in hand must be the one this result belongs to (the USB product ID is all every connection exposes).
export function samePad() {
  const pid = ctx.cur.identity.pid;
  if (!pid || ctx.hid.dev.productId.toString(16).toUpperCase().padStart(4, '0') === pid) return true;
  toast(t('err.otherController', { name: esc(ctx.cur.label) }));
  return false;
}

// A step is over: show what it measured, then move on (guided) or wait (picked by hand).
export function next() {
  const s = ctx.step;
  if (ctx.result || !s?.keys?.some(k => fresh.has(k) && (ctx.manual || ctx.cur.tests[k].status !== 'na'))) return advance();
  s.leave?.(); token++; ctx.onReport = null; answer = null; ctx.result = true;
  ctx.hooks.result(s, ctx.manual);
  ask(yes => yes && advance());
  // Guided: a pass moves on by itself; anything to look at waits.
  if (!ctx.manual && s.keys.every(k => !['warn', 'fail'].includes(ctx.cur.tests[k]?.status))) later(advance, 2000);
}
export const lastStep = () => ctx.demo ? ctx.steps.findIndex(s => s.id === 'lightbar') : ctx.steps.length - 1;
export function advance() {
  if (ctx.target != null && ctx.step?.id === 'identity') { const i = ctx.target; ctx.target = null; return go(i); }
  if (ctx.queue) return ctx.queue.length ? go(ctx.queue.shift()) : ctx.hooks.finish();
  if (ctx.stepIdx < lastStep()) go(ctx.stepIdx + 1); else ctx.hooks.finish();
}
export function skip() {
  for (const k of ctx.step?.keys || []) if (!ctx.cur.tests[k]) T(k, 'na', L('val.notTested'), L('det.skipped'));
  advance();
}
export function stopRun() { if (!ctx.result) ctx.step?.leave?.(); token++; ctx.step = null; ctx.onReport = null; answer = null; ctx.result = false; ctx.target = null; }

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
  else if (ctx.step) toast(t('err.disconnected'), [[t('act.reconnect'), reconnect]]);
};

export const resetLink = () => { ctx.link = { n: 0, drops: 0, last: 0, t0: 0, counter: 0, disc: 0, maxGap: 0, saw11: false, hidden: false }; };
export const pressed = (s, id) => !!s?.pressed?.has(id);

// Controller as remote: hold Options 1.5 s to skip; ✕ = yes, ○ = no while a question is armed.
function remote(s, tt) {
  if (!ctx.step || document.querySelector('dialog[open]')) return;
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
  if (!ctx.step || e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || document.querySelector('dialog[open]')) return;
  // Enter on a focused button is that button's own click.
  if (e.key === 'Enter' && e.target.closest?.('button, a, summary')) return;
  if (e.key === 'ArrowLeft' && ctx.stepIdx > 0) jump(ctx.stepIdx - 1);
  else if (e.key === 'ArrowRight' && ctx.stepIdx < lastStep()) jump(ctx.stepIdx + 1);
  else if (e.key === 'Enter' && answer) { const a = answer; answer = null; a.fn(true); }
  else if (e.key === 'Escape' && answer) { const a = answer; answer = null; a.fn(false); }
});

// ---- Connection ----
const LINUX_RULE = 'KERNEL=="hidraw*", ATTRS{idVendor}=="054c", ATTRS{idProduct}=="05c4|09cc|0ba0", MODE="0660", TAG+="uaccess"\nKERNEL=="hidraw*", KERNELS=="*054C:05C4*", MODE="0660", TAG+="uaccess"\nKERNEL=="hidraw*", KERNELS=="*054C:09CC*", MODE="0660", TAG+="uaccess"';

export async function connect() {
  if (ctx.demo) return true;
  if (!Hid.supported()) { toast(t('err.noWebhid')); return false; }
  const res = await ctx.hid.request(ctx.device.filters);
  if (res.error) {
    if (res.error === 'cancel') return false;
    const linux = /Linux/.test(navigator.userAgent) && !/Android|CrOS/.test(navigator.userAgent);
    if (res.error === 'open' && linux) {
      toast(`${t('err.openLinux')}<pre class="code">${esc(LINUX_RULE)}</pre><p class="small">${t('err.openLinux2')}</p>`, [[t('act.copy'), () => copyText(LINUX_RULE, t('act.copied'))]]);
    } else toast(t('err.' + res.error));
    return false;
  }
  ctx.S = null; ctx.prevT = 0;
  ctx.transport = ctx.device.initialTransport(res.device);
  for (let i = 0; i < 30 && !ctx.S; i++) await sleep(100);
  if (!ctx.S) { toast(t('err.noData')); return false; }
  clearToast();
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
  ctx.history = (r ? await api('/api/history') : lsGet('ct-history', [])) || [];
}
export const saveRegistry = () => ctx.storage === 'server' ? api('/api/registry', ctx.registry) : (lsSet('ct-registry', ctx.registry) || warnStorage());
export function saveLog(rec) {
  ctx.history.push(rec);
  if (ctx.storage === 'server') return api('/api/log', rec);
  // ponytail: capped at 300 entries to stay under the localStorage quota
  if (!lsSet('ct-history', ctx.history = ctx.history.slice(-300))) warnStorage();
}
// Adds a checked backup (see inspect.js readBackup) to what is here. On a clash the newest record wins. Returns how many were new.
export async function restore({ controllers, history: tests }) {
  const key = r => `${r.date}|${r.mac}`, have = new Set(ctx.history.map(key)), added = tests.filter(r => !have.has(key(r)));
  for (const [mac, e] of Object.entries(controllers)) {
    const now = ctx.registry[mac]; if (!now) { ctx.registry[mac] = e; continue; }
    if (e.opened && !(now.opened?.saved >= e.opened.saved)) now.opened = e.opened;
    if (e.last && !(now.last?.date >= e.last.date)) { now.last = e.last; now.hist = e.hist; now.count = Math.max(now.count || 0, e.count); }
    now.id ||= e.id;
  }
  if (ctx.storage === 'server') { ctx.history.push(...added); for (const r of added) await api('/api/log', r); }
  else if (!lsSet('ct-history', ctx.history = [...ctx.history, ...added].slice(-300))) warnStorage();
  ctx.history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  await saveRegistry();
  return added.length;
}
// Deletes saved tests: { date } one test, { mac } one controller with all its tests, { all: true } everything.
// Resolves false if the local server could not delete them.
export async function forget(what) {
  const hit = r => what.all || (what.date ? r.date === what.date : r.mac === what.mac);
  if (ctx.storage === 'server' && !(await api('/api/forget', what))) return false;
  const gone = ctx.history.filter(hit);
  ctx.history = ctx.history.filter(r => !hit(r));
  if (ctx.storage !== 'server') lsSet('ct-history', ctx.history);
  ctx.session = ctx.session.filter(c => !hit({ date: c.date, mac: c.identity.mac })); save();
  if (what.all) ctx.registry = {};
  else if (what.mac) delete ctx.registry[what.mac];
  else for (const { mac } of gone) {
    const e = mac && ctx.registry[mac]; if (!e) continue;
    const left = ctx.history.filter(r => r.mac === mac), last = left.findLast(r => r.cls !== 'na') || left.at(-1);
    e.count = left.length; e.hist = left.map(r => r.cls).filter(x => x !== 'na').slice(-12);
    if (last) e.last = { date: last.date, cls: last.cls, auth: last.auth }; else delete e.last;
  }
  await saveRegistry();
  return true;
}
export const saveSummary = md => ctx.storage === 'server' && api('/api/summary', { markdown: md });
export const history = () => ctx.history;
