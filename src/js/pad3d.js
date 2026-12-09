// Procedural 3D DualShock 4 built from Three.js primitives (no model file), "service manual" render:
// matte matcap faces + screen-space inverted-hull ink outlines (constant pixel width at any DPR, no z-fighting).
// Renders on demand, pauses when hidden. Signature: live leader-line callouts.
import * as THREE from '../vendor/three.min.js';

const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Model is authored in millimetres (real DS4 ≈ 162 x 98 x 52), X right, Y toward the lightbar, Z out of the face.
const K = 3.7;                         // mm -> scene units (body ≈ 600 wide)
const FILL = 0.85;                     // fraction of the view width the controller spans at idle
const SPAN = 162 * K / FILL;
const top = x => -0.0006 * x * x;      // face is gently domed side to side
const BACK_SIDE = 1;                   // THREE.BackSide (not in the vendored bundle)

const CAMERAS = {
  idle: [0, -430, 560], top: [0, -90, 700], front: [0, 640, 150], rear: [60, 470, 520], three: [250, -420, 500],
};

function matcap(light, dark) {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = dark; g.fillRect(0, 0, 256, 256);
  const grd = g.createRadialGradient(100, 84, 0, 112, 104, 168);
  grd.addColorStop(0, light); grd.addColorStop(0.45, light); grd.addColorStop(1, dark);
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const rim = g.createRadialGradient(128, 128, 96, 128, 128, 128); // soft form-defining rim
  rim.addColorStop(0, 'rgba(0,0,0,0)'); rim.addColorStop(1, 'rgba(0,0,0,0.08)');
  g.fillStyle = rim; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Average normals of coincident vertices: smooth shading across seams + crack-free hull extrusion.
function smooth(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal, acc = new Map(), keys = [];
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 100)},${Math.round(p.getY(i) * 100)},${Math.round(p.getZ(i) * 100)}`;
    let a = acc.get(k); if (!a) acc.set(k, a = [0, 0, 0]);
    a[0] += n.getX(i); a[1] += n.getY(i); a[2] += n.getZ(i); keys.push(a);
  }
  keys.forEach((a, i) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; n.setXYZ(i, a[0] / l, a[1] / l, a[2] / l); });
  n.needsUpdate = true;
  return geo;
}

// Surface of revolution around +Y from a [radius, y] profile walked top -> bottom (an open cylinder, re-shaped).
function lathe(prof, segs = 48) {
  const n = prof.length - 1, g = new THREE.CylinderGeometry(1, 1, 1, segs, n, true), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [r, y] = prof[Math.round((0.5 - p.getY(i)) * n)];
    p.setXYZ(i, p.getX(i) * r, y, p.getZ(i) * r);
  }
  g.computeVertexNormals();
  return smooth(g);
}
const upright = prof => smooth(lathe(prof).rotateX(Math.PI / 2)); // lathe axis -> face normal (Z)
const arc = (r, y0, a0, a1, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const a = a0 + (a1 - a0) * i / steps; return [Math.abs(r * Math.sin(a)), y0 + r * Math.cos(a)];
});
function extrude(shape, depth, bevel, curveSegments = 24, bevelSegments = 3) {
  return smooth(new THREE.ExtrudeGeometry(shape, {
    depth, curveSegments, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments,
  }));
}
function roundRect(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function createPad3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('class', 'callouts'); overlay.setAttribute('aria-hidden', 'true');
  container.appendChild(overlay);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000);
  const model = new THREE.Group(); // gyro orientation + shake
  const pad = new THREE.Group();   // the controller itself
  pad.scale.setScalar(K);
  model.add(pad); scene.add(model);

  // Ink outline: back faces pushed out along the (smoothed) normal in screen space by a fixed number of CSS px,
  // nudged toward the camera so the line also shows where a part meets the shell.
  const view = { uRes: { value: [1, 1] }, uPr: { value: 1 } };
  function inkMat(px) {
    const m = new THREE.MeshBasicMaterial({ side: BACK_SIDE });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, view);
      sh.vertexShader = 'uniform vec2 uRes; uniform float uPr;\n' + sh.vertexShader.replace('#include <project_vertex>', `
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        vec2 dir = (projectionMatrix * vec4(normalize(normalMatrix * normal), 0.0)).xy * uRes;
        gl_Position.xy += normalize(dir + 1e-6) * (${px.toFixed(2)} * uPr * 2.0) / uRes * gl_Position.w;
        gl_Position.z -= 0.004 * gl_Position.w;`);
    };
    m.customProgramCacheKey = () => `ink${px}`;
    return m;
  }
  const mats = {
    body: new THREE.MeshMatcapMaterial(), well: new THREE.MeshMatcapMaterial({ color: 0xdedede }), part: new THREE.MeshMatcapMaterial(),
    detail: new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    inkBody: inkMat(1.6), ink: inkMat(1.1),
  };
  const parts = {};   // id -> { mesh, mat, state }

  function mesh(geo, mat, pos, parent = pad, ink = mats.ink) {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos); parent.add(m);
    if (ink) m.add(new THREE.Mesh(geo, ink)); // geometries are pre-smoothed, so the hull shares them
    return m;
  }
  function part(id, geo, pos, parent) {
    const mat = mats.part.clone(), m = mesh(geo, mat, pos, parent);
    parts[id] = { mesh: m, mat, state: 'idle' };
    return m;
  }
  function bar(parent, x1, y1, x2, y2, w, z) { // flat ink stroke lying on a surface
    const len = Math.hypot(x2 - x1, y2 - y1), m = new THREE.Mesh(new THREE.BoxGeometry(len + w, w, 0.15), mats.detail);
    m.position.set((x1 + x2) / 2, (y1 + y2) / 2, z); m.rotation.z = Math.atan2(y2 - y1, x2 - x1); parent.add(m);
  }

  // Shell: domed, heavily bevelled top-view outline...
  const outline = new THREE.Shape();
  outline.moveTo(-58, 29);
  outline.quadraticCurveTo(0, 33, 58, 29);
  outline.bezierCurveTo(74, 27, 81, 18, 81, 3);
  outline.bezierCurveTo(81, -10, 77, -22, 66, -30);
  outline.bezierCurveTo(56, -37, 44, -36, 36, -31);
  outline.bezierCurveTo(20, -36, -20, -36, -36, -31);
  outline.bezierCurveTo(-44, -36, -56, -37, -66, -30);
  outline.bezierCurveTo(-77, -22, -81, -10, -81, 3);
  outline.bezierCurveTo(-81, 18, -74, 27, -58, 29);
  const shellGeo = new THREE.ExtrudeGeometry(outline, {
    depth: 12, curveSegments: 64, bevelEnabled: true, bevelThickness: 8, bevelSize: 8, bevelOffset: -8, bevelSegments: 8,
  });
  { const p = shellGeo.attributes.position; // drop to z ∈ [-28, 0], then dome
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - 20 + top(p.getX(i))); }
  shellGeo.computeVertexNormals(); smooth(shellGeo);
  const body = mesh(shellGeo, mats.body, [0, 0, 0], pad, mats.inkBody);

  // ...plus tapered grips that drop down and back.
  const gripGeo = (() => {
    const R0 = 19, R1 = 13.5, L = 37, prof = arc(R0, 0, 0, Math.PI / 2, 10);
    for (let i = 1; i < 8; i++) { const t = i / 8, s = t * t * (3 - 2 * t); prof.push([R0 + (R1 - R0) * s, -L * t]); }
    return lathe(prof.concat(arc(R1, -L, Math.PI / 2, Math.PI, 10)), 56);
  })();
  for (const sx of [-1, 1]) {
    const base = new THREE.Vector3(60 * sx, -14, -21.5), tip = new THREE.Vector3(67 * sx, -54, -35);
    const g = mesh(gripGeo, mats.body, base.toArray(), pad, mats.inkBody);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), tip.sub(base).normalize());
    g.scale.set(0.92, 1, 1);
  }

  // Touchpad: slightly raised clickable panel, rounded corners.
  part('touchpad', extrude(roundRect(62, 28, 4), 1.2, 0.6, 12), [0, 15, top(0) - 0.4]);

  // D-pad: four separate arrow keys pointing at a common centre.
  const arm = new THREE.Shape();
  arm.moveTo(0, 2.6); arm.lineTo(4, 6.4); arm.lineTo(4, 12); arm.quadraticCurveTo(4, 13.6, 2.4, 13.6);
  arm.lineTo(-2.4, 13.6); arm.quadraticCurveTo(-4, 13.6, -4, 12); arm.lineTo(-4, 6.4); arm.lineTo(0, 2.6);
  const armGeo = extrude(arm, 1.6, 0.6, 8);
  for (const [id, a] of [['up', 0], ['left', 1], ['down', 2], ['right', 3]]) {
    part(id, armGeo, [-50, 4, top(50) - 0.6]).rotation.z = a * Math.PI / 2;
  }

  // Face buttons with their symbols.
  const btnGeo = upright([[0, 3.2], [3.6, 3.2], [4.4, 2.9], [4.8, 2.2], [4.8, -1], [0, -1]]);
  const SYM = {
    triangle: [[0, 2.3, 2, -1.15], [2, -1.15, -2, -1.15], [-2, -1.15, 0, 2.3]],
    square: [[-1.7, -1.7, 1.7, -1.7], [1.7, -1.7, 1.7, 1.7], [1.7, 1.7, -1.7, 1.7], [-1.7, 1.7, -1.7, -1.7]],
    cross: [[-1.8, -1.8, 1.8, 1.8], [-1.8, 1.8, 1.8, -1.8]],
  };
  for (const [id, dx, dy] of [['triangle', 0, 10.5], ['circle', 10.5, 0], ['cross', 0, -10.5], ['square', -10.5, 0]]) {
    const b = part(id, btnGeo, [50 + dx, 4 + dy, top(50 + dx)]);
    if (id === 'circle') {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.9, 0.2, 6, 40), mats.detail); ring.scale.z = 0.4; ring.position.z = 3.25; b.add(ring);
    } else for (const s of SYM[id]) bar(b, ...s, 0.4, 3.25);
  }

  // Share / Options: small tilted pills either side of the touchpad.
  const pillGeo = smooth(new THREE.CapsuleGeometry(1.6, 4.6, 8, 24).scale(1, 1, 0.75));
  part('share', pillGeo, [-37.5, 22, top(37.5) + 0.2]).rotation.z = -0.3;
  part('options', pillGeo, [37.5, 22, top(37.5) + 0.2]).rotation.z = 0.3;

  // Speaker grille + PS button between the sticks.
  for (let i = 0; i < 4; i++) bar(pad, -4, -5.6 - i * 1.5, 4, -5.6 - i * 1.5, 0.55, 0.12);
  part('ps', upright([[0, 1.5], [3.4, 1.5], [4.2, 1.1], [4.5, 0.2], [4.5, -1], [0, -1]]), [0, -19.5, 0]);

  // Sticks: recessed wells (floor + raised lip) and tilting concave caps.
  const wellGeo = upright([[0, 0.25], [9.2, 0.25], [9.8, 0.9], [10.8, 1.6], [11.8, 1.4], [12.5, 0.4], [12.7, -1.5], [0, -1.5]]);
  const capGeo = upright([[0, 7.5], [4, 7.9], [6.4, 8.6], [7.4, 8.5], [8, 7.6], [8.1, 5.4], [7.4, 4.4], [3.8, 3.8], [3.8, -3], [0, -3]]);
  const sticks = {};
  for (const [side, x] of [['l', -24], ['r', 24]]) {
    mesh(wellGeo, mats.well, [x, -17, top(x)]);
    const g = new THREE.Group(); g.position.set(x, -17, top(x)); pad.add(g);
    part(`${side}3`, capGeo, [0, 0, 0], g);
    sticks[side] = g;
  }

  // Shoulders: L1/R1 bumpers on the top-front edge, L2/R2 triggers hinged beneath them.
  const bumperGeo = smooth(new THREE.CapsuleGeometry(3.4, 16, 8, 24).rotateZ(Math.PI / 2).scale(1, 0.9, 1));
  part('l1', bumperGeo, [-51, 28.6, top(51) - 5.4]);
  part('r1', bumperGeo, [51, 28.6, top(51) - 5.4]);
  const trig = new THREE.Shape(); // side profile in (forward, up), hinge at origin
  trig.moveTo(-5, 1.5); trig.lineTo(5, 2.5);
  trig.bezierCurveTo(11, 2, 12.5, -9, 9, -17); trig.quadraticCurveTo(7.5, -20, 4.5, -19);
  trig.bezierCurveTo(4, -13, 1.5, -6, -5, -4.5); trig.lineTo(-5, 1.5);
  const trigGeo = new THREE.ExtrudeGeometry(trig, { depth: 19, curveSegments: 24, bevelEnabled: true, bevelThickness: 1.2, bevelSize: 1.2, bevelOffset: -1.2, bevelSegments: 3 });
  { const p = trigGeo.attributes.position; // (forward, up, width) -> (x, y, z); even permutation keeps winding
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getZ(i) - 9.5, p.getX(i), p.getY(i)); }
  trigGeo.computeVertexNormals(); smooth(trigGeo);
  const triggers = {};
  for (const [id, x] of [['l2', -51], ['r2', 51]]) {
    const hinge = new THREE.Group(); hinge.position.set(x, 27, top(x) - 13); pad.add(hinge);
    part(id, trigGeo, [0, 0, 0], hinge);
    triggers[id] = hinge;
  }

  // Lightbar: strip across the front face.
  const lightMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
  const lightbar = mesh(smooth(new THREE.CapsuleGeometry(1.5, 30, 6, 16).rotateZ(Math.PI / 2).scale(1, 0.8, 1)), lightMat, [0, 31.4, -11]);

  pad.position.set(0, 15 * K, 22 * K); // centre the bounding box (y ≈ -69..39, z ≈ -52..9 mm) on the origin

  // Callout anchors (world space)
  const at = (obj, x, y, z) => obj.localToWorld(new THREE.Vector3(x, y, z));
  const ANCHORS = {
    stickL: () => at(sticks.l, 0, 0, 8.6), stickR: () => at(sticks.r, 0, 0, 8.6),
    l2: () => at(triggers.l2, 0, 9, -10), r2: () => at(triggers.r2, 0, 9, -10),
    touchpad: () => at(parts.touchpad.mesh, 0, 0, 1.8), lightbar: () => at(lightbar, 0, 0, 0),
    body: () => at(body, 0, -28, top(0)),
  };

  let theme = '', partCap = null;
  function applyTheme() {
    const ink = css('--ink'), sheet = css('--sheet'), rule = css('--rule');
    const key = ink + sheet; if (key === theme) return; theme = key;
    mats.body.matcap?.dispose(); partCap?.dispose();
    mats.body.matcap = mats.well.matcap = matcap(sheet, rule); mats.body.needsUpdate = mats.well.needsUpdate = true;
    partCap = matcap(css('--raise'), rule);
    for (const p of Object.values(parts)) paint(p);
    for (const m of [mats.inkBody, mats.ink, mats.detail]) m.color.set(ink);
    dirty = true;
  }
  function paint(p) {
    const lit = p.state !== 'idle';
    // Lit parts drop the theme matcap for three's neutral built-in shading, so the colour reads in dark mode too.
    p.mat.color.set(p.state === 'on' ? css('--signal') : p.state === 'done' ? css('--pass') : '#ffffff');
    const cap = lit ? null : partCap;
    if (p.mat.matcap !== cap) { p.mat.matcap = cap; p.mat.needsUpdate = true; }
  }

  // Camera
  let camFrom = new THREE.Vector3(...CAMERAS.idle), camTo = camFrom.clone(), camT = 1, camStart = 0;
  const camPos = camFrom.clone();
  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1, pr = renderer.getPixelRatio();
    renderer.setSize(w, h, false);
    view.uRes.value = [w * pr, h * pr]; view.uPr.value = pr;
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const aspect = w / h;
    const halfW = aspect >= 1.2 ? SPAN / 2 : SPAN / 2 / Math.min(1, aspect / 1.2);
    camera.left = -halfW; camera.right = halfW; camera.top = halfW / aspect; camera.bottom = -halfW / aspect;
    camera.updateProjectionMatrix(); dirty = true;
  }
  new ResizeObserver(resize).observe(container);

  // State
  let dirty = true, visible = true, turntable = true, spin = 0, shake = 0, callouts = [], lastFrame = performance.now(), slowFrames = 0;
  const q = new THREE.Quaternion(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();
  let imuMode = false;

  document.addEventListener('visibilitychange', () => { visible = !document.hidden; });
  new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden; }).observe(container);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

  function project(v) {
    const p = v.clone().project(camera);
    return { x: (p.x + 1) / 2 * container.clientWidth, y: (1 - p.y) / 2 * container.clientHeight };
  }
  function drawCallouts() {
    const w = container.clientWidth;
    overlay.innerHTML = callouts.map((c, i) => {
      const a = project(ANCHORS[c.anchor]());
      const right = a.x > w / 2;
      const lx = right ? w - 8 : 8, ly = 28 + i * 34;
      const elbow = right ? lx - 120 : lx + 120;
      return `<polyline points="${a.x.toFixed(1)},${a.y.toFixed(1)} ${elbow},${ly} ${lx},${ly}" />
        <circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="3" />
        <text x="${lx}" y="${ly - 6}" text-anchor="${right ? 'end' : 'start'}">${c.text}</text>`;
    }).join('');
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) return;
    const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
    let animating = false;
    if (camT < 1) {
      camT = reduceMotion() ? 1 : Math.min(1, (now - camStart) / 600);
      const k = camT < 0.5 ? 4 * camT ** 3 : 1 - (-2 * camT + 2) ** 3 / 2;
      camPos.lerpVectors(camFrom, camTo, k); animating = true;
    }
    if (turntable && !reduceMotion() && !imuMode) { spin += dt * 0.14; animating = true; }
    if (imuMode) { tmpQ.identity(); q.slerp(tmpQ, 0.004); animating = true; } // slow return-to-level against gyro drift
    model.quaternion.copy(imuMode ? q : tmpQ.setFromEuler(tmpE.set(0, 0, Math.sin(spin) * 0.35)));
    if (shake > 0) { model.position.set((Math.random() - .5) * shake, (Math.random() - .5) * shake, 0); animating = true; }
    else model.position.set(0, 0, 0);
    if (!dirty && !animating && !callouts.length) return;
    camera.position.copy(camPos); camera.up.set(0, 0, 1); camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    if (callouts.length) drawCallouts(); else if (overlay.firstChild) overlay.innerHTML = '';
    dirty = false;
    // ponytail: crude perf guard; drop pixel ratio once if frames are slow
    slowFrames = dt > 0.022 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 60 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); resize(); slowFrames = 0; }
  }

  applyTheme(); resize(); requestAnimationFrame(frame);

  return {
    kind: '3d',
    setCamera(name) { camFrom = camPos.clone(); camTo = new THREE.Vector3(...(CAMERAS[name] || CAMERAS.idle)); camT = 0; camStart = performance.now(); },
    setTurntable(on) { turntable = on; if (!on) spin = 0; dirty = true; },
    setImu(on) { imuMode = on; q.identity(); dirty = true; },
    recenter() { q.identity(); dirty = true; },
    // Integrate gyro (deg/s, DS4 axes) into the model orientation.
    // ponytail: axis signs mapped from the DS4 frame (Y = out of the face); verify with real hardware.
    imu(gyro, dt) {
      if (!imuMode || !gyro) return;
      const r = Math.PI / 180 * dt;
      tmpE.set(gyro[0] * r, -gyro[2] * r, gyro[1] * r, 'XYZ');
      q.multiply(tmpQ.setFromEuler(tmpE)); dirty = true;
    },
    update(s, led, doneSet) {
      for (const [id, p] of Object.entries(parts)) {
        const btn = s && s.pressed?.has(id);
        const st = btn ? 'on' : doneSet?.has(id) ? 'done' : 'idle';
        if (st !== p.state) { p.state = st; paint(p); dirty = true; }
      }
      if (s) {
        sticks.l.rotation.set(-(s.ly - 128) / 128 * 0.42, (s.lx - 128) / 128 * 0.42, 0);
        sticks.r.rotation.set(-(s.ry - 128) / 128 * 0.42, (s.rx - 128) / 128 * 0.42, 0);
        triggers.l2.rotation.x = -s.l2 / 255 * 0.32; triggers.r2.rotation.x = -s.r2 / 255 * 0.32;
      }
      const col = led && led.some(v => v) ? new THREE.Color(`rgb(${led.join(',')})`) : new THREE.Color(css('--rule'));
      if (!lightMat.color.equals(col)) { lightMat.color.copy(col); dirty = true; }
      dirty = true;
    },
    setShake(v) { shake = reduceMotion() ? 0 : v; },
    setCallouts(list) { callouts = list; dirty = true; if (!list.length) overlay.innerHTML = ''; },
    applyTheme,
    dispose() { renderer.dispose(); container.innerHTML = ''; },
  };
}
