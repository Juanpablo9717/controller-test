// SVG line-art DualShock 4 (top view, service-manual style): fallback when WebGL is unavailable, on mobile, and for print.
// Same interface as pad3d (unused methods are no-ops). Geometry is authored in mm (CUH-ZCT2, ~162 x 98 mm) and drawn at 1 mm = 3.6 units.
//
// Coordinate table (mm, origin = centre of the front edge, +x right, +y toward the player):
//   body          x ±81, y 0..98; grips y ~58..98 (ends centred ±62,90), concave crotch y 60.5 at centre
//   touchpad      x ±26, y 4..27 (52 x 23), V2 light strip along its top edge; lightbar y -1.6..-0.2, x ±25
//   share/options pills 3 x 7 at x ±31, y 6..13
//   d-pad / face  centres (∓52, 19); face buttons Ø9.6 on an 11 mm diamond; d-pad well Ø28
//   sticks        centres (±23, 50); well Ø25, cap Ø18 (concave dish Ø13), travel ±3.2
//   PS button     Ø9 at (0, 52); speaker grille 3 rows centred (0, 37)
//   L1/R1         x ±33..67, y -5.3..1; L2/R2 x ±37..63, y -10.5..-4 (peek out behind L1/R1)
const S = 3.6;
const FACE = {
  triangle: 'M0,-2.6 L2.4,1.6 L-2.4,1.6 Z',
  circle: 'M-2.5,0 a2.5,2.5 0 1,0 5,0 a2.5,2.5 0 1,0 -5,0',
  cross: 'M-2.1,-2.1 L2.1,2.1 M2.1,-2.1 L-2.1,2.1',
  square: 'M-2.1,-2.1 h4.2 v4.2 h-4.2 Z',
};
// Right half of the outline, front-centre clockwise to the crotch; mirrored for the left half.
const HALF = [
  [0, -0.5],
  [10, -0.6, 20, -0.4, 27, 0],
  [38, 0.5, 50, -0.2, 62, 1.2],
  [72, 2.2, 78.5, 8, 79.5, 20],
  [80.2, 30, 79.8, 40, 80.6, 52],
  [81.6, 68, 80.5, 84, 75, 93],
  [70, 100, 57, 100.5, 52.5, 94.5],
  [47.5, 88, 41, 78, 36.5, 70],
  [31, 62, 18, 60.5, 0, 60.5],
];
function outline() {
  const [p0, ...segs] = HALF;
  const ends = [p0, ...segs.map(s => s.slice(4))];
  let d = `M${p0}` + segs.map(s => `C${s}`).join('');
  for (let i = segs.length - 1; i >= 0; i--) { const s = segs[i], e = ends[i]; d += `C${-s[2]},${s[3]} ${-s[0]},${s[1]} ${-e[0]},${e[1]}`; }
  return d + 'Z';
}
export const BODY = outline();
const mir = (d, side) => side < 0 ? `<g transform="scale(-1 1)">${d}</g>` : d;
const L1 = 'M33,1 L33,-2.6 Q33,-5.3 36,-5.3 L64,-5.3 Q67,-5.3 67,-2.6 L67,1 Z';
const DKEY = 'M-3.5,-4.9 L0,-2 L3.5,-4.9 L3.5,-11.6 Q3.5,-13 2.1,-13 L-2.1,-13 Q-3.5,-13 -3.5,-11.6 Z';
const DIRS = { up: 0, right: 90, down: 180, left: 270 };
const FACEPOS = { triangle: [0, -11], circle: [11, 0], cross: [0, 11], square: [-11, 0] };
const grille = [-1.6, 0, 1.6].map((y, r) => [-4, -2.4, -0.8, 0.8, 2.4, 4].slice(r === 1 ? 0 : 1, r === 1 ? 6 : 5)
  .map(x => `<circle cx="${x}" cy="${37 + y}" r="0.45"/>`).join('')).join('');
const stick = (id, side) => `<g transform="translate(${side * 23} 50)">
    <circle class="well" r="12.5"/><path class="ln" d="M0,-12.5v1.6M0,12.5v-1.6M-12.5,0h1.6M12.5,0h-1.6"/>
    <g id="c-${side < 0 ? 'l' : 'r'}"><circle id="k-${id}" class="k" r="9"/><circle class="ln" r="6.5"/><path class="ln" d="M-4.2,3.4 A5.4,5.4 0 0,0 4.2,3.4"/></g>
  </g>`;

