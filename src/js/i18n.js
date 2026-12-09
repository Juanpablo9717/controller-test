// Strings are embedded in each page at build time (<script id="i18n">), English merged in as fallback.
const dict = JSON.parse(document.getElementById('i18n')?.textContent || '{}');
export const lang = document.documentElement.lang || 'en';

export function t(key, vars = {}) {
  const s = dict[key];
  if (s == null) { console.warn('[i18n] missing', key); return key; }
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}
export const num = (n, digits = 0) => Number(n).toLocaleString(lang, { maximumFractionDigits: digits, minimumFractionDigits: digits });
export const fmtDate = iso => { try { return new Date(iso).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; } };
