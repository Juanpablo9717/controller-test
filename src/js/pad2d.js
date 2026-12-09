// SVG line-art controller: fallback when WebGL is unavailable, on mobile, and for print.
// Same interface as pad3d (unused methods are no-ops).
const FACE = { triangle: 'M0,-7 L6,4 L-6,4 Z', circle: 'M-6,0 a6,6 0 1,0 12,0 a6,6 0 1,0 -12,0', cross: 'M-5,-5 L5,5 M5,-5 L-5,5', square: 'M-5,-5 h10 v10 h-10 Z' };

export const PAD_SVG = `<svg class="pad2d" viewBox="0 0 600 380" role="img" aria-label="Controller">
  <rect id="k-l2" class="k" x="110" y="6" width="80" height="22" rx="3"/><rect id="f-l2" class="fill" x="110" y="28" width="80" height="0"/>
  <rect id="k-r2" class="k" x="410" y="6" width="80" height="22" rx="3"/><rect id="f-r2" class="fill" x="410" y="28" width="80" height="0"/>
  <rect id="k-l1" class="k" x="110" y="34" width="80" height="16" rx="3"/><rect id="k-r1" class="k" x="410" y="34" width="80" height="16" rx="3"/>
  <path class="body" d="M150,58 Q300,40 450,58 Q520,68 545,140 L590,300 Q600,350 550,360 Q510,365 480,320 L430,252 Q300,236 170,252 L120,320 Q90,365 50,360 Q0,350 10,300 L55,140 Q80,68 150,58 Z"/>
  <rect id="lightbar" x="250" y="50" width="100" height="5" rx="2"/>
  <rect id="k-touchpad" class="k" x="225" y="62" width="150" height="92" rx="4"/><g id="touches"></g>
  <rect id="k-share" class="k" x="192" y="80" width="12" height="22" rx="3"/><rect id="k-options" class="k" x="396" y="80" width="12" height="22" rx="3"/>
  <rect id="k-up" class="k" x="118" y="110" width="24" height="28" rx="3"/><rect id="k-down" class="k" x="118" y="162" width="24" height="28" rx="3"/>
  <rect id="k-left" class="k" x="90" y="138" width="28" height="24" rx="3"/><rect id="k-right" class="k" x="142" y="138" width="28" height="24" rx="3"/>
  ${Object.entries({ triangle: [470, 118], circle: [502, 150], cross: [470, 182], square: [438, 150] }).map(([id, [x, y]]) =>
    `<g transform="translate(${x},${y})"><circle id="k-${id}" class="k" r="15"/><path class="glyph" d="${FACE[id]}"/></g>`).join('')}
  <circle id="k-l3" class="k" cx="220" cy="225" r="34"/><circle id="d-l" class="dot" cx="220" cy="225" r="10"/>
  <circle id="k-r3" class="k" cx="380" cy="225" r="34"/><circle id="d-r" class="dot" cx="380" cy="225" r="10"/>
  <circle id="k-ps" class="k" cx="300" cy="212" r="11"/>
</svg>`;

export function createPad2D(container) {
  container.innerHTML = PAD_SVG;
  const q = id => container.querySelector('#' + id);
  const noop = () => {};
  return {
    kind: '2d',
    setCamera: noop, setTurntable: noop, setImu: noop, recenter: noop, imu: noop, setShake: noop, setCallouts: noop, applyTheme: noop,
    update(s, led, done) {
      for (const el of container.querySelectorAll('.k')) {
        const id = el.id.slice(2);
        el.classList.toggle('on', !!s?.pressed?.has(id));
        el.classList.toggle('done', !!done?.has(id));
      }
      if (s) {
        for (const k of ['l2', 'r2']) { const h = s[k] / 255 * 22; q('f-' + k).setAttribute('height', h); q('f-' + k).setAttribute('y', 28 - h); }
        q('d-l').setAttribute('cx', 220 + (s.lx - 128) / 128 * 22); q('d-l').setAttribute('cy', 225 + (s.ly - 128) / 128 * 22);
        q('d-r').setAttribute('cx', 380 + (s.rx - 128) / 128 * 22); q('d-r').setAttribute('cy', 225 + (s.ry - 128) / 128 * 22);
        q('touches').innerHTML = (s.touches || []).map(p => `<circle class="touch" cx="${225 + p.x / 1920 * 150}" cy="${62 + p.y / 942 * 92}" r="6"/>`).join('');
      }
      q('lightbar').style.fill = led?.some(v => v) ? `rgb(${led.join(',')})` : '';
    },
    dispose() { container.innerHTML = ''; },
  };
}
