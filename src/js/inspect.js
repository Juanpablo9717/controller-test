// What was confirmed by opening a controller: a dated record per MAC, and the illustrated guide to get it.
// The record lives in the registry entry (`opened`), so it is kept, exported and deleted together with the controller.
import { $, $$, esc } from './util.js';
import { t, lang } from './i18n.js';
import { ctx, saveRegistry, sure, toast } from './core.js';
import { BODY } from './pad2d.js';

export const JDM = ['JDM-001', 'JDM-011', 'JDM-020', 'JDM-030', 'JDM-040', 'JDM-050', 'JDM-055'];
export const JDS = ['JDS-001', 'JDS-011', 'JDS-030', 'JDS-040', 'JDS-050', 'JDS-055'];
export const REPLACED = ['film', 'charge', 'battery', 'sticks', 'shell'];
export const FOUND = ['swollen', 'liquid', 'clips'];
const RIBBON = { l2: ['JDM-040'], r2: ['JDM-050', 'JDM-055'] }; // side of the ribbon socket on second-generation boards
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const day = d => { const x = new Date(`${d}T12:00`); return isNaN(x) ? '' : x.toLocaleDateString(lang, { dateStyle: 'long' }); };
const list = (keys, group) => keys.map(k => t(`open.${group}.${k}`)).join(', ');

// Boards the record allows: the code read, or the group the ribbon side points to. null if neither was noted.
export const confirmedBoards = o => (o?.jdm ? [o.jdm] : RIBBON[o?.ribbon] || null);
// The controller reports another hardware version than when it was opened: the record may describe a board that is gone.
export const outdated = (o, hw) => !!(o?.hw && hw && o.hw !== hw);
export const confirmedText = (o, hw) => { const b = outdated(o, hw) ? null : confirmedBoards(o); return b ? t('open.short', { board: b.join(' / ') }) : ''; };

// Keeps what the controller said about itself, so its details can be read later without plugging it in.
export function remember(id) {
  const e = id?.mac && !ctx.demo && ctx.registry[id.mac]; if (!e) return;
  const { featureIds, transport, ...keep } = id;
  e.id = keep; e.modelKey = id.modelKey; e.board = id.board || null; e.fw = id.fw || null;
}

export function openedHtml(id) {
  const o = ctx.registry[id.mac]?.opened, row = (k, v) => v ? `<dt>${esc(k)}</dt><dd>${v}</dd>` : '';
  const actions = `<div class="actions noprint">${id.mac && !ctx.demo ? `<button class="btn ${o ? '' : 'primary'}" data-act="record">${t(o ? 'open.edit' : 'open.record')}</button>` : ''}<button class="btn" data-act="guide">${t('open.guide')}</button></div>`;
  if (!o) return `<p>${t(ctx.demo ? 'open.demo' : id.mac ? 'open.none' : 'open.needsMac')}</p>${actions}`;
  const boards = confirmedBoards(o), est = ctx.device.boardEstimate(id), film = boards && ctx.device.filmFor(boards);
  const agrees = boards && est && est.sure !== 'low' ? t(boards.includes(est.board) ? 'open.agrees' : 'open.disagrees', { board: est.board }) : '';
  return `<p class="confirmed"><b>${t('open.on', { date: esc(day(o.date)) })}</b></p>
    ${outdated(o, id.hw) ? `<p class="alert">${t('open.changed', { old: esc(o.hw), now: esc(id.hw) })}</p>` : ''}
    ${o.found?.includes('swollen') ? `<p class="alert">${t('open.swollenWarn')}</p>` : ''}
    <dl class="kv">${row(t('open.jdm'), boards && `<b>${esc(boards.join(' / '))}</b><div class="small">${t(o.jdm ? 'open.byCode' : 'open.byRibbon')} ${agrees}</div>`)}
      ${row(t('open.jds'), o.jds && `<b>${esc(o.jds)}</b>`)}${row(t('tech.film'), film && `<b>${esc(film.join(' / '))}</b>`)}
      ${row(t('open.usb'), o.usb && t('open.usb.' + (o.usb === 'c' ? 'c' : 'micro')))}${row(t('open.battery'), esc(o.battery))}
      ${row(t('open.replaced'), esc(list(REPLACED.filter(k => o.replaced?.includes(k)), 'replaced')))}${row(t('open.found'), esc(list(FOUND.filter(k => o.found?.includes(k)), 'found')))}
      ${row(t('open.notes'), esc(o.notes))}</dl>${actions}`;
}
export function bindOpened(root, id, name, refresh) {
  $('[data-act=record]', root)?.addEventListener('click', () => openRecord(id, name, refresh));
  $('[data-act=guide]', root)?.addEventListener('click', () => openGuide(id, name, refresh));
}

