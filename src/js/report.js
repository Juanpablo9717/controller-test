// Grading, verdict, report / comparison / "my controllers" rendering and exports.
import { $, $$, esc, gradeLow, gradeHigh, worst, downloadFile, environment } from './util.js';
import { t, num, fmtDate } from './i18n.js';
import { ctx, LIMITS, TESTS, T, E, L, txt, missingTests, save, saveLog, saveRegistry, saveSummary, history, forget, restore, sure, toast, copyText, setOutput, stopRun } from './core.js';
import { beaconTest } from './metrics.js';
import { openedHtml, bindOpened, confirmedText, readBackup, openGuide } from './inspect.js';

// Shapes carry state together with the word, never colour alone.
const SHAPE = {
  pass: '<svg class="shape pass" viewBox="0 0 12 12" aria-hidden="true"><circle cx="6" cy="6" r="5"/></svg>',
  warn: '<svg class="shape warn" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1 11 11H1Z"/></svg>',
  fail: '<svg class="shape fail" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 1h4l3 3v4l-3 3H4L1 8V4Z"/></svg>',
  na: '<svg class="shape na" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8"/></svg>',
};
SHAPE.ok = SHAPE.pass; SHAPE.sus = SHAPE.warn; SHAPE.bad = SHAPE.fail;
export const shape = st => SHAPE[st] || SHAPE.na;
export const badge = (st, label = t('st.' + st)) => `<span class="st ${st}">${SHAPE[st] || SHAPE.na}${esc(label)}</span>`;
const testName = k => t('test.' + k);
// What a fault means and what to do about it: one text per kind of test, shared by both sides.
export const fixText = k => t('fix.' + k.replace(/^[lr]_|_[lr]$/g, ''));

export function evalUsb() {
  const c = ctx.cur;
  const l = ctx.link;
  if (c.tests.usb && (!l || l.n < 2 || ctx.transport !== 'usb')) return; // nothing newer to grade
  if (c.identity.transport === 'dongle') { T('usb', 'na', L('val.notTested'), L('det.usb.dongle')); T('charging', 'na', L('val.notTested'), ''); return; }
  if (!l || c.identity.transport !== 'usb' || l.n < 2) { T('usb', 'na', L('val.notTested'), L('det.usb.none')); T('charging', 'na', L('val.notTested'), ''); return; }
  const secs = (l.last - l.t0) / 1000, hz = l.n / Math.max(0.001, secs), dropPct = l.drops / Math.max(1, l.n + l.drops) * 100;
  T('usb', l.disc ? 'fail' : gradeLow(dropPct, LIMITS.usbDropPct), `${num(hz)} Hz · ${l.disc}×`, L('det.usb', { s: num(secs), drops: num(dropPct, 2), gap: num(l.maxGap) }));
  const bat = c.raw.usbBattery;
  T('charging', bat?.key === 'bat.charging' || bat?.key === 'bat.full' ? 'pass' : 'fail', bat ? `${bat.pct ?? '?'} %` : t('common.na'), L('det.charging'));
}

export function evalBt(disconnected) {
  const l = ctx.link, c = ctx.cur;
  if (!l) return;
  if (l.hidden && !disconnected) { T('bt', 'na', L('val.notTested'), L('det.hidden')); ctx.link = null; return; }
  const secs = Math.max(0.001, (l.last - l.t0) / 1000), hz = l.n / secs, dropPct = l.drops / Math.max(1, l.n + l.drops) * 100;
  T('bt', disconnected ? 'fail' : worst(gradeHigh(hz, LIMITS.btHz), gradeLow(dropPct, LIMITS.btDropPct)), `${num(hz)} Hz`,
    L(disconnected ? 'det.bt.dropped' : 'det.bt', { s: num(secs), drops: num(dropPct, 1), gap: num(l.maxGap) }));
  E('bt11', l.saw11 ? { status: 'ok', textKey: 'ev.bt11.ok' } : { status: 'sus', textKey: 'ev.bt11.sus' });
  const bat = ctx.device.battery(ctx.S);
  if (bat) c.raw.btBattery = bat;
  ctx.link = null;
}

