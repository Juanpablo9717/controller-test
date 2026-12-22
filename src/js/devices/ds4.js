// Sony DualShock 4 (CUH-ZCT1 / CUH-ZCT2) device module.
// Protocol references: Linux drivers/hid/hid-playstation.c, dualshock-tools (MIT).
// Read-only: GET feature reports 0x02/0x05/0xA3/0x12/0x81/0x86, output reports 0x05 (USB) / 0x11 (BT).
import { hex, crc32, sleep } from '../util.js';
import { featureBody } from '../hid.js';

const VID = 0x054C;
const PID = { V1: 0x05C4, V2: 0x09CC, DONGLE: 0x0BA0 };
const V1_BOARDS = ['JDM-001', 'JDM-011', 'JDM-020', 'JDM-030'];

const hat = (s, dirs) => dirs.includes(s.hat);
export const BUTTONS = [
  ['cross', s => s.b4 & 0x20], ['circle', s => s.b4 & 0x40], ['square', s => s.b4 & 0x10], ['triangle', s => s.b4 & 0x80],
  ['l1', s => s.b5 & 0x01], ['r1', s => s.b5 & 0x02], ['l2', s => s.b5 & 0x04], ['r2', s => s.b5 & 0x08],
  ['share', s => s.b5 & 0x10], ['options', s => s.b5 & 0x20], ['l3', s => s.b5 & 0x40], ['r3', s => s.b5 & 0x80],
  ['ps', s => s.b6 & 0x01], ['touchpad', s => s.b6 & 0x02],
  ['up', s => hat(s, [7, 0, 1])], ['right', s => hat(s, [1, 2, 3])], ['down', s => hat(s, [3, 4, 5])], ['left', s => hat(s, [5, 6, 7])],
].map(([id, test]) => ({ id, labelKey: `ds4.btn.${id}`, test }));

// Main board (JDM) estimated from the high byte of the hardware minor version.
// Sources: dualshock-tools hwToBoardModel() and the values DS4Id users published. `sure`: how well they agree.
// `also`: other boards reported with the same version. Counterexamples: dualshock-tools issues #148, #164, #209.
const BOARDS = [
  [h => h === 0x31, 'JDM-001', 'high'],
  [h => h === 0x43, 'JDM-011', 'high'],
  [h => h === 0x54, 'JDM-030', 'high'],
  [h => h === 0x64, 'JDM-040', 'medium', ['JDM-055']],
  [h => h > 0x64 && h <= 0x74, 'JDM-040', 'low'],
  [h => (h > 0x80 && h < 0x84) || h === 0x93, 'JDM-020', 'low'], // DS4Id lists 8301 as a clone
  [h => h === 0xA4, 'JDM-050', 'medium'],
  [h => h === 0x90 || h === 0xA0, 'JDM-050', 'low'],
  [h => h === 0xB4, 'JDM-055', 'high'],
  [h => h === 0xB0, 'JDM-055', 'low'],
];
// Boards that take the same conductive film, according to parts sellers (no engineering source exists).
const FILMS = [['JDM-001', 'JDM-011', 'JDM-020'], ['JDM-030'], ['JDM-040'], ['JDM-050', 'JDM-055']];

const macAt = (b, o) => [5, 4, 3, 2, 1, 0].map(i => hex(b.getUint8(o + i))).join(':'); // stored last byte first

// Firmware minor versions seen on each second-generation board (high byte). No genuine mix of hardware and firmware
// families was found in public dumps, so a mix points to a copy or an altered controller.
const FW_BOARD = { 0x70: 'JDM-040', 0x90: 'JDM-050', 0xA0: 'JDM-055' };
const minorHigh = v => parseInt(String(v || '').split(':')[1], 16) >> 8;
// Bit 0 of the first octet marks a group address. No manufacturer assigns one to a device; several copies have it.
const macValid = mac => /[1-9A-F]/.test(mac || '') ? !(parseInt(mac.slice(0, 2), 16) & 1) : null; // all zeros: erased, says nothing

// id: { hw: "0100:B404", fw: "0001:A00A", mac } as read; fw and mac may be missing. Returns null when nothing is known, else
// { board, sure: 'cross'|'high'|'medium'|'low'|'conflict', also, film, fwBoard }.
// film is null when the candidates take different films or the estimate is weak: no part is suggested then.
function boardEstimate({ hw, fw, mac } = {}) {
  const hit = BOARDS.find(([test]) => test(minorHigh(hw))), fwBoard = FW_BOARD[minorHigh(fw)] || null, valid = macValid(mac);
  if (!hit) return hw && fwBoard ? { board: fwBoard, sure: 'low', also: [], film: null, fwBoard, fromFw: true } : null;
  let [, board, sure, also = []] = hit;
  const v2 = Object.values(FW_BOARD).includes(board);
  if (valid === false || (v2 && fwBoard && fwBoard !== board)) { sure = 'conflict'; also = []; }
  // Every reported exception to the table had an impossible address, so it no longer applies once all three agree.
  else if (v2 && sure !== 'low' && fwBoard === board && valid) { sure = 'cross'; also = []; }
  const film = FILMS.find(f => f.includes(board));
  return { board, sure, also, film: !['low', 'conflict'].includes(sure) && also.every(x => film.includes(x)) ? film : null, fwBoard };
}

