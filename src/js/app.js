// Entry point: boot, views, compatibility screens, basic (Gamepad API) mode, 3D/2D pad.
import { $, $$, esc, environment, lsGet, lsSet, sleep } from './util.js';
import { t, num } from './i18n.js';
import { ctx, txt, go, save, stopRun, loadRegistry, missingTests, doneButtons, resetLink, toast, ui, jump, advance, continueAll, lastStep, clearToast, sure } from './core.js';
import { STEPS } from './steps.js';
import { finishController, showReport, showCompare, showMine, badge, shape, fixText } from './report.js';
import { createPad2D } from './pad2d.js';
import { showMulti, stopMulti } from './multi.js';
import { beaconVisit, fetchStats, statsConfigured, optedOut, setOptOut } from './metrics.js';

const env = environment();
ctx.steps = STEPS;
ctx.device.selfTest();

// ---- Views: home | run | report | mine | compare | multi | basic ----
function view(name) {
  if (name !== 'multi') stopMulti();
  if (!['run', 'report'].includes(name)) endDemo();
  document.body.dataset.view = name;
  $('#landing').hidden = name !== 'home';
  $('#run').hidden = name !== 'run';
  $('#panel').hidden = !['report', 'mine', 'compare', 'basic', 'multi'].includes(name);
  $('#seo').hidden = name !== 'home';
  $('#foot').hidden = name === 'run'; // the test owns the whole screen
  $('#rail').hidden = !['run', 'report'].includes(name);
  if (name === 'report') renderRail(-1);
  ctx.pad?.setTurntable(name === 'home');
  if (name === 'home') { ctx.pad?.setCamera('idle'); ctx.pad?.setCallouts(exampleCallouts()); }
  window.scrollTo({ top: 0 });
}
const exampleCallouts = () => [ // in the order that keeps the lines from crossing
  { anchor: 'touchpad', text: t('home.example.touch') },
  { anchor: 'stickL', text: t('home.example.drift') },
  { anchor: 'l2', text: t('home.example.trigger') },
];

// ---- Test list: where the run is, what each test gave, and the way to any of them ----
const RAIL = [['rail.connection', 'usb', 'identity'], ['', 'rest'], ['', 'buttons'], ['', 'triggers'], ['', 'sticks'], ['', 'return'], ['', 'touchpad'], ['', 'motion'], ['', 'rumble'], ['', 'lightbar'], ['rail.bluetooth', 'btConnect', 'btStable']];
const SEVERITY = ['na', 'pass', 'warn', 'fail'];
function railState(ids) {
  if (ids[0] === 'usb') return ctx.cur?.identity.pid ? 'pass' : '';
  const got = STEPS.filter(s => ids.includes(s.id)).flatMap(s => s.keys).map(k => ctx.cur?.tests[k]?.status).filter(Boolean);
  return SEVERITY.findLast(s => got.includes(s)) || '';
}
function renderRail(i) {
  $('#rail ol').innerHTML = RAIL.filter(r => !ctx.demo || r[1] !== 'btConnect').map(([key, ...ids]) => {
    const cur = i >= 0 && ids.includes(STEPS[i].id), st = railState(ids);
    return `<li><button data-step="${ids[0]}"${cur ? ' aria-current="step"' : ''}><span>${t(key || `step.${ids[0]}.title`)}</span>${st ? shape(st) : ''}<span class="sr">${st ? t(ids[0] === 'usb' ? 'rail.connected' : 'st.' + st) : t('run.state.todo')}</span></button></li>`;
  }).join('');
  for (const b of $$('#rail ol button')) b.onclick = () => jump(STEPS.findIndex(s => s.id === b.dataset.step));
  // Narrow windows show the list as a strip: keep the current test in sight.
  const ol = $('#rail ol'), c = $('#rail [aria-current]'); if (c) ol.scrollLeft = c.offsetLeft - (ol.clientWidth - c.offsetWidth) / 2;
  const some = Object.values(ctx.cur?.tests || {}).some(x => x.status !== 'na');
  $('#railDemo').hidden = !ctx.demo;
  $('#railReal').hidden = i < 0 || !ctx.demo;
  $('#railReport').hidden = i < 0 || !some;
  $('#railAll').hidden = i < 0 || !ctx.manual || !missingTests(ctx.cur, true).some(k => STEPS.some((s, j) => j <= lastStep() && s.keys?.includes(k)));
}

