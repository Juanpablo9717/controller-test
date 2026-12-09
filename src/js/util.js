// Small shared helpers (no dependencies).
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const hex = (n, w = 2) => n.toString(16).toUpperCase().padStart(w, '0');
export const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
export const std = a => { const m = mean(a); return Math.sqrt(mean(a.map(v => (v - m) ** 2))); };
export const pp = a => a.length ? Math.max(...a) - Math.min(...a) : NaN;
export const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
export const gradeLow = (v, l) => v <= l.pass ? 'pass' : v <= l.warn ? 'warn' : 'fail';
export const gradeHigh = (v, l) => v >= l.pass ? 'pass' : v >= l.warn ? 'warn' : 'fail';
export const RANK = { unsupported: -1, na: 0, pass: 1, warn: 2, fail: 3 };
export const worst = (...s) => s.reduce((a, b) => RANK[b] > RANK[a] ? b : a, 'pass');
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
export const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export function downloadFile(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Coarse environment info, used for compatibility messages and anonymous stats.
export function environment() {
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod/i.test(ua) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));
  const os = /Windows/.test(ua) ? 'win' : /CrOS/.test(ua) ? 'cros' : /Android/.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) || (mobile && /Macintosh/.test(ua)) ? 'ios' : /Mac/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : 'other';
  const browser = /Edg\//.test(ua) ? 'edge' : /OPR\//.test(ua) ? 'opera' : /Firefox\//.test(ua) ? 'firefox' : /Chrome\//.test(ua) ? 'chrome' : /Safari\//.test(ua) ? 'safari' : 'other';
  return { os, browser, mobile, webhid: 'hid' in navigator, secure: window.isSecureContext };
}
