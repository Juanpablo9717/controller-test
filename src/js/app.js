// Entry point: boot, views, compatibility screens, basic (Gamepad API) mode, 3D/2D pad.
import { $, $$, esc, environment, lsGet, lsSet } from './util.js';
import { t, num } from './i18n.js';
import { ctx, go, save, stopRun, loadRegistry, missingTests, doneButtons, resetLink, banner } from './core.js';
import { STEPS } from './steps.js';
import { finishController, showReport, showCompare, myControllersHtml, bindMine } from './report.js';
import { createPad2D } from './pad2d.js';
import { showMulti, stopMulti } from './multi.js';
import { beaconVisit, fetchStats, statsConfigured, optedOut, setOptOut } from './metrics.js';

const env = environment();
ctx.steps = STEPS;
ctx.device.selfTest();

// ---- Views: home | run | report | compare | basic ----
function view(name) {
  if (name !== 'multi') stopMulti();
  document.body.dataset.view = name;
  $('#landing').hidden = name !== 'home';
  $('#run').hidden = name !== 'run';
  $('#panel').hidden = !['report', 'compare', 'basic', 'multi'].includes(name);
  $('#seo').hidden = name !== 'home';
  ctx.pad?.setTurntable(name === 'home');
  if (name === 'home') { ctx.pad?.setCamera('idle'); ctx.pad?.setCallouts(exampleCallouts()); }
  window.scrollTo({ top: 0 });
}
const exampleCallouts = () => [
  { anchor: 'stickL', text: t('home.example.drift') },
  { anchor: 'l2', text: t('home.example.trigger') },
  { anchor: 'touchpad', text: t('home.example.touch') },
];

function renderStep(step, i) {
  view('run');
  const shown = STEPS.length;
  $('#stepbar').innerHTML = STEPS.map((s, j) => `<li class="${j < i ? 'done' : j === i ? 'cur' : ''}"${j === i ? ' aria-current="step"' : ''}><span>${t(`step.${s.id}.short`)}</span></li>`).join('');
  $('#stepbar').setAttribute('aria-label', t('run.progress', { i: i + 1, n: shown }));
  $('#stepTitle').textContent = t(`step.${step.id}.title`);
  $('#stepMeta').textContent = ctx.queue ? t('run.resuming', { n: ctx.queue.length + 1 }) : t('run.stepOf', { i: i + 1, n: shown });
  $('#instr').innerHTML = t(`step.${step.id}.instr`);
  $('#hint').hidden = step.allowOptionsSkip === false;
  // Re-trigger the enter transition.
  const r = $('#run'); r.classList.remove('enter'); void r.offsetWidth; r.classList.add('enter');
}

function start() {
  if (ctx.step && !confirm(t('confirm.abandon'))) return;
  stopRun();
  ctx.queue = null;
  ctx.cur = { label: t('common.controllerN', { n: ctx.session.length + 1 }), identity: {}, tests: {}, evidence: {}, raw: {} };
  ctx.session = [...ctx.session.filter(c => c.cls).slice(-19), ctx.cur]; // ponytail: last 20 results per browser session
  save();
  go(0);
}

// Re-runs only the steps whose tests ended as "not tested", keeping every other result.
function resume(c) {
  ctx.cur = c;
  const missing = new Set(missingTests(c));
  for (const k of missing) delete c.tests[k];
  delete c.cls;
  const usbNow = ctx.hid.dev && ctx.transport === 'usb';
  ctx.queue = STEPS.map((_, i) => i).filter(i => (i === 0 && !usbNow) || (STEPS[i].keys || []).some(k => missing.has(k)));
  if (usbNow) { resetLink(); c.identity.transport = 'usb'; }
  save();
  go(ctx.queue.shift());
}

function home() {
  if (ctx.step && !confirm(t('confirm.abandon'))) return;
  stopRun();
  view('home');
  $('#mine').innerHTML = myControllersHtml();
  bindMine();
}

ctx.hooks = { render: renderStep, finish: finishController, view, start, resume };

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
  $('#start').hidden = true;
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
  if (ctx.step?.draw && cv && !cv.hidden) { try { ctx.step.draw(cv.getContext('2d')); } catch (e) { console.error(e); } }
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
  const b = $('#langHint');
  b.hidden = false;
  b.querySelector('a').href = other.href;
  b.querySelector('button').onclick = () => { lsSet('ct-langhint', true); b.hidden = true; };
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
$('#navMine').onclick = () => { home(); $('#mine').scrollIntoView({ behavior: 'smooth' }); };
$('#navCompare').onclick = () => { if (ctx.step && !confirm(t('confirm.abandon'))) return; stopRun(); showCompare(); };
const multi = () => { if (ctx.step && !confirm(t('confirm.abandon'))) return; stopRun(); showMulti(); };
$('#navMulti').onclick = multi;
$('#startMulti').onclick = multi;
$('#homeLink').onclick = e => { if (document.body.dataset.view !== 'home') { e.preventDefault(); home(); } };
theme();
langHint();
compat();
view('home');
loadRegistry().then(() => { $('#mine').innerHTML = myControllersHtml(); bindMine(); });
requestAnimationFrame(() => setTimeout(mountPad, 0)); // after first paint
requestAnimationFrame(frame);
stats();
window.addEventListener('beforeunload', e => { if (ctx.step) { e.preventDefault(); e.returnValue = ''; } });
if ('serviceWorker' in navigator && location.protocol === 'https:' || location.hostname === 'localhost') {
  navigator.serviceWorker?.register(document.documentElement.dataset.base + 'sw.js').catch(() => {});
}
// Debug handle for the console and automated checks.
window.__ct = { ctx, showReport };