function renderStep(step, i) {
  if (document.body.dataset.view !== 'run') view('run');
  renderRail(i);
  $('#stepTitle').textContent = t(`step.${step.id}.title`);
  ui.instr(t(`step.${step.id}.instr`));
  $('#hint').title = t('run.hint');
  // Re-trigger the enter transition.
  const r = $('#run'); r.dataset.step = step.id; r.classList.remove('enter'); void r.offsetWidth; r.classList.add('enter');
  ui.say('');
  $('#stepTitle').focus({ preventScroll: true });
}

// The end of a step: a verdict in words first, the numbers under it.
function renderResult(step) {
  const got = step.keys.filter(k => ctx.cur.tests[k]);
  const st = SEVERITY.findLast(s => got.some(k => ctx.cur.tests[k].status === s)) || 'na';
  const line = t(st === 'na' ? 'run.result.na' : `step.${step.id}.result.${st}`);
  renderRail(ctx.stepIdx);
  ui.hero(badge(st)); ui.instr(line); ui.say(`${t('st.' + st)}. ${line}`);
  ui.status(`<dl class="result">${got.map(k => { const x = ctx.cur.tests[k]; return `<dt>${got.length > 1 ? shape(x.status) : ''}${t('test.' + k)}</dt><dd class="num">${esc(txt(x.value))}</dd>${x.status === 'pass' ? '' : `<dd class="small">${esc(x.status === 'na' ? txt(x.detail) : fixText(k))}</dd>`}`; }).join('')}</dl>`);
  $('#cv').hidden = true;
  const last = ctx.stepIdx === lastStep() || (ctx.queue && !ctx.queue.length), again = ctx.stepIdx, manual = ctx.manual, queue = ctx.queue;
  ui.actions([[t(last ? 'act.report' : 'act.nextStep'), advance, true], [t('act.again'), () => { go(again); ctx.manual = manual; ctx.queue = queue; renderRail(again); }]]);
}

async function start() {
  if (ctx.step && !ctx.demo && !(await sure(t('confirm.abandon'), t('act.leave'), false))) return;
  stopRun(); endDemo();
  ctx.queue = null; ctx.manual = false;
  ctx.cur = { label: t('common.controllerN', { n: ctx.session.length + 1 }), identity: {}, tests: {}, evidence: {}, raw: {} };
  ctx.session = [...ctx.session.filter(c => c.cls).slice(-19), ctx.cur]; // ponytail: last 20 results per browser session
  save();
  go(0);
}

// The demo runs the real tests on a simulated controller, outside the saved session.
let demo = null;
async function startDemo() {
  demo = await import('./demo.js');
  await demo.plugIn();
  ctx.demo = true; ctx.queue = null; ctx.manual = false;
  ctx.cur = { label: t('demo.name'), identity: {}, tests: {}, evidence: {}, raw: {} };
  while (!ctx.S) await sleep(20); // the first report tells the connection type
  resetLink();
  toast(t('demo.note'), [], 'info', 6000);
  go(STEPS.findIndex(s => s.id === 'identity'));
}
function endDemo() {
  if (!ctx.demo) return;
  demo.unplug(); ctx.demo = false; ctx.cur = null; clearToast();
}

// Re-runs only the steps whose tests ended as "not tested", keeping every other result.
function resume(c) {
  ctx.cur = c;
  const missing = new Set(missingTests(c));
  for (const k of missing) delete c.tests[k];
  ctx.manual = false;
  const usbNow = ctx.hid.dev && ctx.transport === 'usb';
  ctx.queue = STEPS.map((_, i) => i).filter(i => (i === 0 && !usbNow) || (STEPS[i].keys || []).some(k => missing.has(k)));
  if (usbNow) { resetLink(); c.identity.transport = 'usb'; }
  save();
  go(ctx.queue.shift());
}

// Leaving a running test asks first; then the new view opens.
const leaveFor = open => async () => {
  if (ctx.step && !ctx.demo && !(await sure(t('confirm.abandon'), t('act.leave'), false))) return;
  stopRun(); open();
};
const home = leaveFor(() => view('home'));