function modal(cls, html) {
  const d = document.createElement('dialog');
  d.className = `sure ${cls}`; d.innerHTML = html;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.showModal(); d.scrollTop = 0;
  return d;
}

// ---- The form ----
export function openRecord(id, name, refresh) {
  const e = ctx.registry[id.mac], o = e?.opened || {};
  const options = (vals, cur) => `<option value="">${t('open.unchecked')}</option>${vals.map(([v, label]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`).join('')}`;
  const select = (key, vals) => `<label class="field">${t('open.' + key)}<select class="input" name="${key}">${options(vals, o[key])}</select></label>`;
  const checks = (group, keys) => `<fieldset><legend>${t('open.' + group)}</legend>${keys.map(k => `<label class="check"><input type="checkbox" name="${group}" value="${k}"${o[group]?.includes(k) ? ' checked' : ''}> ${t(`open.${group}.${k}`)}</label>`).join('')}</fieldset>`;
  const v2 = id.pid !== '05C4';
  const d = modal('wide', `<h2>${esc(name)} · ${t('open.title')}</h2>
    <form class="form">
      ${e ? '' : `<label class="field">${t('step.identity.aliasLabel')}<input class="input" name="alias" maxlength="40" value="${esc(name)}"></label>`}
      <label class="field">${t('open.date')}<input class="input" type="date" name="date" max="${today()}" value="${esc(o.date || today())}" required></label>
      ${v2 ? select('ribbon', [['l2', t('open.ribbon.l2')], ['r2', t('open.ribbon.r2')]]) : ''}
      ${select('jdm', JDM.map(x => [x, x]))}${select('jds', JDS.map(x => [x, x]))}
      ${select('usb', [['micro', t('open.usb.micro')], ['c', t('open.usb.c')]])}
      <label class="field">${t('open.battery')}<input class="input" name="battery" maxlength="60" placeholder="${esc(t('open.battery.ph'))}" value="${esc(o.battery || '')}"></label>
      ${checks('replaced', REPLACED)}${checks('found', FOUND)}
      <label class="field full">${t('open.notes')}<textarea class="input" name="notes" rows="3" maxlength="500">${esc(o.notes || '')}</textarea></label>
      <p class="alert full" hidden></p>
      <div class="actions full">${e?.opened ? `<button type="button" class="btn danger" data-act="del">${t('act.delete')}</button>` : ''}<button type="button" class="btn" data-act="no">${t('act.cancel')}</button><button class="btn primary">${t('open.save')}</button></div>
    </form>`);
  const form = $('form', d), warn = $('p.alert', d);
  $('[data-act=no]', d).onclick = () => d.close();
  $('[data-act=del]', d)?.addEventListener('click', async () => {
    if (!(await sure(t('open.confirmDelete'), t('act.delete')))) return;
    delete e.opened; await saveRegistry(); d.close(); refresh?.();
  });
  form.onsubmit = async ev => {
    ev.preventDefault();
    const f = new FormData(form), get = k => String(f.get(k) || '').trim();
    const rec = { date: get('date'), ribbon: get('ribbon'), jdm: get('jdm'), jds: get('jds'), usb: get('usb'), battery: get('battery'), notes: get('notes'), replaced: f.getAll('replaced'), found: f.getAll('found') };
    const { date, ...rest } = rec;
    // Second-generation boards only: the side of the ribbon and the code can't disagree.
    const clash = RIBBON[rec.ribbon] && ['JDM-040', 'JDM-050', 'JDM-055'].includes(rec.jdm) && !RIBBON[rec.ribbon].includes(rec.jdm);
    const problem = !Object.values(rest).some(v => v.length) ? 'open.empty' : clash ? 'open.clash' : '';
    warn.hidden = !problem; if (problem) { warn.textContent = t(problem); return warn.scrollIntoView({ block: 'center' }); }
    const entry = ctx.registry[id.mac] ||= { alias: get('alias') || name, firstSeen: new Date().toISOString(), count: 0 };
    entry.opened = { ...rec, hw: id.hw || '', saved: new Date().toISOString() };
    if (!entry.id || id.hw) remember(id);
    await saveRegistry();
    navigator.storage?.persist?.().catch(() => {}); // asks the browser not to clear it when space runs low
    d.close(); toast(t('open.saved'), [], 'ok', 3000); refresh?.();
  };
}

// ---- The guide. Drawings are our own, from the same outline as the 2D controller (mm, seen from behind: L2 is on the right). ----
const svg = (w, body, label) => `<svg class="guide-svg" viewBox="${w}" role="img" aria-label="${esc(label)}">${body}</svg>`;
const shell = `<path class="g-body" d="${BODY}"/>`;
const tag = (x, y, text, cls = '') => `<text class="g-t ${cls}" x="${x}" y="${y}">${esc(text)}</text>`;
const triggers = `${tag(-52, -5, 'R2')}${tag(52, -5, 'L2')}`;
const screw = (x, y, n) => `<g class="g-hot"><circle cx="${x}" cy="${y}" r="5"/><path d="M${x - 2.5} ${y}h5M${x} ${y - 2.5}v5"/></g>${tag(x + (x < 0 ? 10 : -10), y + 2, n)}`;
const drawings = {
  screws: () => svg('-88 -16 176 122', `${shell}${triggers}<rect class="g-line" x="-34" y="27" width="68" height="11" rx="1"/><circle class="g-line" cx="-42" cy="8" r="1"/>
    ${screw(-36, 6, 1)}${screw(36, 6, 2)}${screw(-68, 62, 3)}${screw(68, 62, 4)}`, t('guide.screws.t')),
  clips: () => svg('-88 -16 176 130', `${shell}${triggers}<rect class="g-line" x="-6" y="55" width="12" height="5" rx="1"/>
    ${[[-58, 3], [58, 3], [-14, 60], [14, 60]].map(([x, y]) => `<rect class="g-hotfill" x="${x - 4}" y="${y - 2.2}" width="8" height="4.4" rx="1"/>`).join('')}
    <path class="g-arrow" d="M-84 86 L-73 80M84 86 L73 80"/>${tag(-55, 109, t('guide.start'))}${tag(55, 109, t('guide.start'))}`, t('guide.clips.t')),
  ribbon: () => `<div class="guide-two">${[['l2', 1, '040'], ['r2', -1, '050 / 055']].map(([k, s, name]) => `<figure>${svg('-88 -30 176 136', `${shell}
    <path class="g-line" d="M-62 8H62V52H40L30 60H-30L-40 52H-62Z"/><rect class="g-batt" x="-30" y="12" width="60" height="38" rx="2"/>${tag(0, 34, t('guide.battery'), 'g-s')}
    <rect class="g-line" x="${s * -56 - 3}" y="26" width="6" height="9"/><path class="g-ribbon" d="M${s * 52} 30 L${s * 40} 4 L${s * 12} -26"/><rect class="g-hotfill" x="${s * 53 - 4}" y="26" width="8" height="8" rx="1"/>
    ${tag(-52, -5, 'R2', s < 0 ? 'g-b' : '')}${tag(52, -5, 'L2', s > 0 ? 'g-b' : '')}`, t('open.ribbon.' + k))}<figcaption><b>${name}</b><br>${t('open.ribbon.' + k)}</figcaption></figure>`).join('')}</div>`,
  codes: () => `<div class="guide-two"><figure>${svg('-72 -8 144 78', `<path class="g-line" d="M-62 0H-30L-24 6H24L30 0H58V14H64V46H30V58H-30V46H-64V14H-62Z"/>
    <path class="g-line" d="M-54 6H-26M-54 12H-26M-50 6v6M-45 6v6M-40 6v6M-35 6v6M-30 6v6"/><circle class="g-line" cx="-32" cy="34" r="13"/><circle class="g-line" cx="32" cy="34" r="13"/><rect class="g-line" x="-9" y="42" width="18" height="18" rx="1"/>
    <rect class="g-hot" x="42" y="13" width="21" height="8" rx="1"/>${tag(52.5, 19, '040', 'g-c')}<rect class="g-hot" x="-11" y="33" width="21" height="8" rx="1"/>${tag(-0.5, 39, '050', 'g-c')}<rect class="g-hot" x="-50" y="13" width="21" height="8" rx="1"/>${tag(-39.5, 19, '055', 'g-c')}`, t('open.jdm'))}<figcaption><b>JDM</b><br>${t('guide.codes.jdm')}</figcaption></figure>
    <figure>${svg('-36 -8 72 78', `<path class="g-line" d="M-20 4H20V24H10V64H-10V28L-20 22Z"/><rect class="g-batt" x="-9" y="-3" width="18" height="16" rx="2"/>${tag(0, 7, 'USB', 'g-s')}<circle class="g-line" cx="0" cy="24" r="3"/><circle class="g-line" cx="0" cy="38" r="3"/><rect class="g-hot" x="-8" y="50" width="16" height="8" rx="1"/>${tag(0, 56, 'JDS', 'g-c')}`, t('open.jds'))}<figcaption><b>JDS</b><br>${t('guide.codes.jds')}</figcaption></figure></div>`,
};

export function openGuide(id, name, refresh) {
  const v1 = id?.pid === '05C4', steps = ['prepare', 'screws', 'clips', 'lift', ...(v1 ? [] : ['ribbon']), 'codes', 'look', 'close'];
  const canSave = id?.mac && !ctx.demo;
  const d = modal('wide guide', `<h2>${t('guide.title')}</h2><p>${t('guide.intro')}</p>
    <ol class="guide-steps">${steps.map(s => `<li><h3>${t(`guide.${s}.t`)}</h3>${drawings[s]?.() || ''}<p>${t(`guide.${s}.p`)}</p></li>`).join('')}</ol>
    <p class="small">${t('guide.source')}</p>
    <div class="actions">${canSave ? `<button class="btn primary" data-act="record">${t('open.record')}</button>` : ''}<button class="btn" data-act="no">${t('act.dismiss')}</button></div>`);
  $('[data-act=no]', d).onclick = () => d.close();
  $('[data-act=record]', d)?.addEventListener('click', () => { d.close(); openRecord(id, name, refresh); });
}

// ---- Restoring a backup. The file may come from anywhere: only known fields with known values are kept. ----
const STATUS = ['pass', 'warn', 'fail', 'na'], EVIDENCE = ['ok', 'sus', 'bad', 'na'], MAC = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/;
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : ''), oneOf = (v, all, or = '') => (all.includes(v) ? v : or);
const isoDate = v => (typeof v === 'string' && !isNaN(Date.parse(v)) ? v.slice(0, 40) : ''), obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const keyed = v => (typeof v === 'string' ? str(v) : { k: /^[\w.-]+$/.test(v?.k) ? v.k : 'val.notTested', v: Object.fromEntries(Object.entries(obj(v?.v)).map(([k, x]) => [k, typeof x === 'number' ? x : str(x)])) });
const cleanId = id => Object.fromEntries(Object.entries(obj(id)).filter(([k, v]) => /^\w+$/.test(k) && typeof v === 'string' && !/[<>&"]/.test(v)).map(([k, v]) => [k, str(v)]));
const cleanOpened = o => ({ date: /^\d{4}-\d\d-\d\d$/.test(o.date) ? o.date : today(), saved: isoDate(o.saved), hw: cleanId({ hw: o.hw }).hw || '', ribbon: oneOf(o.ribbon, ['l2', 'r2']), jdm: oneOf(o.jdm, JDM), jds: oneOf(o.jds, JDS), usb: oneOf(o.usb, ['micro', 'c']),
  battery: str(o.battery, 60), notes: str(o.notes, 500), replaced: REPLACED.filter(k => o.replaced?.includes?.(k)), found: FOUND.filter(k => o.found?.includes?.(k)) });

// Returns { controllers, history } ready to merge, or null when it isn't one of our backups.
export function readBackup(text) {
  let b; try { b = JSON.parse(text); } catch { return null; }
  if (!b || typeof b.controllers !== 'object' || !Array.isArray(b.history)) return null;
  const controllers = {};
  for (const [mac, e] of Object.entries(obj(b.controllers))) {
    if (!MAC.test(mac) || !e || typeof e !== 'object') continue;
    const id = cleanId(e.id);
    controllers[mac] = { alias: str(e.alias, 40) || mac.slice(-5), firstSeen: isoDate(e.firstSeen), count: Math.max(0, Math.floor(Number(e.count) || 0)), modelKey: cleanId(e).modelKey || null, board: oneOf(e.board, JDM, null), fw: cleanId(e).fw || null,
      hist: (Array.isArray(e.hist) ? e.hist : []).filter(x => STATUS.includes(x)).slice(-12) };
    if (id.mac === mac) controllers[mac].id = id;
    if (isoDate(e.last?.date)) controllers[mac].last = { date: e.last.date, cls: oneOf(e.last.cls, STATUS, 'na'), auth: oneOf(e.last.auth, ['low', 'medium', 'high', 'unknown'], 'unknown') };
    if (e.opened && typeof e.opened === 'object') controllers[mac].opened = cleanOpened(e.opened);
  }
  const clean = (o, all) => Object.fromEntries(Object.entries(obj(o)).filter(([k, x]) => /^\w+$/.test(k) && x && typeof x === 'object').map(([k, x]) => [k, { ...(x.textKey ? { textKey: keyed({ k: x.textKey }).k, vars: keyed({ k: 'x', v: x.vars }).v } : { value: keyed(x.value ?? ''), detail: keyed(x.detail ?? '') }), status: oneOf(x.status, all, 'na') }]));
  const history = b.history.filter(r => r && isoDate(r.date)).map(r => ({ date: r.date, label: str(r.label, 40), mac: MAC.test(r.mac) ? r.mac : null, identity: cleanId(r.identity), cls: oneOf(r.cls, STATUS, 'na'), auth: oneOf(r.auth, ['low', 'medium', 'high', 'unknown'], 'unknown'), tests: clean(r.tests, STATUS), evidence: clean(r.evidence, EVIDENCE) }));
  return { controllers, history };
}