export function evidenceLevel(c) {
  const ev = Object.values(c.evidence || {});
  if (ev.some(e => e.status === 'bad')) return { lvl: 'high', cls: 'fail' };
  if (ev.some(e => e.status === 'sus')) return { lvl: 'medium', cls: 'warn' };
  if (['fw', 'r81', 'cal'].every(k => c.evidence?.[k]?.status === 'ok')) return { lvl: 'low', cls: 'pass' };
  return { lvl: 'unknown', cls: 'na' };
}

const incomplete = n => t('verdict.why.incomplete', { n }) + (ctx.demo ? '' : ' ' + t('verdict.why.saved'));
// Returns { cls, title, why } rendered in the current language.
export function verdict(c) {
  const of = tier => TESTS.filter(x => x[1] === tier).map(([k]) => ({ k, ...(c.tests[k] || { status: 'na' }) }));
  const crit = of('crit'), sec = of('sec');
  const list = a => a.map(x => testName(x.k)).join('; ');
  const cf = crit.filter(x => x.status === 'fail'), cw = crit.filter(x => x.status === 'warn'), cn = crit.filter(x => x.status === 'na');
  const sf = sec.filter(x => x.status === 'fail'), ev = evidenceLevel(c);
  const all = (...a) => a.filter(Boolean).join('. ').replace(/\.\./g, '.');
  const minor = sf.length && t('verdict.why.minor', { list: list(sf) }), missing = cn.length >= 2 && incomplete(cn.length);
  if (cf.length) return { cls: 'fail', why: all(t('verdict.why.fail', { list: list(cf) }), minor, missing) };
  if (cn.length >= 2) return { cls: 'na', why: all(cw.length && t('verdict.why.wear', { list: list(cw) }), minor, missing) };
  if (cw.length || sf.length || ev.lvl === 'high') return { cls: 'warn', why: [cw.length && t('verdict.why.wear', { list: list(cw) }), sf.length && t('verdict.why.minor', { list: list(sf) }), ev.lvl === 'high' && t('verdict.why.fake')].filter(Boolean).join('. ') };
  const untested = [...cn, ...sec.filter(x => x.status === 'na')].map(x => testName(x.k));
  return { cls: 'pass', why: t('verdict.why.pass') + (untested.length ? ' ' + t('verdict.why.untested', { list: untested.join(', ') }) : '') };
}

export function finishController() {
  stopRun();
  const c = ctx.cur;
  if (ctx.link && ctx.transport === 'usb') evalUsb();
  ctx.queue = null;
  const bat = c.raw.btBattery || c.raw.usbBattery;
  T('battery', !bat ? 'na' : bat.pct != null && bat.pct < 20 ? 'warn' : 'pass', bat ? `${bat.pct ?? '?'} %` : t('common.na'), bat ? L(bat.key) : '');
  T('battery_health', 'na', L('val.notMeasurable'), L('det.batteryHealth'));
  for (const [k] of TESTS) if (!c.tests[k]) T(k, 'na', L('val.notTested'), '');
  c.cls = verdict(c).cls;
  const previous = c.date; // finishing the same run again replaces its record
  c.date = new Date().toISOString();
  record(c, previous);
  save();
  if (ctx.hid.dev) setOutput(0, 0, [0, 0, 0]).catch(() => {});
  showReport(c);
}

