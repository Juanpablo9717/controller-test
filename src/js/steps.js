// Guided test steps. Each step: { id, camera, keys (tests it fills), enter(), leave?() }.
// enter() may assign this.finish / this.draw / this.onDisconnect (reset by the runner on every step).
import { $, esc, mean, std, pp, median, gradeLow, gradeHigh, worst, sleep } from './util.js';
import { t, num } from './i18n.js';
import { ctx, LIMITS, T, E, L, ui, next, skip, later, alive, stepToken, ask, connect, resetLink, setOutput, saveRegistry, go, toast, samePad, doneButtons } from './core.js';
import { evalUsb, evalBt, showTechnical, batteryText } from './report.js';
import { confirmedText, outdated, remember } from './inspect.js';

const C = 128;
const sectors = () => new Array(36).fill(0);
const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const fmtSigned = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + num(Math.abs(v));

// ---- Live drawings. draw(g, w, h) works in CSS pixels: the canvas follows its box, so labels never shrink. ----
function polar(g, cx, cy, R, { sectors: sec, limit, square, marks = [], x, y, label }) {
  const k = R / 128;
  g.lineWidth = 1.5; g.strokeStyle = css('--ink-2');
  g.beginPath(); g.arc(cx, cy, 127 * k, 0, 7); g.stroke();
  g.strokeStyle = css('--rule'); g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
  if (limit) { // the pass limit of this step
    g.strokeStyle = css('--pass'); g.setLineDash([4, 4]); g.beginPath();
    if (square) g.rect(cx - limit * k, cy - limit * k, limit * k * 2, limit * k * 2); else g.arc(cx, cy, limit * k, 0, 7);
    g.stroke(); g.setLineDash([]);
  }
  sec?.forEach((r, i) => { // covered edge: a thick arc, gaps are still missing
    if (r < LIMITS.stickRange.warn) return;
    g.strokeStyle = css('--ink'); g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, R, i / 36 * Math.PI * 2, (i + 1.05) / 36 * Math.PI * 2); g.stroke();
  });
  g.fillStyle = css('--ink-2'); for (const [mx, my] of marks) { g.beginPath(); g.arc(cx + (mx - C) * k, cy + (my - C) * k, 4, 0, 7); g.fill(); }
  dot(g, cx + (x - C) * k, cy + (y - C) * k, 7);
  g.fillStyle = css('--ink'); g.fillText(label, cx, cy + R + 20);
}
function dot(g, x, y, r) { g.fillStyle = css('--signal'); g.strokeStyle = css('--ink'); g.lineWidth = 2; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke(); }
// Two sticks side by side, as large as the box allows.
function twoSticks(g, w, h, l, r) {
  const R = Math.max(30, Math.min(w / 4 - 14, (h - 44) / 2)), cy = R + 8;
  polar(g, w / 4, cy, R, l); polar(g, w * 3 / 4, cy, R, r);
}
// HTML meters: name, bar with its target, and a tick once reached.
const meters = rows => `<div class="meters">${rows.map(r => `<div class="meter${r.ok ? ' ok' : ''}"><span>${r.name}</span><b class="num">${r.text}</b>
  <i><u style="width:${Math.min(100, r.v / r.max * 100).toFixed(1)}%"></u><s style="left:${r.target / r.max * 100}%"></s></i></div>`).join('')}</div>`;
const dots = (n, of) => '●'.repeat(n) + '○'.repeat(of - n);
const stickCallouts = s => [
  { anchor: 'stickL', text: `L  X ${fmtSigned(s.lx - C)}  Y ${fmtSigned(s.ly - C)}` },
  { anchor: 'stickR', text: `R  X ${fmtSigned(s.rx - C)}  Y ${fmtSigned(s.ry - C)}` },
];
const dev = () => ctx.device;

