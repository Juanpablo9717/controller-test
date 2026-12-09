// Guided test steps. Each step: { id, camera, keys (tests it fills), enter(), leave?() }.
// enter() may assign this.finish / this.draw / this.onDisconnect (reset by the runner on every step).
import { $, esc, mean, std, pp, median, gradeLow, gradeHigh, worst, sleep } from './util.js';
import { t, num } from './i18n.js';
import { ctx, LIMITS, T, E, L, ui, next, skip, later, alive, stepToken, ask, connect, resetLink, setOutput, saveRegistry, banner, pressed, doneButtons } from './core.js';
import { evalUsb, evalBt } from './report.js';

const C = 128;
const sectors = () => new Array(36).fill(0);
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const FONT = '"Archivo Variable", system-ui, sans-serif';
const fmtSigned = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + num(Math.abs(v));

// ---- Canvas helpers (canvas is 1040x520, drawn at 2x) ----
function clear(g) { g.clearRect(0, 0, g.canvas.width, g.canvas.height); g.font = `500 24px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; }
function polar(g, cx, cy, R, st, x, y, label) {
  const k = R / 128;
  g.lineWidth = 2; g.strokeStyle = css('--rule');
  g.beginPath(); g.arc(cx, cy, 127 * k, 0, 7); g.stroke();
  g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  g.strokeStyle = css('--pass'); g.setLineDash([4, 6]); g.beginPath(); g.arc(cx, cy, LIMITS.stickDrift.pass * k, 0, 7); g.stroke(); g.setLineDash([]);
  if (st) {
    g.strokeStyle = css('--ink'); g.lineWidth = 2; g.beginPath();
    st.forEach((r, i) => { const a = (i + 0.5) / st.length * Math.PI * 2; const px = cx + Math.cos(a) * r * k, py = cy + Math.sin(a) * r * k; i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.closePath(); g.stroke();
  }
  g.fillStyle = css('--signal'); g.beginPath(); g.arc(cx + (x - C) * k, cy + (y - C) * k, 8, 0, 7); g.fill();
  g.fillStyle = css('--ink-2'); g.fillText(label, cx, cy + R + 28);
}
function bar(g, x, y, w, h, frac, color, label) {
  g.fillStyle = css('--rule'); g.fillRect(x, y, w, h);
  g.fillStyle = color; const f = Math.max(0, Math.min(1, frac)); g.fillRect(x, y + h * (1 - f), w, h * f);
  g.fillStyle = css('--ink-2'); g.fillText(label, x + w / 2, y + h + 26);
}
const stickCallouts = s => [
  { anchor: 'stickL', text: `L  X ${fmtSigned(s.lx - C)}  Y ${fmtSigned(s.ly - C)}` },
  { anchor: 'stickR', text: `R  X ${fmtSigned(s.rx - C)}  Y ${fmtSigned(s.ry - C)}` },
];
const dev = () => ctx.device;

export const STEPS = [
  { id: 'usb', camera: 'idle',
    enter() {
      ctx.pad?.setTurntable(true);
      ui.actions([[t('act.connect'), async () => {
        const tok = stepToken();
        if (!(await connect()) || !alive(tok)) return;
        resetLink();
        if (ctx.queue && ctx.cur.identity.pid && ctx.hid.dev.productId.toString(16).toUpperCase().padStart(4, '0') !== ctx.cur.identity.pid) {
          banner(t('err.otherController', { name: esc(ctx.cur.label) })); return;
        }
        if (ctx.transport === 'bt' || ctx.transport === 'bt-basic') banner(t('step.usb.isBt'));
        ctx.cur.identity.transport = ctx.transport;
        next();
      }, true], [t('act.skip'), skip]]);
    },
  },
  { id: 'identity', camera: 'three',
    async enter() {
      const tok = stepToken();
      if (!ctx.hid.dev) return next();
      if (ctx.transport === 'bt-basic') await dev().enableFullBluetooth(ctx.hid, () => ctx.transport);
      if (!alive(tok)) return;
      ui.status(t('step.identity.reading'));
      ctx.cal = await dev().readCalibration(ctx.hid, ctx.transport);
      if (!alive(tok) || !ctx.hid.dev) return;
      const { fields, evidence } = await dev().identity(ctx.hid, ctx.hid.dev, ctx.transport, ctx.cal);
      if (!alive(tok)) return;
      const id = Object.assign(ctx.cur.identity, fields);
      for (const [k, ev] of Object.entries(evidence)) E(k, ev);
      const bat = dev().battery(ctx.S);
      if (bat) ctx.cur.raw.usbBattery = bat;
      setOutput(0, 0, [0, 0, 40]).catch(() => {});
      const na = t('common.na');
      ui.status(`<dl class="kv">
        <dt>${t('field.model')}</dt><dd>${esc(t(id.modelKey))}</dd>
        <dt>${t('field.board')}</dt><dd>${esc(id.board || na)}</dd>
        <dt>${t('field.fw')}</dt><dd>${esc(id.fw || na)}${id.buildDate ? ' · ' + esc(id.buildDate) : ''}</dd>
        <dt>${t('field.mac')}</dt><dd>${esc(id.mac || na)}</dd>
        <dt>${t('field.battery')}</dt><dd>${bat ? `${bat.pct ?? '?'} % · ${t(bat.key)}` : na}</dd></dl>`);
      const known = id.mac && ctx.registry[id.mac];
      if (known) {
        ctx.cur.label = known.alias;
        ui.hero(esc(known.alias));
        ui.instr(t('step.identity.known', { n: known.count || 0 }));
      } else if (id.mac) {
        ui.instr(`${t('step.identity.new')}<input id="alias" class="input" maxlength="40" placeholder="${esc(t('step.identity.aliasPh'))}" aria-label="${esc(t('step.identity.aliasLabel'))}">`);
      } else ui.instr(t('step.identity.noMac'));
      const proceed = () => {
        const alias = $('#alias')?.value.trim();
        if (id.mac) {
          const e = ctx.registry[id.mac] || (ctx.registry[id.mac] = { firstSeen: new Date().toISOString(), count: 0 });
          if (alias) e.alias = alias;
          e.alias ||= ctx.cur.label;
          Object.assign(e, { modelKey: id.modelKey, board: id.board || null, fw: id.fw || null });
          ctx.cur.label = e.alias; saveRegistry();
        }
        next();
      };
      ui.actions([[t('act.continue'), proceed, true]]);
      $('#alias')?.focus();
      $('#alias')?.addEventListener('keydown', e => { if (e.key === 'Enter') proceed(); });
      ask(proceed);
    },
  },
  { id: 'rest', camera: 'idle', keys: ['l_drift', 'l_noise', 'r_drift', 'r_noise', 'accel'],
    enter() {
      let phase = 'wait', t0 = 0, buf;
      const restart = (tt, msg) => { phase = 'wait'; t0 = tt; if (msg) ui.status(msg); };
      ui.std();
      ctx.onReport = (s, tt) => {
        ctx.pad?.setCallouts(stickCallouts(s));
        if (!t0) t0 = tt;
        if (phase === 'wait') {
          ui.hero(`${Math.ceil((2000 - (tt - t0)) / 1000)}`); ui.status(t('step.rest.preparing'));
          if (tt - t0 > 2000) { phase = 'cap'; t0 = tt; buf = { lx: [], ly: [], rx: [], ry: [], l2: [], r2: [], g: [[], [], []], a: [], ref: s.aMag }; }
          return;
        }
        const moved = (s.full && (Math.abs(s.aMag - buf.ref) > 0.12 || s.gyro.some(v => Math.abs(v) > 25))) ||
          Math.hypot(s.lx - C, s.ly - C) > 50 || Math.hypot(s.rx - C, s.ry - C) > 50;
        if (moved) return restart(tt, t('step.rest.moved'));
        for (const k of ['lx', 'ly', 'rx', 'ry', 'l2', 'r2']) buf[k].push(s[k]);
        if (s.full) { s.gyro.forEach((v, i) => buf.g[i].push(v)); buf.a.push(s.aMag); }
        ui.hero(`${Math.ceil((3000 - (tt - t0)) / 1000)}`); ui.status(t('step.rest.measuring'));
        if (tt - t0 >= 3000) { ctx.onReport = null; evalRest(buf); ui.hero('✓'); later(next, 500); }
      };
    },
  },
  { id: 'buttons', camera: 'idle', keys: ['buttons'], allowOptionsSkip: false,
    enter() {
      const all = dev().buttons, name = b => t(b.labelKey);
      const missing = () => all.filter(b => !doneButtons.has(b.id));
      const show = () => {
        ui.hero(`${doneButtons.size}<span class="of">/${all.length}</span>`);
        ui.status(missing().length ? `${t('step.buttons.missing')} ${missing().map(name).join(', ')}` : '');
      };
      this.finish = () => {
        const m = missing().map(name);
        T('buttons', m.length ? 'fail' : 'pass', `${doneButtons.size}/${all.length}`, m.length ? L('det.buttons.fail', { list: m.join(', ') }) : L('det.buttons.ok'));
      };
      show();
      const std = () => ui.actions([[t('act.finish'), () => {
        if (!missing().length) { this.finish(); return next(); }
        ui.status(t('step.buttons.sure', { list: missing().map(name).join(', ') }));
        ui.actions([[t('act.keepTesting'), () => { show(); std(); }, true], [t('act.markFail'), () => { this.finish(); next(); }], [t('act.skip'), skip]]);
      }], [t('act.skip'), skip]]);
      std();
      ctx.onReport = s => {
        let changed = false;
        for (const b of all) if (s.pressed.has(b.id) && !doneButtons.has(b.id)) { doneButtons.add(b.id); changed = true; }
        if (changed) { show(); if (!missing().length) { this.finish(); ctx.onReport = null; later(next, 600); } }
      };
    },
  },
  { id: 'triggers', camera: 'front', keys: ['triggers'],
    enter() {
      const m = { l2: [255, 0], r2: [255, 0] };
      this.finish = () => {
        const rest = ctx.cur.raw.trigRest ?? Math.max(m.l2[0], m.r2[0]);
        const maxV = Math.min(m.l2[1], m.r2[1]);
        T('triggers', worst(gradeLow(rest, LIMITS.trigRest), gradeHigh(maxV, LIMITS.trigMax)), `L2 ${m.l2[1]} · R2 ${m.r2[1]}`,
          L('det.triggers', { rest: num(rest), restMax: LIMITS.trigRest.pass, max: LIMITS.trigMax.pass }));
      };
      this.draw = g => { const S = ctx.S; clear(g); bar(g, 300, 30, 140, 420, (S?.l2 || 0) / 255, css('--signal'), `L2 ${S?.l2 ?? 0} · max ${m.l2[1]}`); bar(g, 600, 30, 140, 420, (S?.r2 || 0) / 255, css('--signal'), `R2 ${S?.r2 ?? 0} · max ${m.r2[1]}`); };
      ui.std();
      ctx.onReport = s => {
        for (const k of ['l2', 'r2']) { m[k][0] = Math.min(m[k][0], s[k]); m[k][1] = Math.max(m[k][1], s[k]); }
        ui.hero(`${s.l2}<span class="of"> · </span>${s.r2}`);
        ctx.pad?.setCallouts([{ anchor: 'l2', text: `L2 ${s.l2}` }, { anchor: 'r2', text: `R2 ${s.r2}` }]);
        if (m.l2[1] >= LIMITS.trigMax.pass && m.r2[1] >= LIMITS.trigMax.pass && s.l2 < 10 && s.r2 < 10) { ctx.onReport = null; this.finish(); later(next, 400); }
      };
    },
  },
  { id: 'sticks', camera: 'top', keys: ['l_range', 'l_circ', 'r_range', 'r_circ'],
    enter() {
      const sec = { l: sectors(), r: sectors() };
      const t0 = performance.now();
      this.finish = () => {
        for (const side of ['l', 'r']) {
          const a = sec[side], minR = Math.min(...a), med = median(a);
          const circ = mean(a.map(r => Math.abs(r - med))) / 127 * 100;
          T(side + '_range', gradeHigh(minR, LIMITS.stickRange), `${num(minR)} / 127`, L('det.range', { ideal: LIMITS.stickRange.pass }));
          T(side + '_circ', minR < 60 ? 'fail' : gradeLow(circ, LIMITS.stickCirc), `${num(circ, 1)} %`, L('det.circ', { ideal: LIMITS.stickCirc.pass }));
        }
      };
      this.draw = g => { const S = ctx.S; clear(g); if (!S) return; polar(g, 270, 240, 200, sec.l, S.lx, S.ly, t('common.left')); polar(g, 770, 240, 200, sec.r, S.rx, S.ry, t('common.right')); };
      ui.std();
      ctx.onReport = s => {
        for (const [side, x, y] of [['l', s.lx, s.ly], ['r', s.rx, s.ry]]) {
          const dx = x - C, dy = y - C, r = Math.hypot(dx, dy);
          if (r < 60) continue;
          const i = Math.floor(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 36) % 36;
          sec[side][i] = Math.max(sec[side][i], r);
        }
        const covered = side => sec[side].filter(r => r >= LIMITS.stickRange.warn).length;
        ui.hero(`${Math.round((covered('l') + covered('r')) / 72 * 100)}<span class="of"> %</span>`);
        ui.status(t('step.sticks.progress', { l: covered('l'), r: covered('r') }));
        if (covered('l') === 36 && covered('r') === 36 && performance.now() - t0 > 4000) { ctx.onReport = null; this.finish(); later(next, 600); }
      };
    },
  },
  { id: 'return', camera: 'top', keys: ['l_return', 'r_return'],
    enter() {
      const st = { l: { armed: false, vals: [] }, r: { armed: false, vals: [] } };
      this.finish = () => {
        for (const side of ['l', 'r']) {
          const v = st[side].vals;
          if (!v.length) { T(side + '_return', 'na', L('val.notTested'), L('det.return.none')); continue; }
          const w = Math.max(...v);
          T(side + '_return', gradeLow(w, LIMITS.stickReturn), num(w), L('det.return', { ideal: LIMITS.stickReturn.pass, n: v.length, vals: v.join(', ') }));
        }
      };
      this.draw = g => { const S = ctx.S; clear(g); if (!S) return; polar(g, 270, 240, 200, null, S.lx, S.ly, `${t('common.left')}: ${st.l.vals.join(' · ') || '—'}`); polar(g, 770, 240, 200, null, S.rx, S.ry, `${t('common.right')}: ${st.r.vals.join(' · ') || '—'}`); };
      ui.std();
      const show = () => { ui.hero(`${st.l.vals.length + st.r.vals.length}<span class="of">/6</span>`); ui.status(t('step.return.progress', { l: st.l.vals.length, r: st.r.vals.length })); };
      show();
      ctx.onReport = s => {
        for (const [side, kx, ky] of [['l', 'lx', 'ly'], ['r', 'rx', 'ry']]) {
          const o = st[side], r = Math.hypot(s[kx] - C, s[ky] - C);
          if (r >= 100) o.armed = true;
          else if (o.armed && r < 40 && o.vals.length < 3) {
            o.armed = false;
            later(() => {
              const S = ctx.S; if (!S) return;
              o.vals.push(Math.max(Math.abs(S[kx] - C), Math.abs(S[ky] - C)));
              show();
              if (st.l.vals.length >= 3 && st.r.vals.length >= 3 && ctx.onReport) { ctx.onReport = null; this.finish(); later(next, 600); }
            }, 500);
          }
        }
      };
    },
  },
  { id: 'touchpad', camera: 'top', keys: ['touchpad'],
    enter() {
      const cells = new Set(); let two = false, outOfRange = false;
      if (!ctx.S?.full) { T('touchpad', 'na', L('val.unavailable'), L('det.noFullMode')); return next(); }
      const { w: TW, h: TH } = dev().touchpad;
      this.finish = () => {
        const cov = cells.size / 32 * 100;
        const g = gradeHigh(cov, LIMITS.touchCover);
        T('touchpad', two ? g : worst(g, 'warn'), `${num(cov)} % · ${two ? '2 ✓' : '2 ✗'}`, L('det.touch', { ideal: LIMITS.touchCover.pass }));
        E('touch', outOfRange ? { status: 'sus', textKey: 'ev.touch.sus' } : { status: 'ok', textKey: 'ev.touch.ok' });
      };
      this.draw = g => {
        clear(g);
        const W = 960, H = 440, x0 = 40, y0 = 20;
        for (let i = 0; i < 32; i++) { const cx = i % 8, cy = Math.floor(i / 8); g.fillStyle = cells.has(i) ? css('--ink') : css('--rule'); g.globalAlpha = cells.has(i) ? 0.85 : 1; g.fillRect(x0 + cx * W / 8 + 2, y0 + cy * H / 4 + 2, W / 8 - 4, H / 4 - 4); }
        g.globalAlpha = 1;
        for (const p of ctx.S?.touches || []) { g.fillStyle = css('--signal'); g.beginPath(); g.arc(x0 + p.x / TW * W, y0 + p.y / TH * H, 16, 0, 7); g.fill(); }
        g.fillStyle = css('--ink-2'); g.fillText(two ? t('step.touchpad.two') : t('step.touchpad.twoPending'), 520, 490);
      };
      ui.std();
      ctx.onReport = s => {
        for (const p of s.touches) {
          if (p.x > TW || p.y > TH) outOfRange = true;
          cells.add(Math.min(7, Math.floor(p.x / (TW / 8))) + Math.min(3, Math.floor(p.y / (TH / 4))) * 8);
        }
        if (s.touches.length === 2) two = true;
        ui.hero(`${Math.round(cells.size / 32 * 100)}<span class="of"> %</span>`);
        ui.status(two ? t('step.touchpad.two') : t('step.touchpad.twoPending'));
        if (cells.size / 32 * 100 >= LIMITS.touchCover.pass && two) { ctx.onReport = null; this.finish(); later(next, 500); }
      };
    },
  },
  { id: 'motion', camera: 'idle', keys: ['gyro'],
    enter() {
      if (!ctx.S?.full) { T('gyro', 'na', L('val.unavailable'), L('det.noFullMode')); return next(); }
      ctx.pad?.setImu(true);
      ui.actions([[t('act.recenter'), () => ctx.pad?.recenter()]]);
      const peak = [0, 0, 0];
      const names = [t('step.motion.pitch'), t('step.motion.yaw'), t('step.motion.roll')];
      this.finish = () => {
        const lo = Math.min(...peak), motion = gradeHigh(lo, LIMITS.gyroMotion);
        const rest = ctx.cur.raw.gyroRest?.status || 'na';
        T('gyro', rest === 'na' ? motion : worst(motion, rest), `${peak.map(v => num(v)).join(' / ')} °/s`,
          L('det.gyro', { ideal: LIMITS.gyroMotion.pass, rest: ctx.cur.raw.gyroRest ? t(ctx.cur.raw.gyroRest.k, ctx.cur.raw.gyroRest.v) : '', cal: ctx.cal?.valid ? '' : t('det.noCal') }));
      };
      ui.std([[t('act.recenter'), () => ctx.pad?.recenter()]]);
      ctx.onReport = s => {
        s.gyro.forEach((v, i) => peak[i] = Math.max(peak[i], Math.abs(v)));
        const ok = peak.filter(p => p >= LIMITS.gyroMotion.pass).length;
        ui.hero(`${ok}<span class="of">/3</span>`);
        ui.status(names.map((n, i) => `${n} <b>${peak[i] >= LIMITS.gyroMotion.pass ? '✓' : num(peak[i])}</b>`).join(' · '));
        if (ok === 3) { ctx.onReport = null; this.finish(); later(next, 500); }
      };
    },
  },
  { id: 'rumble', camera: 'idle', keys: ['rumble_l', 'rumble_r'],
    enter() {
      const tok = stepToken();
      const run = async side => {
        const sideTxt = t(side === 'l' ? 'step.rumble.left' : 'step.rumble.right');
        ui.instr(t('step.rumble.running', { side: sideTxt }));
        ctx.pad?.setShake(side === 'l' ? 1.2 : 0.6);
        ctx.pad?.setCallouts([{ anchor: 'body', text: `${side === 'l' ? 'L' : 'R'} 160/255` }]);
        await setOutput(side === 'l' ? 160 : 0, side === 'r' ? 160 : 0, ctx.led).catch(() => {});
        await sleep(1000);
        await setOutput(0, 0, ctx.led).catch(() => {});
        ctx.pad?.setShake(0);
        if (!alive(tok)) return false;
        ui.instr(t('step.rumble.ask', { side: sideTxt }));
        return new Promise(res => {
          ui.actions([[t('act.yesFelt'), () => res(true), true], [t('act.no'), () => res(false)], [t('act.repeat'), () => res(null)], [t('act.skip'), skip]]);
          ask(res);
        });
      };
      (async () => {
        for (const side of ['l', 'r']) {
          let r; do { r = await run(side); if (!alive(tok)) return; } while (r === null);
          T('rumble_' + side, r ? 'pass' : 'fail', L(r ? 'val.vibrates' : 'val.noVibration'), L('det.userConfirmed'));
        }
        next();
      })();
    },
    leave() { ctx.pad?.setShake(0); setOutput(0, 0, ctx.led).catch(() => {}); },
  },
  { id: 'lightbar', camera: 'rear', keys: ['lightbar'],
    enter() {
      const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
      let i = 0;
      const tick = () => { const c = colors[i++ % 4]; setOutput(0, 0, c).catch(() => {}); ctx.pad?.update(ctx.S, c, doneButtons); };
      tick(); this.timer = setInterval(tick, 800);
      const done = ok => { T('lightbar', ok ? 'pass' : 'fail', L(ok ? 'val.ok' : 'val.fault'), L('det.userConfirmed')); next(); };
      ui.actions([[t('act.yesMatches'), () => done(true), true], [t('act.no'), () => done(false)], [t('act.skip'), skip]]);
      ask(done);
    },
    leave() { clearInterval(this.timer); setOutput(0, 0, [0, 0, 40]).catch(() => {}); },
  },
  { id: 'btConnect', camera: 'idle', keys: ['bt'],
    enter() {
      evalUsb();
      ctx.link = null;
      ui.status(ctx.hid.dev ? t('step.btConnect.waitUnplug') : t('step.btConnect.unplugged'));
      this.onDisconnect = () => ui.status(t('step.btConnect.unplugged'));
      ui.actions([[t('act.connectBt'), async () => {
        const tok = stepToken();
        if (!(await connect()) || !alive(tok)) return;
        if (ctx.transport === 'usb') { ui.status(t('step.btConnect.stillUsb')); return; }
        if (ctx.cur.identity.pid && ctx.hid.dev.productId.toString(16).toUpperCase().padStart(4, '0') !== ctx.cur.identity.pid) { banner(t('err.otherController', { name: esc(ctx.cur.label) })); return; }
        // ponytail: the MAC is unreadable over Bluetooth, so a same-model second controller can't be told apart here
        resetLink();
        if (ctx.transport === 'bt-basic') await dev().enableFullBluetooth(ctx.hid, () => ctx.transport);
        if (!ctx.cal) ctx.cal = await dev().readCalibration(ctx.hid, ctx.transport);
        if (!alive(tok)) return;
        await setOutput(0, 0, [0, 0, 40]).catch(() => {});
        next();
      }, true], [t('act.skipBt'), skip]]);
    },
  },
  { id: 'btStable', camera: 'idle', keys: ['bt'],
    enter() {
      if (ctx.cur.tests.bt) return next(); // Bluetooth was skipped
      const t0 = performance.now();
      resetLink();
      this.onDisconnect = () => { evalBt(true); banner(t('err.btDropped')); next(); };
      this.finish = () => evalBt(false);
      ui.std();
      this.draw = g => {
        clear(g);
        const l = ctx.link; if (!l) return;
        const el = (performance.now() - t0) / 1000;
        g.fillStyle = css('--rule'); g.fillRect(140, 60, 760, 6);
        g.fillStyle = css('--signal'); g.fillRect(140, 60, 760 * Math.min(1, el / 20), 6);
        g.fillStyle = css('--ink-2'); g.font = `500 26px ${FONT}`;
        g.fillText(t('step.btStable.drops', { n: l.drops, gap: num(l.maxGap) }), 520, 200);
        g.fillText(l.saw11 ? t('step.btStable.full') : t('step.btStable.basic'), 520, 260);
      };
      ctx.onReport = () => {
        const l = ctx.link; if (!l || l.n < 2) return;
        const hz = l.n / Math.max(0.001, (l.last - l.t0) / 1000);
        ui.hero(`${num(hz)}<span class="of"> Hz</span>`);
        ctx.pad?.setCallouts([{ anchor: 'lightbar', text: `${num(hz)} Hz` }]);
      };
      this.timer = setInterval(() => { if (performance.now() - t0 >= 20000) { clearInterval(this.timer); evalBt(false); next(); } }, 250);
    },
    leave() { clearInterval(this.timer); },
  },
];

function evalRest(b) {
  for (const [side, kx, ky] of [['l', 'lx', 'ly'], ['r', 'rx', 'ry']]) {
    const mx = mean(b[kx]), my = mean(b[ky]);
    const off = Math.max(Math.abs(mx - C), Math.abs(my - C));
    const noise = Math.max(pp(b[kx]), pp(b[ky]));
    const dz = Math.ceil((off + noise) / 127 * 100);
    T(side + '_drift', gradeLow(off, LIMITS.stickDrift), num(off, 1), L('det.drift', { x: num(mx, 1), y: num(my, 1), ideal: LIMITS.stickDrift.pass, dz }));
    T(side + '_noise', gradeLow(noise, LIMITS.stickNoise), num(noise), L('det.noise', { ideal: LIMITS.stickNoise.pass }));
    ctx.cur.raw[side + 'Drift'] = off;
  }
  ctx.cur.raw.trigRest = Math.max(mean(b.l2), mean(b.r2));
  if (b.a.length) {
    const mag = mean(b.a), err = Math.abs(mag - 1);
    T('accel', gradeLow(err, LIMITS.accelErr), `${num(mag, 2)} g`, L('det.accel', { tol: LIMITS.accelErr.pass, cal: ctx.cal?.valid ? '' : t('det.noCal') }));
    const means = b.g.map(a => Math.abs(mean(a))), stds = b.g.map(std);
    const stuck = b.g.some(a => pp(a) === 0);
    const status = stuck ? 'fail' : worst(gradeLow(Math.max(...means), LIMITS.gyroRestMean), gradeLow(Math.max(...stds), LIMITS.gyroRestStd));
    ctx.cur.raw.gyroRest = stuck ? { status, k: 'det.gyroStuck' } : { status, k: 'det.gyroRest', v: { mean: num(Math.max(...means), 1), std: num(Math.max(...stds), 2) } };
  } else T('accel', 'na', L('val.unavailable'), L('det.noFullMode'));
}