async function record(c, previous) {
  if (ctx.demo) return;
  if (previous) await forget({ date: previous });
  const rec = { date: c.date, label: c.label, mac: c.identity.mac || null, identity: c.identity, cls: c.cls, auth: evidenceLevel(c).lvl, tests: c.tests, evidence: c.evidence };
  saveLog(rec);
  if (c.identity.mac) {
    const e = ctx.registry[c.identity.mac] || (ctx.registry[c.identity.mac] = { alias: c.label, firstSeen: rec.date, count: 0 });
    e.count = (e.count || 0) + 1;
    // A quick check of one part must not replace the result of a full test.
    if (rec.cls !== 'na' || !e.last || e.last.cls === 'na') e.last = { date: rec.date, cls: rec.cls, auth: rec.auth };
    if (rec.cls !== 'na') e.hist = [...(e.hist || []), rec.cls].slice(-12);
    saveRegistry();
  }
  saveSummary(summaryMarkdown());
  if (previous) return;
  // Anonymous aggregate only: model, connection types, result, coarse browser/OS. Never the MAC or alias.
  const env = environment(), usb = c.tests.usb?.status !== 'na', bt = c.tests.bt?.status !== 'na';
  beaconTest({
    model: ctx.device.statsModel(parseInt(c.identity.pid, 16)), conn: usb && bt ? 'both' : usb ? 'usb' : bt ? 'bt' : 'none', result: c.cls,
    browser: ['chrome', 'edge', 'opera'].includes(env.browser) ? env.browser : 'other', os: ['win', 'mac', 'linux', 'cros'].includes(env.os) ? env.os : 'other',
    drift: ['l_drift', 'r_drift'].some(k => c.tests[k]?.status === 'fail' || c.tests[k]?.status === 'warn'),
    driftMax: Math.round(Math.max(c.raw.lDrift || 0, c.raw.rDrift || 0)), clone: evidenceLevel(c).lvl === 'high',
  });
}

// ---- Views ----
const failAnchors = c => [
  ['l_drift', 'stickL'], ['l_return', 'stickL'], ['l_circ', 'stickL'], ['r_drift', 'stickR'], ['r_return', 'stickR'], ['r_circ', 'stickR'],
  ['triggers', 'l2'], ['touchpad', 'touchpad'], ['lightbar', 'lightbar'], ['rumble_l', 'body'],
].filter(([k]) => ['fail', 'warn'].includes(c.tests[k]?.status))
  .filter(([, a], i, arr) => arr.findIndex(x => x[1] === a) === i).slice(0, 5)
  .map(([k, anchor]) => ({ anchor, text: `${testName(k)} · ${txt(c.tests[k].value)}` }));