export const STEPS = [
  { id: 'usb', camera: 'idle', needsPad: false,
    enter() {
      ctx.pad?.setTurntable(true);
      ui.status(t('step.usb.help'));
      ui.actions([[t('act.connect'), async () => {
        const tok = stepToken();
        if (!(await connect()) || !alive(tok)) return;
        if (!samePad()) return;
        resetLink();
        if (ctx.transport === 'bt' || ctx.transport === 'bt-basic') toast(t('step.usb.isBt'), [], 'info');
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
      // Re-read on a controller that already has results: a different MAC means a different controller.
      const mac = ctx.cur.identity.mac;
      if (mac && fields.mac && mac !== fields.mac) { ui.status(''); return toast(t('err.otherController', { name: esc(ctx.cur.label) })); }
      const id = Object.assign(ctx.cur.identity, fields);
      for (const [k, ev] of Object.entries(evidence)) E(k, ev);
      const bat = dev().battery(ctx.S);
      if (bat) ctx.cur.raw.usbBattery = bat;
      setOutput(0, 0, [0, 0, 40]).catch(() => {});
      const na = t('common.na');
      ui.status(`<dl class="kv">
        <dt>${t('field.model')}</dt><dd>${esc(t(id.modelKey))}</dd>
        <dt>${t('field.hw')}</dt><dd>${esc(id.hw || na)}</dd>
        <dt>${t('field.board')}</dt><dd>${esc(id.board || na)}</dd>
        <dt>${t('field.fw')}</dt><dd>${esc(id.fw || na)}${id.buildDate ? ' · ' + esc(id.buildDate) : ''}</dd>
        <dt>${t('field.mac')}</dt><dd>${esc(id.mac || na)}</dd>
        <dt>${t('field.battery')}</dt><dd>${bat ? batteryText(bat) : na}</dd></dl>`);
      const known = id.mac && ctx.registry[id.mac];
      if (known?.opened) $('#readout').insertAdjacentHTML('beforeend', `<p class="${outdated(known.opened, id.hw) ? 'alert' : 'confirmed'}"><b>${outdated(known.opened, id.hw) ? t('open.changed', { old: esc(known.opened.hw), now: esc(id.hw) }) : esc(confirmedText(known.opened) || t('open.done'))}</b></p>`);
      if (ctx.demo) ui.instr(t('demo.identity'));
      else if (known) {
        ctx.cur.label = known.alias;
        ui.hero(esc(known.alias));
        ui.instr(t('step.identity.known', { n: known.count || 0 }));
      } else if (id.mac) {
        ui.instr(`${t('step.identity.new')}<label class="field">${esc(t('step.identity.aliasLabel'))}<input id="alias" class="input" maxlength="40" placeholder="${esc(t('step.identity.aliasPh'))}"></label>`);
      } else ui.instr(t('step.identity.noMac'));
      const proceed = () => {
        const alias = $('#alias')?.value.trim();
        if (id.mac) {
          const e = ctx.registry[id.mac] || (ctx.registry[id.mac] = { firstSeen: new Date().toISOString(), count: 0 });
          if (alias) e.alias = alias;
          e.alias ||= ctx.cur.label;
          remember(id);
          ctx.cur.label = e.alias; saveRegistry();
        }
        next();
      };
      const details = () => {
        const b = dev().battery(ctx.S);
        showTechnical($('#alias')?.value.trim() || ctx.cur.label, id, [[t('field.battery'), b && batteryText(b)]]);
      };
      ui.actions([[t('act.continue'), proceed, true], [t('tech.title'), details]]);
      $('#alias')?.focus();
      $('#alias')?.addEventListener('keydown', e => { if (e.key === 'Enter') proceed(); });
      ask(proceed);
    },
  },
  { id: 'rest', camera: 'idle', keys: ['l_drift', 'l_noise', 'r_drift', 'r_noise', 'accel'],
    enter() {
      let phase = 'wait', t0 = 0, buf, note = t('step.rest.preparing');
      ui.std();
      ctx.onReport = (s, tt) => {
        ctx.pad?.setCallouts(stickCallouts(s));
        if (!t0) t0 = tt;
        if (phase === 'wait') {
          ui.hero(`${Math.ceil((5000 - (tt - t0)) / 1000)}`); ui.status(note);
          if (tt - t0 > 2000) { phase = 'cap'; t0 = tt; buf = { lx: [], ly: [], rx: [], ry: [], l2: [], r2: [], g: [[], [], []], a: [], ref: s.aMag }; }
          return;
        }
        const moved = (s.full && (Math.abs(s.aMag - buf.ref) > 0.12 || s.gyro.some(v => Math.abs(v) > 25))) ||
          Math.hypot(s.lx - C, s.ly - C) > 50 || Math.hypot(s.rx - C, s.ry - C) > 50;
        if (moved) { phase = 'wait'; t0 = tt; note = `<b>${t('step.rest.moved')}</b>`; ui.say(t('step.rest.moved')); return; }
        for (const k of ['lx', 'ly', 'rx', 'ry', 'l2', 'r2']) buf[k].push(s[k]);
        if (s.full) { s.gyro.forEach((v, i) => buf.g[i].push(v)); buf.a.push(s.aMag); }
        ui.hero(`${Math.ceil((3000 - (tt - t0)) / 1000)}`); ui.status(t('step.rest.measuring'));
        if (tt - t0 >= 3000) { ctx.onReport = null; evalRest(buf); next(); }
      };
    },
  },
  { id: 'buttons', camera: 'buttons', keys: ['buttons'], allowOptionsSkip: false,
    enter() {
      const all = dev().buttons, name = b => t(b.labelKey);
      const missing = () => all.filter(b => !doneButtons.has(b.id));
      const show = () => {
        ui.hero(`${doneButtons.size}<span class="of">/${all.length}</span>`);
        ui.status(`<ul class="keys">${all.map(b => `<li class="${doneButtons.has(b.id) ? 'seen' : ''}${ctx.S?.pressed.has(b.id) ? ' on' : ''}">${doneButtons.has(b.id) ? '✓ ' : ''}${esc(name(b))}</li>`).join('')}</ul>`);
      };
      this.finish = () => {
        const m = missing().map(name);
        T('buttons', m.length ? 'fail' : 'pass', `${doneButtons.size}/${all.length}`, m.length ? L('det.buttons.fail', { list: m.join(', ') }) : L('det.buttons.ok'));
      };
      show();
      let asking = false;
      const std = () => ui.actions([[t('act.finish'), () => {
        if (!missing().length) { this.finish(); return next(); }
        asking = true;
        ui.status(t('step.buttons.sure', { list: missing().map(name).join(', ') }));
        ui.actions([[t('act.keepTesting'), () => { asking = false; std(); }, true], [t('act.markFail'), () => { this.finish(); next(); }], [t('act.skip'), skip]]);
      }], [t('act.skip'), skip]]);
      std();
      ctx.onReport = s => {
        const n = doneButtons.size;
        for (const b of all) if (s.pressed.has(b.id)) doneButtons.add(b.id);
        if (doneButtons.size > n && !missing().length) { show(); this.finish(); ctx.onReport = null; later(next, 600); }
      };
      this.paint = () => asking || show();
    },
  },
  { id: 'triggers', camera: 'front', keys: ['triggers'],
    enter() {
      const m = { l2: [255, 0], r2: [255, 0] };
      this.finish = () => {
        if (Math.max(m.l2[1], m.r2[1]) < 30) return T('triggers', 'na', L('val.notTested'), L('det.noInput'));
        const rest = ctx.cur.raw.trigRest ?? Math.max(m.l2[0], m.r2[0]);
        const maxV = Math.min(m.l2[1], m.r2[1]);
        T('triggers', worst(gradeLow(rest, LIMITS.trigRest), gradeHigh(maxV, LIMITS.trigMax)), `L2 ${m.l2[1]} · R2 ${m.r2[1]}`,
          L('det.triggers', { rest: num(rest), restMax: LIMITS.trigRest.pass, max: LIMITS.trigMax.pass }));
      };
      this.paint = () => {
        const S = ctx.S; if (!S) return;
        const full = k => m[k][1] >= LIMITS.trigMax.pass;
        ui.status(meters(['l2', 'r2'].map(k => ({ name: `${k.toUpperCase()} · ${t(!full(k) ? 'step.triggers.squeeze' : S[k] >= 10 ? 'step.triggers.release' : 'step.triggers.done')}`, v: S[k], max: 255, target: LIMITS.trigMax.pass, ok: full(k), text: S[k] }))));
      };
      ui.std();
      ctx.onReport = s => {
        for (const k of ['l2', 'r2']) { m[k][0] = Math.min(m[k][0], s[k]); m[k][1] = Math.max(m[k][1], s[k]); }
        ctx.pad?.setCallouts([{ anchor: 'l2', text: `L2 ${s.l2}` }, { anchor: 'r2', text: `R2 ${s.r2}` }]);
        if (m.l2[1] >= LIMITS.trigMax.pass && m.r2[1] >= LIMITS.trigMax.pass && s.l2 < 10 && s.r2 < 10) { ctx.onReport = null; this.finish(); later(next, 400); }
      };
    },
  },
  { id: 'sticks', camera: 'top', keys: ['l_range', 'l_circ', 'r_range', 'r_circ'],
    enter() {
      const sec = { l: sectors(), r: sectors() };
      const covered = side => sec[side].filter(r => r >= LIMITS.stickRange.warn).length;
      const t0 = performance.now();
      this.finish = () => {
        for (const side of ['l', 'r']) {
          const a = sec[side], minR = Math.min(...a), med = median(a);
          // Part of the edge was never visited: nothing to grade yet.
          if (!minR) { for (const k of ['_range', '_circ']) T(side + k, 'na', L('val.notTested'), L(a.some(Boolean) ? 'det.partial' : 'det.noInput')); continue; }
          const circ = mean(a.map(r => Math.abs(r - med))) / 127 * 100;
          T(side + '_range', gradeHigh(minR, LIMITS.stickRange), `${num(minR)} / 127`, L('det.range', { ideal: LIMITS.stickRange.pass }));
          T(side + '_circ', minR < 60 ? 'fail' : gradeLow(circ, LIMITS.stickCirc), `${num(circ, 1)} %`, L('det.circ', { ideal: LIMITS.stickCirc.pass }));
        }
      };
      const side = (k, x, y, name) => ({ sectors: sec[k], limit: LIMITS.stickRange.pass, x, y, label: `${name} ${Math.round(covered(k) / 36 * 100)} %` });
      this.draw = (g, w, h) => { const S = ctx.S; if (S) twoSticks(g, w, h, side('l', S.lx, S.ly, t('common.left')), side('r', S.rx, S.ry, t('common.right'))); };
      ui.std();
      ctx.onReport = s => {
        for (const [side, x, y] of [['l', s.lx, s.ly], ['r', s.rx, s.ry]]) {
          const dx = x - C, dy = y - C, r = Math.hypot(dx, dy);
          if (r < 60) continue;
          const i = Math.floor(((Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 36) % 36;
          sec[side][i] = Math.max(sec[side][i], r);
        }
        ui.hero(`${Math.round((covered('l') + covered('r')) / 72 * 100)}<span class="of"> %</span>`);
        ui.status(t('step.sticks.progress'));
        if (covered('l') === 36 && covered('r') === 36 && performance.now() - t0 > 4000) { ctx.onReport = null; this.finish(); later(next, 600); }
      };
    },
  },
  { id: 'return', camera: 'top', keys: ['l_return', 'r_return'],
    enter() {
      const st = { l: { armed: false, vals: [], pts: [] }, r: { armed: false, vals: [], pts: [] } };
      this.finish = () => {
        for (const side of ['l', 'r']) {
          const v = st[side].vals;
          if (!v.length) { T(side + '_return', 'na', L('val.notTested'), L('det.return.none')); continue; }
          const w = Math.max(...v);
          T(side + '_return', gradeLow(w, LIMITS.stickReturn), num(w), L('det.return', { ideal: LIMITS.stickReturn.pass, n: v.length, vals: v.join(', ') }));
        }
      };
      const side = (o, x, y, name) => ({ limit: LIMITS.stickReturn.pass, square: true, marks: o.pts, x, y, label: `${name} ${dots(o.vals.length, 3)}` });
      this.draw = (g, w, h) => { const S = ctx.S; if (S) twoSticks(g, w, h, side(st.l, S.lx, S.ly, t('common.left')), side(st.r, S.rx, S.ry, t('common.right'))); };
      ui.std();
      const show = () => { ui.hero(`${st.l.vals.length + st.r.vals.length}<span class="of">/6</span>`); ui.status(st.l.armed || st.r.armed ? `<b>${t('step.return.letGo')}</b>` : t('step.return.push')); };
      this.paint = show;
      ctx.onReport = s => {
        for (const [side, kx, ky] of [['l', 'lx', 'ly'], ['r', 'rx', 'ry']]) {
          const o = st[side], r = Math.hypot(s[kx] - C, s[ky] - C);
          if (r >= 100) o.armed = true;
          else if (o.armed && r < 40 && o.vals.length < 3) {
            o.armed = false;
            later(() => {
              const S = ctx.S; if (!S) return;
              o.pts.push([S[kx], S[ky]]);
              o.vals.push(Math.max(Math.abs(S[kx] - C), Math.abs(S[ky] - C)));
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
        if (!cells.size) return T('touchpad', 'na', L('val.notTested'), L('det.noInput'));
        const cov = cells.size / 32 * 100;
        const g = gradeHigh(cov, LIMITS.touchCover);
        T('touchpad', two ? g : worst(g, 'warn'), `${num(cov)} % · ${two ? '2 ✓' : '2 ✗'}`, L('det.touch', { ideal: LIMITS.touchCover.pass }));
        E('touch', outOfRange ? { status: 'sus', textKey: 'ev.touch.sus' } : { status: 'ok', textKey: 'ev.touch.ok' });
      };
      this.draw = (g, w, h) => {
        const W = Math.min(w - 4, (h - 4) * TW / TH), H = W * TH / TW, x0 = (w - W) / 2, y0 = 2;
        for (let i = 0; i < 32; i++) {
          const x = x0 + i % 8 * W / 8 + 1.5, y = y0 + Math.floor(i / 8) * H / 4 + 1.5, cw = W / 8 - 3, ch = H / 4 - 3;
          if (cells.has(i)) { g.fillStyle = css('--ink'); g.fillRect(x, y, cw, ch); } else { g.strokeStyle = css('--ink-2'); g.lineWidth = 1; g.strokeRect(x, y, cw, ch); }
        }
        for (const p of ctx.S?.touches || []) dot(g, x0 + p.x / TW * W, y0 + p.y / TH * H, 9);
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
      const peak = [0, 0, 0];
      const names = [t('step.motion.pitch'), t('step.motion.yaw'), t('step.motion.roll')];
      this.finish = () => {
        if (Math.max(...peak) < LIMITS.gyroMotion.warn) return T('gyro', 'na', L('val.notTested'), L('det.noInput'));
        const lo = Math.min(...peak);
        if (lo < LIMITS.gyroMotion.warn && ctx.cur.raw.gyroRest?.status !== 'fail') return T('gyro', 'na', L('val.notTested'), L('det.partial')); // a movement was skipped
        const motion = gradeHigh(lo, LIMITS.gyroMotion);
        const rest = ctx.cur.raw.gyroRest?.status || 'na';
        T('gyro', rest === 'na' ? motion : worst(motion, rest), `${peak.map(v => num(v)).join(' / ')} °/s`,
          L('det.gyro', { ideal: LIMITS.gyroMotion.pass, rest: ctx.cur.raw.gyroRest ? t(ctx.cur.raw.gyroRest.k, ctx.cur.raw.gyroRest.v) : '', cal: ctx.cal?.valid ? '' : t('det.noCal') }));
      };
      ui.std([[t('act.recenter'), () => ctx.pad?.recenter()]]);
      ctx.onReport = s => {
        s.gyro.forEach((v, i) => peak[i] = Math.max(peak[i], Math.abs(v)));
        const ok = peak.filter(p => p >= LIMITS.gyroMotion.pass).length;
        ui.hero(`${ok}<span class="of">/3</span>`);
        ui.status(meters(names.map((name, i) => ({ name, v: peak[i], max: LIMITS.gyroMotion.pass * 1.25, target: LIMITS.gyroMotion.pass, ok: peak[i] >= LIMITS.gyroMotion.pass, text: peak[i] >= LIMITS.gyroMotion.pass ? '✓' : '' }))));
        if (ok === 3) { ctx.onReport = null; this.finish(); later(next, 500); }
      };
    },
  },
  { id: 'rumble', camera: 'idle', keys: ['rumble_l', 'rumble_r'],
    enter() {
      const tok = stepToken();
      const run = async side => {
        const sideTxt = t(side === 'l' ? 'step.rumble.left' : 'step.rumble.right');
        ui.instr(t('step.rumble.running', { side: sideTxt })); ui.say(sideTxt); ui.actions([]);
        ctx.pad?.setShake(side === 'l' ? 1.2 : 0.6);
        ctx.pad?.setCallouts([{ anchor: 'body', text: `${side === 'l' ? 'L' : 'R'} 160/255` }]);
        await setOutput(side === 'l' ? 160 : 0, side === 'r' ? 160 : 0, ctx.led).catch(() => {});
        await sleep(1000);
        await setOutput(0, 0, ctx.led).catch(() => {});
        ctx.pad?.setShake(0);
        if (!alive(tok)) return false;
        ui.instr(t('step.rumble.ask', { side: sideTxt })); ui.say($('#instr').textContent);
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
      const names = t('step.lightbar.colors').split('|');
      let i = 0;
      const tick = () => { const n = i++ % 4, c = colors[n]; ui.hero(`<span class="swatch" style="background:rgb(${c})"></span>${names[n]}`); setOutput(0, 0, c).catch(() => {}); ctx.pad?.update(ctx.S, c, doneButtons); };
      tick(); this.timer = setInterval(tick, 800);
      const done = ok => { T('lightbar', ok ? 'pass' : 'fail', L(ok ? 'val.ok' : 'val.fault'), L('det.userConfirmed')); next(); };
      ui.actions([[t('act.yesMatches'), () => done(true), true], [t('act.no'), () => done(false)], [t('act.skip'), skip]]);
      ask(done);
    },
    leave() { clearInterval(this.timer); setOutput(0, 0, [0, 0, 40]).catch(() => {}); },
  },
  { id: 'btConnect', camera: 'idle', keys: ['bt'], needsPad: false,
    enter() {
      evalUsb();
      ctx.link = null;
      const help = m => ui.status(`<p><b>${m}</b></p><p class="small">${t('step.btConnect.first')}</p><p class="small">${t('step.btConnect.unlink')}</p>`);
      help(t(ctx.hid.dev && ctx.transport === 'usb' ? 'step.btConnect.waitUnplug' : 'step.btConnect.unplugged'));
      this.onDisconnect = () => help(t('step.btConnect.unplugged'));
      ui.actions([[t('act.connectBt'), async () => {
        const tok = stepToken();
        if (!(await connect()) || !alive(tok)) return;
        if (ctx.transport === 'usb') { help(t('step.btConnect.stillUsb')); return; }
        if (!samePad()) return;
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
  { id: 'btStable', camera: 'idle', keys: ['bt'], needsPad: false,
    enter() {
      if (!ctx.hid.dev || !ctx.transport?.startsWith('bt')) return ctx.manual ? go(ctx.stepIdx - 1) : next(); // no Bluetooth link to measure
      const t0 = performance.now();
      resetLink();
      this.onDisconnect = () => { evalBt(true); toast(t('err.btDropped')); next(); };
      ui.actions([[t('act.skip'), skip]]);
      this.paint = () => {
        const l = ctx.link, el = (performance.now() - t0) / 1000;
        if (!l || l.n < 2) return;
        const hz = l.n / Math.max(0.001, (l.last - l.t0) / 1000);
        ui.hero(`${Math.max(0, Math.ceil(20 - el))}<span class="of"> s</span>`);
        ui.status(`${num(hz)} Hz · ${t('step.btStable.drops', { n: l.drops, gap: num(l.maxGap) })}<br><span class="small">${t(l.saw11 ? 'step.btStable.full' : 'step.btStable.basic')}</span>`);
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
    T(side + '_drift', gradeLow(off, LIMITS.stickDrift), `${num(off, 1)} / 128`, L('det.drift', { x: num(mx, 1), y: num(my, 1), ideal: LIMITS.stickDrift.pass, dz }));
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