function parseCommon(d, c, full, cal) {
  const b4 = d.getUint8(c + 4), b5 = d.getUint8(c + 5), b6 = d.getUint8(c + 6);
  const s = {
    lx: d.getUint8(c), ly: d.getUint8(c + 1), rx: d.getUint8(c + 2), ry: d.getUint8(c + 3),
    hat: b4 & 15, b4, b5, b6, counter: b6 >> 2, l2: d.getUint8(c + 7), r2: d.getUint8(c + 8), full,
  };
  if (full && d.byteLength >= c + 42) {
    s.deviceTime = d.getUint16(c + 9, true);
    s.gyroRaw = [d.getInt16(c + 12, true), d.getInt16(c + 14, true), d.getInt16(c + 16, true)];
    s.accelRaw = [d.getInt16(c + 18, true), d.getInt16(c + 20, true), d.getInt16(c + 22, true)];
    const st = d.getUint8(c + 29);
    s.batRaw = st & 15; s.cable = !!(st & 16);
    s.touches = [];
    for (const o of [c + 34, c + 38]) {
      const p0 = d.getUint8(o);
      if (!(p0 & 0x80)) s.touches.push({ id: p0 & 0x7F, x: d.getUint8(o + 1) | ((d.getUint8(o + 2) & 0x0F) << 8), y: (d.getUint8(o + 2) >> 4) | (d.getUint8(o + 3) << 4) });
    }
    // Without valid calibration fall back to typical scales (~16 LSB per deg/s, 8192 LSB per g).
    s.gyro = cal?.valid ? s.gyroRaw.map((v, i) => v * cal.gyro[i]) : s.gyroRaw.map(v => v / 16);
    s.accel = cal?.valid ? s.accelRaw.map((v, i) => (v - cal.accel[i][0]) * cal.accel[i][1]) : s.accelRaw.map(v => v / 8192);
    s.aMag = Math.hypot(...s.accel);
  }
  return s;
}