// What the controller says about itself, kept apart from what is only estimated and from what USB can't tell.
// live: values that change, shown where no report row has them.
export function technicalHtml(id, live = []) {
  const row = (k, v) => v ? `<dt>${esc(k)}</dt><dd>${v}</dd>` : '', est = ctx.device.boardEstimate(id), or = a => a.join(' / ');
  const read = [
    [t('field.model'), esc(t(id.modelKey || 'ds4.model.unknown'))], [t('field.usbName'), esc(id.product)], ['VID:PID', id.vid && `${esc(id.vid)}:${esc(id.pid)}`],
    [t('field.connection'), id.transport && esc(t('transport.' + id.transport))], ...live,
    [t('field.hw'), esc(id.hw)], [t('field.fw'), id.fw && esc(id.fw) + (id.series ? ` · ${t('field.series')} ${esc(id.series)}` : '')],
    [t('field.built'), esc(((id.buildDate || '') + ' ' + (id.buildTime || '')).trim())], ['PCBA', esc(id.pcba)],
    [t('field.mac'), esc(id.mac)], [t('field.hostMac'), esc(id.hostMac)], [t('field.note'), id.noteKey && esc(t(id.noteKey))],
  ].map(([k, v]) => row(k, v)).join('');
  const film = !est ? '' : est.film ? `<b>${or(est.film)}</b><div class="small">${t('tech.film.note')}</div>` : t(est.sure === 'conflict' ? 'tech.film.conflict' : est.also.length ? 'tech.film.split' : 'tech.film.weak', { board: est.board, also: or(est.also) });
  const guess = !id.hw ? '' : `<h3>${t('tech.estimated')}</h3><dl class="kv">${row(t('field.board'), est
    ? `<b>${est.board}</b><div class="small">${est.fromFw ? t('tech.board.fromFw', { hw: esc(id.hw), fw: esc(id.fw) }) : t('tech.board.from', { hw: esc(id.hw) })} ${t(est.fromFw ? 'tech.sure.fw' : 'tech.sure.' + est.sure)}${est.also.length ? ' ' + t('tech.board.also', { also: or(est.also) }) : ''}</div>`
    : t('tech.board.none', { hw: esc(id.hw) }))}${row(t('tech.film'), film)}</dl>`;
  const done = ctx.registry[id.mac]?.opened, settled = done?.jds && confirmedText(done, id.hw);
  return `<div class="tech"><section class="opened"><h3>${t('open.title')}</h3>${openedHtml(id)}</section><h3>${t('tech.read')}</h3><dl class="kv">${read}</dl>${id.hw ? guess : `<p>${t('tech.unavailable')}</p>`}
    <h3>${t('tech.unreadable')}</h3><dl class="kv">${row(t('tech.charge'), t('tech.charge.text'))}${row(t('field.serial'), t('field.serialNote'))}</dl>
    ${settled ? '' : `<p class="before"><b>${t('tech.before')}</b> ${t('tech.before.text')}</p>`}</div>`;
}
// changed: what to redraw behind the dialog once something is recorded.
export function showTechnical(name, id, live, changed) {
  const d = document.createElement('dialog');
  d.className = 'sure wide';
  const draw = () => {
    d.innerHTML = `<h2>${esc(name)} · ${t('tech.title')}</h2>${technicalHtml(id, live)}<form method="dialog" class="actions"><button class="btn">${t('act.dismiss')}</button></form>`;
    bindOpened(d, id, name, () => { name = ctx.registry[id.mac]?.alias || name; draw(); changed?.(); });
  };
  draw();
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal(); d.scrollTop = 0;
}
export const batteryText = b => [b.pct != null && `${b.pct} %`, t(b.key)].filter(Boolean).join(' · ');
// The board as confirmed by opening it, or else the estimate, always saying which.
const boardText = id => confirmedText(ctx.registry[id.mac]?.opened, id.hw || ctx.registry[id.mac]?.id?.hw) || (id.board ? t('tech.short', { board: id.board }) : '');

