// Anonymous, aggregate-only usage counter (Cloudflare Worker + D1, see worker/).
// Off when: no endpoint configured, user opted out, Do Not Track / Global Privacy Control, or offline.
import { lsGet, lsSet } from './util.js';

const URL_ = document.documentElement.dataset.stats || '';
export const statsConfigured = () => !!URL_;
export const optedOut = () => lsGet('ct-nostats', false);
export const setOptOut = v => lsSet('ct-nostats', !!v);
const enabled = () => URL_ && !optedOut() && navigator.doNotTrack !== '1' && !navigator.globalPrivacyControl && navigator.onLine;

const send = (path, body = '') => { try { navigator.sendBeacon(URL_ + path, new Blob([body], { type: 'text/plain' })); } catch {} };

export function beaconVisit() {
  if (!enabled() || sessionStorage.getItem('ct-v')) return;
  sessionStorage.setItem('ct-v', '1');
  send('/v');
}
export function beaconTest(data) { if (enabled()) send('/t', JSON.stringify(data)); }

export async function fetchStats() {
  if (!URL_ || !navigator.onLine) return null;
  try { const r = await fetch(URL_ + '/stats'); return r.ok ? await r.json() : null; } catch { return null; }
}