export default {
  id: 'ds4',
  nameKey: 'ds4.name',
  filters: Object.values(PID).map(productId => ({ vendorId: VID, productId })),
  buttons: BUTTONS,
  touchpad: { w: 1920, h: 942 },
  stickCenter: 128,
  boardEstimate,
  // The film group shared by every one of these boards, or null.
  filmFor(boards) { return FILMS.find(f => boards.every(b => f.includes(b))) || null; },

  modelKey(pid) { return pid === PID.V1 ? 'ds4.model.v1' : pid === PID.V2 ? 'ds4.model.v2' : pid === PID.DONGLE ? 'ds4.model.dongle' : 'ds4.model.unknown'; },
  statsModel(pid) { return pid === PID.V1 ? 'ds4v1' : pid === PID.V2 ? 'ds4v2' : 'other'; },

  // transport: 'usb' | 'dongle' | 'bt' | 'bt-basic'
  capabilities(transport) {
    const full = transport !== 'bt-basic';
    return new Set(['buttons', 'sticks', 'triggers', 'rumble', 'lightbar', ...(full ? ['touchpad', 'imu', 'battery'] : []), ...(transport === 'usb' ? ['identity-usb', 'charging'] : [])]);
  },

  // Returns { state, transport } or null for unknown reports.
  parse(e, cal, currentTransport) {
    const d = e.data;
    if (e.reportId === 0x11 && d.byteLength >= 44) return { state: parseCommon(d, 2, true, cal), transport: 'bt' };
    if (e.reportId === 0x01 && d.byteLength >= 63) return { state: parseCommon(d, 0, true, cal), transport: currentTransport === 'dongle' ? 'dongle' : 'usb' };
    if (e.reportId === 0x01 && d.byteLength >= 9) return { state: parseCommon(d, 0, false, cal), transport: 'bt-basic' };
    return null;
  },

  initialTransport(device) { return device.productId === PID.DONGLE ? 'dongle' : null; },

  // Bluetooth starts in a reduced report; reading the calibration report (or sending a 0x11 output) switches it.
  async enableFullBluetooth(hid, getTransport) {
    for (const id of [0x05, 0x02]) {
      if (getTransport() !== 'bt-basic') return;
      await hid.getFeature(id, 800); await sleep(300);
    }
    if (getTransport() === 'bt-basic') { await this.output(hid, 'bt', 0, 0, [0, 0, 32]).catch(() => {}); await sleep(500); }
  },

  async readCalibration(hid, transport) {
    const usbLayout = transport === 'usb' || transport === 'dongle';
    const id = usbLayout ? 0x02 : 0x05;
    const b = featureBody(await hid.getFeature(id), id, 34);
    if (!b) return null;
    const r = o => b.getInt16(o, true);
    const bias = [r(0), r(2), r(4)];
    const [pp, pm, yp, ym, rp, rm] = usbLayout ? [r(6), r(8), r(10), r(12), r(14), r(16)] : [r(6), r(12), r(8), r(14), r(10), r(16)];
    const speed2x = r(18) + r(20);
    const den = [Math.abs(pp - bias[0]) + Math.abs(pm - bias[0]), Math.abs(yp - bias[1]) + Math.abs(ym - bias[1]), Math.abs(rp - bias[2]) + Math.abs(rm - bias[2])];
    const acc = [[r(22), r(24)], [r(26), r(28)], [r(30), r(32)]];
    const valid = den.every(x => x > 0) && speed2x > 0 && acc.every(([p, m]) => p - m > 0);
    return { valid, gyro: den.map(x => x ? speed2x / x : 0), accel: acc.map(([p, m]) => [(p + m) / 2, 2 / (p - m || 1)]) };
  },

  // Identity fields + authenticity evidence. Evidence statuses: ok | sus | bad | na.
  // A read the descriptor doesn't declare, or a disconnect, is "na", never clone evidence.
  async identity(hid, device, transport, cal) {
    const f = { vid: hex(device.vendorId, 4), pid: hex(device.productId, 4), modelKey: this.modelKey(device.productId), product: device.productName, transport, featureIds: hid.featureIds().map(n => hex(n)).join(' ') };
    const ev = {};
    ev.cal = !cal ? { status: 'na', textKey: 'ev.cal.na' } : cal.valid ? { status: 'ok', textKey: 'ev.cal.ok' } : { status: 'bad', textKey: 'ev.cal.bad' };

    const a3res = await hid.getFeature(0xA3);
    const a3 = featureBody(a3res, 0xA3, 48);
    if (a3) {
      const dec = (o, n) => new TextDecoder().decode(new Uint8Array(a3.buffer, a3.byteOffset + o, n)).replace(/\0/g, '').trim();
      f.buildDate = dec(0, 15); f.buildTime = dec(15, 16);
      const hwMaj = a3.getUint16(0x20, true), hwMin = a3.getUint16(0x22, true);
      f.hw = `${hex(hwMaj, 4)}:${hex(hwMin, 4)}`;
      f.fw = `${hex(a3.getUint32(0x24, true), 4)}:${hex(a3.getUint16(0x28, true), 4)}`;
      f.series = hex(a3.getUint16(0x2A, true), 4);
      if (transport === 'usb') {
        const p12 = featureBody(await hid.getFeature(0x12), 0x12, 15);
        if (p12) {
          f.mac = macAt(p12, 0); f.hostMac = macAt(p12, 9);
        }
      }
      if (macValid(f.mac) !== null) ev.mac = macValid(f.mac) ? { status: 'ok', textKey: 'ev.mac.ok' } : { status: 'sus', textKey: 'ev.mac.sus' };
      const est = boardEstimate(f);
      f.board = est?.board || null;
      ev.fw = { status: 'ok', textKey: 'ev.fw.ok' };
      const dateOk = /^[A-Z][a-z]{2} +\d{1,2} +\d{4}$/.test(f.buildDate) && /^\d{2}:\d{2}:\d{2}$/.test(f.buildTime);
      ev.date = { status: dateOk ? 'ok' : 'sus', textKey: dateOk ? 'ev.date.ok' : 'ev.date.sus', vars: { date: `${f.buildDate} ${f.buildTime}` } };
      // A version that sources disagree on is neither proof nor suspicion.
      const how = !est ? 'sus' : est.sure === 'low' ? 'weak' : est.sure === 'conflict' && est.fwBoard && est.fwBoard !== est.board ? 'mixed' : 'ok';
      ev.board = { status: { sus: 'sus', weak: 'na', mixed: 'sus', ok: 'ok' }[how], textKey: 'ev.board.' + how, vars: { board: f.board || '', hw: f.hw, fw: f.fw } };
      if (est && !['low', 'conflict'].includes(est.sure) && device.productId !== PID.DONGLE) {
        const coherent = V1_BOARDS.includes(f.board) === (device.productId === PID.V1);
        ev.boardpid = { status: coherent ? 'ok' : 'sus', textKey: coherent ? 'ev.boardpid.ok' : 'ev.boardpid.sus', vars: { board: f.board, v: device.productId === PID.V1 ? 'V1' : 'V2' } };
      }
      if (!hid.timedOut) {
        const r81 = await hid.getFeature(0x81);
        ev.r81 = r81.data ? { status: 'ok', textKey: 'ev.r81.ok' } : r81.error === 'timeout' || r81.error === 'failed' ? { status: 'bad', textKey: 'ev.r81.bad' } : { status: 'na', textKey: 'ev.na' };
        // On a genuine unit 0x81 repeats the address in 0x12. Only one of each kind is documented, so a mismatch is a note, not suspicion.
        const own = featureBody(r81, 0x81, 6);
        if (own && f.mac) {
          const same = macAt(own, 0) === f.mac;
          ev.macs = { status: same ? 'ok' : 'na', textKey: same ? 'ev.macs.ok' : 'ev.macs.differ' };
        }
        const r86 = featureBody(await hid.getFeature(0x86), 0x86, 1);
        if (r86) f.pcba = [...new Uint8Array(r86.buffer, r86.byteOffset, r86.byteLength)].map(b => hex(b)).join('');
      }
    } else if (a3res.error === 'timeout' || a3res.error === 'failed' || (a3res.data && !a3)) {
      ev.fw = { status: 'bad', textKey: 'ev.fw.bad' };
      f.noteKey = 'ident.note.skipped';
    } else {
      ev.fw = { status: 'na', textKey: 'ev.na' };
    }
    const official = device.vendorId === VID && [PID.V1, PID.V2, PID.DONGLE].includes(device.productId);
    ev.vidpid = { status: official ? 'ok' : 'bad', textKey: 'ev.vidpid', vars: { id: `${f.vid}:${f.pid}` } };
    return { fields: f, evidence: ev };
  },

  async output(hid, transport, left, right, rgb) {
    if (transport === 'bt' || transport === 'bt-basic') {
      const d = new Uint8Array(77);
      d[0] = 0xC0; d[2] = 0x03; d[5] = right; d[6] = left; d.set(rgb, 7);
      new DataView(d.buffer).setUint32(73, crc32(new Uint8Array([0xA2, 0x11, ...d.slice(0, 73)])), true);
      await hid.send(0x11, d);
    } else {
      const d = new Uint8Array(31);
      d[0] = 0x03; d[3] = right; d[4] = left; d.set(rgb, 5);
      await hid.send(0x05, d);
    }
  },

  battery(s) {
    if (s?.batRaw == null) return null;
    const n = s.batRaw;
    if (s.cable) {
      if (n < 10) return { pct: n * 10 + 5, key: 'bat.charging' };
      if (n === 10) return { pct: 100, key: 'bat.charging' };
      if (n === 11) return { pct: 100, key: 'bat.full' };
      return { pct: null, key: n === 14 ? 'bat.range' : 'bat.error' };
    }
    return { pct: Math.min(n * 10 + 5, 100), key: 'bat.discharging' };
  },

  // Self-check, run once at startup (console.assert only).
  selfTest() {
    console.assert(crc32(new TextEncoder().encode('123456789')) === 0xCBF43926, 'crc32');
    const d = new DataView(new ArrayBuffer(63));
    d.setUint8(0, 0x80); d.setUint8(4, 0x24); d.setUint8(5, 0x41); d.setUint8(29, 0x1A); d.setUint8(34, 0x80); d.setUint8(38, 0x80);
    const { state: s } = this.parse({ reportId: 1, data: d }, null, null);
    const p = id => !!BUTTONS.find(b => b.id === id).test(s);
    console.assert(s.lx === 128 && p('cross') && p('down') && p('l1') && p('l3') && s.cable && s.batRaw === 10 && !s.touches.length, 'ds4.parse');
    const est = (m, fw, mac) => boardEstimate({ hw: `0100:${m}`, fw: fw && `0001:${fw}`, mac });
    const good = 'A0:5A:5F:3F:E3:14', copy = '41:42:D0:CA:F1:B5';
    console.assert(est('5400').board === 'JDM-030' && est('0100') === null && boardEstimate({}) === null, 'ds4.board');
    console.assert(est('6414').film === null && est('B404').film.length === 2 && est('8301').film === null, 'ds4.film');
    console.assert(est('641C', '7009', good).film?.[0] === 'JDM-040' && est('B40C', 'A00A', good).sure === 'cross', 'ds4.cross');
    console.assert(est('6414', '7007', copy).sure === 'conflict' && est('6414', 'A00A', good).film === null && est('FF08', 'A00A').fromFw, 'ds4.conflict');
  },
};