export const PAD_SVG = `<svg class="pad2d" viewBox="-310 -47 620 414" role="img" aria-label="DualShock 4">
<defs>
  <clipPath id="p2-clip"><path d="${BODY}"/></clipPath>
  <pattern id="p2-hatch" patternUnits="userSpaceOnUse" width="1.5" height="1.5" patternTransform="rotate(45)"><rect class="hbg" width="1.5" height="1.5"/><path class="hl" d="M0,0V1.5"/></pattern>
</defs>
<g id="p2-g" transform="scale(${S})">
  <path class="cl" d="M0,-12V102"/>
  ${[-1, 1].map(s => mir(`<rect id="k-${s < 0 ? 'l2' : 'r2'}" class="k" x="37" y="-10.5" width="26" height="6.5" rx="2.4"/><rect id="f-${s < 0 ? 'l2' : 'r2'}" class="fill" x="37.8" y="-5.3" width="24.4" height="0" rx="1"/><path id="k-${s < 0 ? 'l1' : 'r1'}" class="k" d="${L1}"/>`, s)).join('')}
  <rect class="lb" x="-25" y="-1.6" width="50" height="1.4" rx="0.7"/>
  <path class="body" d="${BODY}"/>
  <g clip-path="url(#p2-clip)"><path class="seam" d="${BODY}"/><path class="skirt" d="${BODY}"/></g>
  ${[-1, 1].map(s => mir('<path class="ln" d="M72,46 C76.5,62 76.5,79 70,90"/><path class="ln faint" d="M50,72 C56,77 60,84 59,93"/>', s)).join('')}
  <rect id="k-touchpad" class="k" x="-26" y="4" width="52" height="23" rx="3.5"/>
  <rect class="lb" x="-23" y="4.9" width="46" height="1.1" rx="0.55"/>
  <g id="touches"></g>
  <rect id="k-share" class="k" x="-32.5" y="6" width="3" height="7" rx="1.5"/><rect id="k-options" class="k" x="29.5" y="6" width="3" height="7" rx="1.5"/>
  <g class="grille">${grille}</g>
  <g transform="translate(-52 19)"><circle class="well" r="14"/>
    ${Object.entries(DIRS).map(([id, a]) => `<g transform="rotate(${a})"><path id="k-${id}" class="k" d="${DKEY}"/><path class="glyph" d="M0,-11 L1.3,-8.9 L-1.3,-8.9 Z"/></g>`).join('')}
  </g>
  <g transform="translate(52 19)">
    ${Object.entries(FACEPOS).map(([id, [x, y]]) => `<g transform="translate(${x} ${y})"><circle id="k-${id}" class="k" r="4.8"/><path class="glyph" d="${FACE[id]}"/></g>`).join('')}
  </g>
  ${stick('l3', -1)}${stick('r3', 1)}
  <circle id="k-ps" class="k" cx="0" cy="52" r="4.5"/>
</g>
</svg>`;

// Callout anchor points (mm).
const ANCHOR = { stickL: [-23, 50], stickR: [23, 50], l2: [-50, -8], r2: [50, -8], touchpad: [0, 15], lightbar: [0, -1], body: [-62, 82] };
const esc = v => String(v).replace(/[&<]/g, c => (c === '&' ? '&amp;' : '&lt;'));

export function createPad2D(container) {
  container.innerHTML = PAD_SVG;
  const q = id => container.querySelector('#' + id);
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('class', 'callouts c2d'); overlay.setAttribute('aria-hidden', 'true');
  container.appendChild(overlay);
  let callouts = [];
  function drawCallouts() {
    const m = q('p2-g')?.getScreenCTM(), r = container.getBoundingClientRect(), w = r.width;
    if (!m || !w) return;
    overlay.setAttribute('viewBox', `0 0 ${w} ${r.height}`);
    const rows = {}; // per side and edge: top rows for front features, bottom rows for sticks/grips
    overlay.innerHTML = callouts.map(c => {
      const [mx, my] = ANCHOR[c.anchor] || ANCHOR.body;
      const ax = m.a * mx + m.c * my + m.e - r.left, ay = m.b * mx + m.d * my + m.f - r.top;
      const right = mx >= 0, low = my > 40, key = (right ? 'r' : 'l') + (low ? 'b' : 't'), i = rows[key] = (rows[key] ?? -1) + 1;
      const lx = right ? w - 4 : 4, ly = low ? r.height - 24 - i * 32 : 22 + i * 32;
      const elbow = right ? Math.max(ax + 24, lx - 120) : Math.min(ax - 24, lx + 120);
      return `<polyline points="${ax.toFixed(1)},${ay.toFixed(1)} ${elbow.toFixed(1)},${ly} ${lx},${ly}"/>
        <circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="3"/>
        <text x="${lx}" y="${low ? ly + 17 : ly - 6}" text-anchor="${right ? 'end' : 'start'}">${esc(c.text)}</text>`;
    }).join('');
  }
  const ro = new ResizeObserver(drawCallouts); ro.observe(container);
  const noop = () => {};
  return {
    kind: '2d',
    setCamera: noop, setTurntable: noop, setImu: noop, recenter: noop, imu: noop, setShake: noop, applyTheme: noop,
    setCallouts(list) { callouts = list || []; drawCallouts(); },
    update(s, led, done) {
      for (const el of container.querySelectorAll('.k')) {
        const id = el.id.slice(2);
        el.classList.toggle('on', !!s?.pressed?.has(id));
        el.classList.toggle('done', !!done?.has(id));
      }
      if (s) {
        for (const k of ['l2', 'r2']) { const h = (s[k] || 0) / 255 * 5.2, f = q('f-' + k); f.setAttribute('height', h.toFixed(2)); f.setAttribute('y', (-5.3 - h).toFixed(2)); }
        const mv = v => ((v ?? 128) - 128) / 128 * 3.2;
        q('c-l').setAttribute('transform', `translate(${mv(s.lx).toFixed(2)} ${mv(s.ly).toFixed(2)})`);
        q('c-r').setAttribute('transform', `translate(${mv(s.rx).toFixed(2)} ${mv(s.ry).toFixed(2)})`);
        q('touches').innerHTML = (s.touches || []).map(p => `<circle class="touch" cx="${(-26 + p.x / 1920 * 52).toFixed(2)}" cy="${(4 + p.y / 942 * 23).toFixed(2)}" r="2.2"/>`).join('');
      }
      const fill = led?.some(v => v) ? `rgb(${led.join(',')})` : '';
      for (const el of container.querySelectorAll('.lb')) el.style.fill = fill;
    },
    dispose() { ro.disconnect(); container.innerHTML = ''; },
  };
}