export function showReport(c) {
  const id = c.identity, v = verdict(c), ev = evidenceLevel(c), na = t('common.na');
  const row = ([k]) => { const x = c.tests[k] || { status: 'na', value: '' }; return `<tr><th scope="row">${testName(k)}<div class="small">${esc(txt(x.detail))}</div></th><td class="num">${x.status === 'na' ? '' : esc(txt(x.value))}</td><td>${badge(x.status)}</td></tr>`; };
  const issue = ([k]) => { const x = c.tests[k]; return `<tr><th scope="row">${testName(k)}<div class="fix">${esc(fixText(k))}</div></th><td>${badge(x.status)}</td></tr>`; };
  const issues = TESTS.filter(([k]) => ['fail', 'warn'].includes(c.tests[k]?.status));
  const miss = missingTests(c).length;
  const copyBtn = `<button class="btn icon" id="rCopy"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="12" rx="1.5"/><path d="M15.5 8.5V5A1.5 1.5 0 0 0 14 3.5H6A1.5 1.5 0 0 0 4.5 5v9A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>${t('act.copyReport')}</button>`;
  ctx.cur = c;
  ctx.hooks.view('report');
  ctx.pad?.setCamera('three'); ctx.pad?.setTurntable(false); ctx.pad?.update(null, [0, 0, 0], null);
  ctx.pad?.setCallouts(failAnchors(c));
  $('#panel').innerHTML = `
    <header class="verdict ${v.cls}">
      <p class="verdict-word">${badge(v.cls, t('verdict.' + v.cls))}</p>
      <p class="lead">${esc(v.why)}</p>
      <p class="todo">${esc(t('verdict.do.' + v.cls))}</p>
      <p class="genuine"><span>${t('report.evidence')}</span>${badge(ev.cls, t('auth.' + ev.lvl))}</p>
      <p class="meta"><input id="lbl" class="input inline" value="${esc(c.label)}" aria-label="${esc(t('report.name'))}"> · ${esc(t(id.modelKey || 'ds4.model.unknown'))}${id.mac ? ' · …' + esc(id.mac.slice(-5)) : ''} · ${esc(fmtDate(c.date))}</p>
    </header>
    <div class="actions noprint">
      ${ctx.demo ? `<button class="btn primary" id="rNext">${t('demo.real')}</button>${copyBtn}` : `${miss ? `<button class="btn primary" id="rResume">${t('act.resume', { n: miss })}</button>` : ''}
      <button class="btn ${miss ? '' : 'primary'}" id="rNext">${t('act.testAnother')}</button>
      ${copyBtn}
      <button class="btn" id="rCompare">${t('act.compare')}</button>
      <button class="btn" onclick="print()">${t('act.print')}</button>
      <button class="btn danger" id="rDelete">${t('act.delete')}</button>`}
    </div>
    ${issues.length ? `<section><h2>${t('report.issues')}</h2><table class="tbl">${issues.map(issue).join('')}</table></section>` : ''}
    <section><h2>${t('report.components')}</h2><table class="tbl">
      <tr><th colspan="3" class="group">${t('report.critical')}</th></tr>${TESTS.filter(x => x[1] === 'crit').map(row).join('')}
      <tr><th colspan="3" class="group">${t('report.secondary')}</th></tr>${TESTS.filter(x => x[1] !== 'crit').map(row).join('')}</table></section>
    <section><h2>${t('report.evidence')} ${badge(ev.cls, t('auth.' + ev.lvl))}</h2>
      <p>${esc(t('auth.do.' + ev.lvl))}</p>
      <table class="tbl">${Object.entries(c.evidence || {}).map(([k, e]) => `<tr><th scope="row">${t('ev.name.' + k)}<div class="small">${esc(t(e.textKey, e.vars || {}))}</div></th><td>${badge(e.status)}</td></tr>`).join('')}</table>
      <p class="small">${t('report.evidenceNote')}</p></section>
    <section id="tech"><h2>${t('tech.title')}</h2>${technicalHtml(id)}</section>
    <section><h2>${t('report.manual')}</h2><ul class="list">${t('report.manualList').split('|').map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>
`;
  const tech = () => bindOpened($('#tech'), id, c.label, () => { $('#tech').innerHTML = `<h2>${t('tech.title')}</h2>${technicalHtml(id)}`; tech(); });
  tech();
  $('#rNext').onclick = () => ctx.hooks.start();
  $('#rCopy').onclick = async () => {
    const text = reportText(c);
    if (!(await copyText(text, t('report.copied')))) downloadFile('controller-report.txt', text, 'text/plain');
  };
  $('#lbl').onchange = e => {
    c.label = e.target.value.trim() || c.label; save();
    const r = c.identity.mac && ctx.registry[c.identity.mac];
    if (r) { r.alias = c.label; saveRegistry(); saveSummary(summaryMarkdown()); }
  };
  if (ctx.demo) return $('#panel').focus({ preventScroll: true });
  $('#rDelete').onclick = () => remove({ date: c.date }, t('confirm.deleteTest', { date: fmtDate(c.date) }), t('act.delete'), showMine);
  $('#rResume')?.addEventListener('click', () => ctx.hooks.resume(c));
  $('#rCompare').onclick = showCompare;
  $('#panel').focus({ preventScroll: true });
}

