// Live view of several controllers at once: one card per HID device, side by side.
// SAFETY: same rules as the guided test. Reads input reports and GET feature reports (calibration, MAC);
// outputs are volatile only (lightbar colour to tell controllers apart, short rumble to identify).
import { $, esc, gradeLow, mean } from './util.js';
import { t } from './i18n.js';
import { Hid } from './hid.js';
import { ctx, LIMITS } from './core.js';
import { badge, showTechnical, batteryText } from './report.js';
import { confirmedText, remember } from './inspect.js';

const COLORS = [[0, 64, 255], [255, 0, 32], [0, 200, 40], [255, 40, 160], [255, 160, 0], [0, 200, 200]];
const REST = 90; // samples (~0.4-1.5 s) of a hands-off stick used for the drift estimate
const dev = ds => Math.max(Math.abs(ds.x - 128), Math.abs(ds.y - 128));
let cards = [], raf = 0, active = false;

const isPad = d => ctx.device.filters.some(f => f.vendorId === d.vendorId && f.productId === d.productId)
  && d.collections.some(c => (c.inputReports || []).length); // Windows can expose extra collection-only devices

function onConnect(e) { if (active && isPad(e.device)) add(e.device); }
navigator.hid?.addEventListener('connect', onConnect);

export async function showMulti() {
  active = true;
  ctx.hooks.view('multi');
  $('#panel').innerHTML = `<h2>${t('multi.title')}</h2><p class="lead-sm">${t('multi.intro')}</p>
    <div class="actions noprint"><button class="btn primary" id="mAdd">${t('multi.add')}</button></div>
    <p class="small" id="mEmpty">${t('multi.empty')}</p><div class="mgrid" id="mGrid"></div>`;
  $('#mAdd').onclick = async () => {
    try { const [d] = await navigator.hid.requestDevice({ filters: ctx.device.filters }); if (d) add(d); } catch {}
  };
  // Controllers granted earlier show up without asking again.
  for (const d of await navigator.hid?.getDevices?.() || []) if (isPad(d)) await add(d);
  cancelAnimationFrame(raf); raf = requestAnimationFrame(draw);
}

export function stopMulti() {
  if (!active) return;
  active = false; cancelAnimationFrame(raf);
  for (const c of cards) release(c);
  cards = [];
}

function release(c) {
  ctx.device.output(c.hid, c.transport, 0, 0, c.color).catch(() => {});
  if (c.device === ctx.hid.dev) c.device.oninputreport = e => ctx.hid.onInput?.(e); // hand back to the guided test
  else c.device.close().catch(() => {});
}

async function add(device) {
  if (!active || cards.some(c => c.device === device)) return;
  try { if (!device.opened) await device.open(); } catch { return; }
  const hid = new Hid(); hid.dev = device;
  const c = { device, hid, transport: ctx.device.initialTransport(device), cal: null, s: null, seen: new Set(), restL: [], restR: [],
    color: COLORS[cards.length % COLORS.length], name: t('common.controllerN', { n: cards.length + 1 }), n: 0, hz: 0, t0: performance.now() };
  cards.push(c);
  device.oninputreport = e => {
    const r = ctx.device.parse(e, c.cal, c.transport);
    if (!r) return;
    c.transport = r.transport; c.s = r.state; c.n++;
    for (const b of ctx.device.buttons) if (b.test(c.s)) c.seen.add(b.id);
    for (const [k, x, y] of [['restL', 'lx', 'ly'], ['restR', 'rx', 'ry']]) {
      const p = { x: c.s[x], y: c.s[y] };
      if (dev(p) < 24) { c[k].push(p); if (c[k].length > REST) c[k].shift(); } else c[k].length = 0;
    }
  };
  hid.onDisconnect = () => { cards = cards.filter(x => x !== c); c.el?.remove(); renderEmpty(); };
  c.el = document.createElement('article');
  c.el.className = 'mc';
  c.el.style.setProperty('--c', `rgb(${c.color})`);
  $('#mGrid').append(c.el);
  renderCard(c); renderEmpty();
  // Wait for the first report to know the transport, then the safe reads.
  for (let i = 0; i < 20 && !c.s; i++) await new Promise(r => setTimeout(r, 50));
  if (c.transport === 'bt-basic') await ctx.device.enableFullBluetooth(hid, () => c.transport);
  c.cal = await ctx.device.readCalibration(hid, c.transport);
  c.id = (await ctx.device.identity(hid, device, c.transport, c.cal)).fields;
  if (c.id.mac) { c.mac = c.id.mac; c.name = ctx.registry[c.mac]?.alias || c.name; remember(c.id); }
  if (!active || !cards.includes(c)) return; // left or unplugged while reading
  ctx.device.output(hid, c.transport, 0, 0, c.color).catch(() => {});
  renderCard(c);
}

const renderEmpty = () => { const e = $('#mEmpty'); if (e) e.hidden = cards.length > 0; };