ctx.hooks = { render: renderStep, result: renderResult, finish: finishController, view, start, resume };

// ---- Compatibility ----
function compat() {
  const box = $('#compat');
  if (env.webhid && env.secure && !env.mobile) return true;
  let msg;
  if (!env.secure) msg = t('compat.insecure');
  else if (env.mobile) msg = t('compat.mobile');
  else if (navigator.brave || /Brave/.test(navigator.userAgent)) msg = t('compat.brave');
  else msg = t('compat.browser');
  const canShare = !!navigator.share;
  box.hidden = false;
  box.innerHTML = `<p>${msg}</p><div class="actions">
    <button class="btn primary" id="shareLink">${t(canShare ? 'compat.share' : 'compat.copy')}</button>
    ${'getGamepads' in navigator ? `<button class="btn" id="basicBtn">${t('compat.basic')}</button>` : ''}</div>`;
  $('#start').hidden = $('#pick').hidden = true;
  $('#shareLink').onclick = async () => {
    try { if (canShare) await navigator.share({ title: document.title, url: location.href }); else { await navigator.clipboard.writeText(location.href); $('#shareLink').textContent = t('compat.copied'); } } catch {}
  };
  $('#basicBtn')?.addEventListener('click', basicMode);
  return false;
}

// ---- Basic mode: Gamepad API. Buttons, sticks, triggers, rumble. No grading, no identity. ----
const STD = ['cross', 'circle', 'square', 'triangle', 'l1', 'r1', 'l2', 'r2', 'share', 'options', 'l3', 'r3', 'up', 'down', 'left', 'right', 'ps', 'touchpad'];
let basicRaf = 0;
function basicMode() {
  view('basic');
  const seen = new Set();
  $('#panel').innerHTML = `<h2>${t('basic.title')}</h2><p class="lead">${t('basic.lead')}</p>
    <p id="bState" class="readout">${t('basic.press')}</p><p id="bHero" class="hero"></p><p id="bRead" class="readout num"></p>
    <div class="actions" id="bActs"></div><p class="small">${t('basic.note')}</p>`;
  cancelAnimationFrame(basicRaf);
  const loop = () => {
    basicRaf = requestAnimationFrame(loop);
    if (document.body.dataset.view !== 'basic') return cancelAnimationFrame(basicRaf);
    const gp = [...navigator.getGamepads()].find(Boolean);
    if (!gp) return;
    const ax = i => Math.round(((gp.axes[i] || 0) + 1) * 127.5);
    const s = { lx: ax(0), ly: ax(1), rx: ax(2), ry: ax(3), l2: Math.round((gp.buttons[6]?.value || 0) * 255), r2: Math.round((gp.buttons[7]?.value || 0) * 255),
      pressed: new Set(STD.filter((_, i) => gp.buttons[i]?.pressed)) };
    s.pressed.forEach(b => seen.add(b));
    ctx.pad?.update(s, null, seen);
    if (!$('#bActs').dataset.ready) {
      $('#bActs').dataset.ready = '1';
      $('#bState').textContent = gp.id;
      if (gp.vibrationActuator) $('#bActs').innerHTML = `<button class="btn" id="bRumble">${t('basic.rumble')}</button>`;
      $('#bRumble')?.addEventListener('click', () => gp.vibrationActuator.playEffect?.('dual-rumble', { duration: 800, strongMagnitude: 0.8, weakMagnitude: 0.8 }).catch(() => {}));
    }
    $('#bHero').innerHTML = `${seen.size}<span class="of">/${gp.mapping === 'standard' ? STD.length : gp.buttons.length}</span>`;
    $('#bRead').innerHTML = `L ${s.lx - 128} / ${s.ly - 128} · R ${s.rx - 128} / ${s.ry - 128} · L2 ${s.l2} · R2 ${s.r2}<br><span class="small">${t('basic.driftNote')}</span>`;
  };
  loop();
}