export function showCompare() {
  const ORDER = { pass: 0, warn: 1, na: 2, fail: 3 };
  const done = ctx.session.filter(c => c.cls).sort((a, b) => ORDER[a.cls] - ORDER[b.cls]);
  ctx.hooks.view('compare');
  if (!done.length) { $('#panel').innerHTML = `<h2>${t('compare.title')}</h2><p>${t('compare.empty')}</p><div class="actions"><button class="btn primary" id="cNew">${t('act.start')}</button></div>`; $('#cNew').onclick = () => ctx.hooks.start(); return; }
  const keys = ['buttons', 'triggers', 'l_drift', 'r_drift', 'l_return', 'r_return', 'l_circ', 'r_circ', 'touchpad', 'gyro', 'rumble_l', 'rumble_r', 'lightbar', 'usb', 'bt', 'battery'];
  $('#panel').innerHTML = `<h2>${t('compare.title')}</h2><div class="scroll"><table class="tbl cmp">
    <tr><th></th>${done.map(c => `<th scope="col">${esc(c.label)}<button class="link noprint" data-del="${esc(c.date)}">${t('act.delete')}</button></th>`).join('')}</tr>
    <tr><th scope="row">${t('compare.state')}</th>${done.map(c => `<td>${badge(c.cls, t('verdict.' + c.cls))}</td>`).join('')}</tr>
    <tr><th scope="row">${t('field.model')}</th>${done.map(c => `<td>${esc(t(c.identity.modelKey || 'ds4.model.unknown'))} ${esc(boardText(c.identity))}</td>`).join('')}</tr>
    <tr><th scope="row">${t('report.evidence')}</th>${done.map(c => { const e = evidenceLevel(c); return `<td>${badge(e.cls, t('auth.' + e.lvl))}</td>`; }).join('')}</tr>
    ${keys.map(k => `<tr><th scope="row">${testName(k)}</th>${done.map(c => { const x = c.tests[k] || { status: 'na', value: '' }; return `<td class="num">${badge(x.status, '')} ${esc(txt(x.value))}</td>`; }).join('')}</tr>`).join('')}
  </table></div>
  <div class="actions noprint"><button class="btn primary" id="cNew">${t('act.testAnother')}</button><button class="btn" onclick="print()">${t('act.print')}</button></div>`;
  $('#cNew').onclick = () => ctx.hooks.start();
  bindDelete($('#panel'), showCompare);
}

// Registry entries from older versions stored a localized verdict and date; read both shapes.
const lastCls = e => e.last?.cls || e.last?.verdict?.cls || 'na';
const lastDate = e => { const d = e.last?.date; return d && !isNaN(Date.parse(d)) ? fmtDate(d) : d || '—'; };

const countText = n => n === 1 ? t('mine.test1') : n ? t('mine.tests', { n }) : t('mine.noTests');
const testRows = recs => [...recs].reverse().map(r => `<li><span>${badge(r.cls, t('verdict.' + r.cls))}</span><span class="num">${esc(fmtDate(r.date))}</span>
  <span class="row-actions"><button class="link" data-open="${esc(r.date)}">${t('act.open')}</button><button class="link" data-del="${esc(r.date)}">${t('act.delete')}</button></span></li>`).join('');