const boardText = c => esc(confirmedText(ctx.registry[c.mac]?.opened, c.id.hw) || (c.id.board ? t('tech.short', { board: c.id.board }) : ''));
function renderCard(c) {
  const btns = ctx.device.buttons.map(b => `<li data-b="${b.id}">${esc(t(b.labelKey))}</li>`).join('');
  c.el.innerHTML = `<header><span class="sw" aria-hidden="true"></span><h3>${esc(c.name)}</h3>
      <button class="btn small noprint" data-act="id">${t('multi.identify')}</button></header>
    <p class="small meta" data-k="meta"></p>
    <p class="small meta tline"><span>${c.id?.hw ? `${t('field.hw')} ${esc(c.id.hw)}${boardText(c) ? ` · ${boardText(c)}` : ''}` : ''}</span><button class="link" data-act="tech"${c.id ? '' : ' disabled'}>${t('tech.title')}</button></p>
    <div class="mrow"><figure><canvas width="160" height="160" data-k="lc"></canvas><figcaption data-k="ld"></figcaption></figure>
      <figure><canvas width="160" height="160" data-k="rc"></canvas><figcaption data-k="rd"></figcaption></figure></div>
    <div class="mtrig"><span>L2</span><i><b data-k="l2"></b></i><span class="num" data-k="l2v"></span><span>R2</span><i><b data-k="r2"></b></i><span class="num" data-k="r2v"></span></div>
    <div class="mtouch" data-k="tp"></div>
    <p class="small num" data-k="imu"></p>
    <p class="small"><span class="num" data-k="cnt"></span> ${t('multi.buttonsSeen')}</p><ul class="mbtns">${btns}</ul>`;
  c.q = k => c.el.querySelector(`[data-k="${k}"]`);
  c.el.querySelector('[data-act="tech"]').onclick = () => {
    const b = ctx.device.battery(c.s);
    showTechnical(c.name, c.id, [[t('field.battery'), b && batteryText(b)]], () => { c.name = ctx.registry[c.mac]?.alias || c.name; renderCard(c); });
  };
  c.el.querySelector('[data-act="id"]').onclick = async () => {
    const off = () => ctx.device.output(c.hid, c.transport, 0, 0, c.color).catch(() => {});
    await ctx.device.output(c.hid, c.transport, 200, 200, [255, 255, 255]).catch(() => {});
    setTimeout(off, 500);
  };
}

function stick(cv, x, y, ink) {
  const g = cv.getContext('2d'), w = cv.width, r = w / 2 - 4;
  g.clearRect(0, 0, w, w);
  g.strokeStyle = ink; g.globalAlpha = .35; g.lineWidth = 1;
  g.beginPath(); g.arc(w / 2, w / 2, r, 0, 7); g.moveTo(w / 2, 4); g.lineTo(w / 2, w - 4); g.moveTo(4, w / 2); g.lineTo(w - 4, w / 2); g.stroke();
  g.globalAlpha = 1; g.fillStyle = ink;
  g.beginPath(); g.arc(w / 2 + (x - 128) / 128 * r, w / 2 + (y - 128) / 128 * r, 6, 0, 7); g.fill();
}

function drift(rest) {
  if (rest.length < REST) return `${t('multi.drift')}: ${t('multi.handsOff')}`;
  const v = Math.max(Math.abs(mean(rest.map(p => p.x)) - 128), Math.abs(mean(rest.map(p => p.y)) - 128));
  return `${badge(gradeLow(v, LIMITS.stickDrift), '')} ${t('multi.drift')} ${v.toFixed(1)}`;
}

function draw(now) {
  raf = requestAnimationFrame(draw);
  const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim() || '#000';
  for (const c of cards) {
    if (!c.q || !c.s) continue;
    if (now - c.t0 > 1000) { c.hz = Math.round(c.n * 1000 / (now - c.t0)); c.n = 0; c.t0 = now; }
    const s = c.s, bat = ctx.device.battery(s);
    c.q('meta').textContent = [t(ctx.device.modelKey(c.device.productId)), t('transport.' + c.transport), bat?.pct != null ? `${bat.pct}% ${t(bat.key)}` : '', c.hz ? `${c.hz} Hz` : '', c.mac ? '…' + c.mac.slice(-5) : ''].filter(Boolean).join(' · ');
    stick(c.q('lc'), s.lx, s.ly, ink); stick(c.q('rc'), s.rx, s.ry, ink);
    c.q('ld').innerHTML = `L · ${drift(c.restL)}`; c.q('rd').innerHTML = `R · ${drift(c.restR)}`;
    for (const k of ['l2', 'r2']) { c.q(k).style.width = (s[k] / 2.55) + '%'; c.q(k + 'v').textContent = s[k]; }
    c.q('tp').innerHTML = (s.touches || []).map(p => `<i style="left:${p.x / 19.2}%;top:${p.y / 9.42}%"></i>`).join('');
    c.q('imu').textContent = s.gyro ? `${t('multi.gyro')} ${s.gyro.map(v => v.toFixed(0)).join(' / ')} °/s · ${s.aMag.toFixed(2)} g` : '';
    c.q('cnt').textContent = `${c.seen.size}/${ctx.device.buttons.length}`;
    for (const li of c.el.querySelectorAll('.mbtns li')) {
      const b = ctx.device.buttons.find(x => x.id === li.dataset.b);
      li.classList.toggle('on', !!b.test(s)); li.classList.toggle('seen', c.seen.has(b.id));
    }
  }
}