// ---- Pad: 3D everywhere; SVG only without WebGL or if the model fails ----
async function mountPad() {
  const stage = $('#stage');
  const forced = new URLSearchParams(location.search).get('pad'); // ?pad=2d | ?pad=3d (for comparing)
  const want3d = forced !== '2d';
  if (want3d) {
    try {
      const m = await import('./pad3d.js');
      if (m.webglAvailable()) { stage.innerHTML = ''; ctx.pad = m.createPad3D(stage); stage.dataset.kind = '3d'; }
    } catch (e) { console.warn('3D unavailable', e); }
  }
  if (!ctx.pad) ctx.pad = createPad2D(stage);
  ctx.pad.setTurntable(document.body.dataset.view === 'home');
  if (document.body.dataset.view === 'home') ctx.pad.setCallouts(exampleCallouts());
}

// One loop feeds the pad and the step canvas. Live readouts are written by the HID handler directly.
function frame() {
  requestAnimationFrame(frame);
  if (document.body.dataset.view === 'basic') return;
  if (ctx.S || ctx.step) ctx.pad?.update(ctx.S, ctx.led, doneButtons);
  const cv = $('#cv');
  if (!ctx.step || ctx.result) return;
  try {
    ctx.step.paint?.();
    if (ctx.step.draw && cv && !cv.hidden && cv.clientHeight) {
      const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(devicePixelRatio || 1, 2);
      if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
      const g = cv.getContext('2d');
      g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h);
      g.font = `500 ${Math.round(Math.min(20, Math.max(15, h * 0.05)))}px "Archivo Variable", system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      ctx.step.draw(g, w, h);
    }
  } catch (e) { console.error(e); }
}

// ---- Shell ----
function theme() {
  const btn = $('#themeBtn');
  const apply = v => { if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; ctx.pad?.applyTheme?.(); };
  apply(lsGet('ct-theme', null));
  btn.onclick = () => {
    const dark = (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
    const v = dark ? 'light' : 'dark'; lsSet('ct-theme', v); apply(v);
  };
}

function langHint() {
  const other = $('link[rel=alternate][hreflang]:not([hreflang=x-default]):not([hreflang="' + document.documentElement.lang + '"])');
  const userLang = (navigator.language || '').slice(0, 2);
  if (!other || other.hreflang !== userLang || lsGet('ct-langhint', false)) return;
  // Offered once, after the page has settled, and only where nothing is being tested.
  setTimeout(() => {
    if (document.body.dataset.view !== 'home') return;
    lsSet('ct-langhint', true);
    toast(t('langHint.text'), [[t('langHint.link'), () => { location.href = other.href; }, other.hreflang]], 'info', 12000);
  }, 1200);
}

async function stats() {
  const box = $('#statsLine'), opt = $('#optOut');
  if (!statsConfigured()) { $('#statsBlock')?.remove(); return; }
  opt.checked = !optedOut();
  opt.onchange = () => setOptOut(!opt.checked);
  beaconVisit();
  const s = await fetchStats();
  if (s?.tests > 0) box.textContent = t('stats.line', { tests: num(s.tests), drift: num(s.drift / s.tests * 100), visits: num(s.visits) });
}

// ---- Boot ----
$('#start').onclick = start;
$('#navTest').onclick = () => (ctx.step ? null : start());
$('#demo').onclick = startDemo;
$('#navMine').onclick = leaveFor(showMine);
$('#navCompare').onclick = leaveFor(showCompare);
// The list of tests is the picker: open the run with nothing started but the first buttons test.
$('#pick').onclick = async () => { await start(); if (ctx.stepIdx === 0) jump(STEPS.findIndex(s => s.id === 'buttons')); };
$('#railReal').onclick = start;
$('#railReport').onclick = finishController;
$('#railAll').onclick = continueAll;
$('#navMulti').onclick = leaveFor(showMulti);
for (const b of $$('[data-go]')) b.onclick = () => $('#' + b.dataset.go).click();
$('#homeLink').onclick = e => { if (document.body.dataset.view !== 'home') { e.preventDefault(); home(); } };
theme();
langHint();
compat();
view('home');
loadRegistry();
requestAnimationFrame(() => setTimeout(mountPad, 0)); // after first paint
requestAnimationFrame(frame);
stats();
window.addEventListener('beforeunload', e => { if (ctx.step && !ctx.demo) { e.preventDefault(); e.returnValue = ''; } });
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
  navigator.serviceWorker?.register(document.documentElement.dataset.base + 'sw.js').catch(() => {});
}
// Debug handle for the console and automated checks.
window.__ct = { ctx, showReport };