// Every saved controller with its tests: open one, delete one, or delete the controller.
export function showMine() {
  ctx.hooks.view('mine');
  const mine = Object.entries(ctx.registry).sort((a, b) => String(b[1].last?.date || '').localeCompare(String(a[1].last?.date || '')));
  const loose = history().filter(r => !r.mac || !ctx.registry[r.mac]);
  const any = mine.length || loose.length;
  $('#panel').innerHTML = `<h2>${t('mine.title')}</h2>
    ${any ? '' : `<p>${t('mine.empty')}</p><div class="actions"><button class="btn primary" id="mNew">${t('act.start')}</button></div>`}
    ${mine.map(([mac, e]) => {
      const recs = history().filter(r => r.mac === mac);
      return `<details class="pad"><summary><span class="pad-name">${esc(e.alias)}</span>${e.last ? badge(lastCls(e), t('verdict.' + lastCls(e))) : ''}
        <span class="small">${esc(e.modelKey ? t(e.modelKey) : e.model || t('common.na'))}${boardText({ mac, board: e.board }) ? ` · ${esc(boardText({ mac, board: e.board }))}` : ''} · …${esc(mac.slice(-5))} · ${esc(lastDate(e))} · ${countText(recs.length)}</span></summary>
        <ul class="tests">${testRows(recs)}</ul><div class="actions"><button class="btn" data-tech="${esc(mac)}">${t('tech.title')}</button><button class="btn danger" data-pad="${esc(mac)}">${t('mine.deletePad')}</button></div></details>`;
    }).join('')}
    ${loose.length ? `<details class="pad"><summary><span class="pad-name">${t('mine.unnamed')}</span><span class="small">${countText(loose.length)}</span></summary><p class="small">${t('mine.unnamedNote')}</p><ul class="tests">${testRows(loose)}</ul></details>` : ''}
    ${any ? `<div class="actions"><button class="btn" id="mExport">${t('act.exportSummary')}</button><button class="btn" id="mHistory">${t('act.exportHistory')}</button><button class="btn danger" id="mAll">${t('act.deleteAll')}</button></div>` : ''}
    <div class="actions"><label class="btn file">${t('act.restore')}<input type="file" id="mRestore" accept=".json,application/json"></label><button class="btn" id="mGuide">${t('open.guide')}</button></div>
    <p class="small">${t(ctx.storage === 'server' ? 'mine.storageServer' : 'mine.storageBrowser')}</p>`;
  $('#mNew')?.addEventListener('click', () => ctx.hooks.start());
  $('#mGuide').onclick = () => openGuide();
  $('#mRestore').onchange = async e => {
    const file = e.target.files[0], b = file && file.size < 20e6 && readBackup(await file.text());
    if (!b) return toast(t('err.restore'));
    const tests = await restore(b); saveSummary(summaryMarkdown()); showMine();
    toast(t('mine.restored', { pads: Object.keys(b.controllers).length, tests }), [], 'ok', 6000);
  };
  for (const b of $$('[data-tech]', $('#panel'))) b.onclick = () => {
    const mac = b.dataset.tech, e = ctx.registry[mac], again = () => { showMine(); const x = $$('[data-tech]').find(y => y.dataset.tech === mac)?.closest('details'); if (x) x.open = true; };
    showTechnical(e.alias, e.id || { mac, modelKey: e.modelKey, fw: e.fw }, [], again);
  };
  $('#mExport')?.addEventListener('click', exportSummary);
  $('#mHistory')?.addEventListener('click', () => downloadFile('controller-history.json', JSON.stringify({ controllers: ctx.registry, history: history() }, null, 2), 'application/json'));
  $('#mAll')?.addEventListener('click', () => remove({ all: true }, t('confirm.deleteAll'), t('act.deleteAll'), showMine));
  for (const b of $$('[data-pad]', $('#panel'))) b.onclick = () => remove({ mac: b.dataset.pad }, t('confirm.deletePad', { name: ctx.registry[b.dataset.pad].alias }), t('mine.deletePad'), showMine);
  for (const b of $$('[data-open]', $('#panel'))) b.onclick = () => {
    const r = history().find(x => x.date === b.dataset.open);
    showReport(ctx.session.find(c => c.date === r.date) || { ...structuredClone(r), raw: {} });
  };
  bindDelete($('#panel'), showMine);
}
async function remove(what, msg, label, then) {
  if (!(await sure(msg, label))) return;
  const open = $$('details[open] [data-pad]').map(b => b.dataset.pad);
  if (!(await forget(what))) return toast(t('err.delete'));
  saveSummary(summaryMarkdown());
  then();
  for (const mac of open) { const d = $$('[data-pad]').find(b => b.dataset.pad === mac)?.closest('details'); if (d) d.open = true; }
}
const bindDelete = (root, then) => { for (const b of $$('[data-del]', root)) b.onclick = () => remove({ date: b.dataset.del }, t('confirm.deleteTest', { date: fmtDate(b.dataset.del) }), t('act.delete'), then); };

// One report as plain text that reads well pasted anywhere. The MAC stays out: it identifies the controller.
export function reportText(c) {
  const v = verdict(c), ev = evidenceLevel(c), id = c.identity;
  const untested = TESTS.filter(([k]) => (c.tests[k]?.status || 'na') === 'na').map(([k]) => testName(k));
  const line = ([k]) => { const x = c.tests[k]; return x && x.status !== 'na' && `- ${testName(k)}: ${[t('st.' + x.status), txt(x.value), ['warn', 'fail'].includes(x.status) && `${txt(x.detail)} ${fixText(k)}`].filter(Boolean).join(' · ')}`; };
  return [`${c.label}: ${t('verdict.' + v.cls)}`, v.why, t('verdict.do.' + v.cls), '',
    [t(id.modelKey || 'ds4.model.unknown'), id.hw && `${t('field.hw')} ${id.hw}`, boardText(id), id.fw && `${t('field.fw')} ${id.fw}`, fmtDate(c.date)].filter(Boolean).join(' · '), '',
    t('report.components'), ...TESTS.map(line).filter(Boolean), untested.length ? `- ${t('st.na')}: ${untested.join(', ')}` : null, '',
    `${t('report.evidence')}: ${t('auth.' + ev.lvl)}`, ...Object.entries(c.evidence || {}).map(([k, e]) => `- ${t('ev.name.' + k)}: ${t('st.' + e.status)}`), t('report.evidenceNote').split('. ')[0] + '.', '',
    $('link[rel=canonical]')?.href].filter(x => x != null).join('\n') + '\n';
}

// Plain-text summary, easy to share or paste anywhere.
export function summaryMarkdown() {
  const rows = Object.entries(ctx.registry).filter(([, e]) => e.last);
  const lines = [`# ${t('md.title')}`, '', t('md.intro', { date: fmtDate(new Date().toISOString()) }), t('md.scales'),
    t('md.limits', { d: LIMITS.stickDrift.pass, dw: LIMITS.stickDrift.warn, n: LIMITS.stickNoise.pass, c: LIMITS.stickCirc.pass, r: LIMITS.stickRange.pass, ret: LIMITS.stickReturn.pass }), t('md.auth'), '',
    `| ${t('mine.name')} | ${t('compare.state')} | ${t('field.model')} | ${t('field.board')} | ${t('report.evidence')} | ${t('md.count')} | ${t('mine.date')} |`, '|---|---|---|---|---|---|---|',
    ...rows.map(([mac, e]) => `| ${e.alias} | ${t('verdict.' + lastCls(e))} | ${e.modelKey ? t(e.modelKey) : e.model || ''} | ${boardText({ mac, board: e.board })} | ${e.last.auth ? t('auth.' + e.last.auth) : e.last.authenticity || ''} | ${e.count} | ${lastDate(e)} |`)];
  const hist = history();
  for (const [mac, e] of rows) {
    const rec = [...hist].reverse().find(r => r.mac === mac);
    lines.push('', `## ${e.alias}: ${t('verdict.' + lastCls(e))}`, '', `- MAC: ${mac}`, `- ${t('field.model')}: ${e.modelKey ? t(e.modelKey) : ''} · ${t('field.board')}: ${boardText({ mac, board: e.board })} · ${t('field.fw')}: ${e.fw || ''}`);
    if (!rec?.tests) continue;
    lines.push('', `| ${t('md.test')} | ${t('md.measured')} | ${t('compare.state')} | ${t('md.detail')} |`, '|---|---|---|---|');
    for (const [k] of TESTS) { const x = rec.tests[k]; if (x) lines.push(`| ${testName(k)} | ${txt(x.value)} | ${t('st.' + x.status)} | ${txt(x.detail).replace(/\|/g, '/')} |`); }
  }
  if (!rows.length) lines.push('', t('md.empty'));
  return lines.join('\n') + '\n';
}
// Copies the summary to the clipboard; falls back to a download where clipboard access is blocked.
export async function exportSummary() {
  const md = summaryMarkdown();
  if (!(await copyText(md, t('act.copied')))) downloadFile('controller-summary.md', md, 'text/markdown');
}
