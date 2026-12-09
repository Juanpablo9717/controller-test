// Procedural 3D DualShock 4 built from Three.js primitives (no model file), drawn as line art.
// Renders on demand, caps pixel ratio, pauses when hidden. Signature: live leader-line callouts.
import * as THREE from '../vendor/three.min.js';

const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = (x, y) => [x - 300, 200 - y]; // SVG design coords (600x380) -> model XY

const BODY = [['M', 150, 58], ['Q', 300, 40, 450, 58], ['Q', 520, 68, 545, 140], ['L', 590, 300], ['Q', 600, 350, 550, 360], ['Q', 510, 365, 480, 320], ['L', 430, 252],
  ['Q', 300, 236, 170, 252], ['L', 120, 320], ['Q', 90, 365, 50, 360], ['Q', 0, 350, 10, 300], ['L', 55, 140], ['Q', 80, 68, 150, 58]];
const DEPTH = 34;
const TOP = DEPTH + 4;

const CAMERAS = {
  idle: [0, -430, 560], top: [0, -120, 700], front: [0, -640, 170], rear: [0, 560, 420], three: [180, -420, 520],
};

function matcap(light, dark) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(48, 40, 6, 64, 64, 70);
  grd.addColorStop(0, light); grd.addColorStop(1, dark);
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function createPad3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: (window.devicePixelRatio || 1) < 2, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('class', 'callouts'); overlay.setAttribute('aria-hidden', 'true');
  container.appendChild(overlay);

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 3000);
  const model = new THREE.Group(); // gyro orientation + shake
  const pad = new THREE.Group();   // the controller itself
  model.add(pad); scene.add(model);

  // Theme-dependent materials
  // polygonOffset pushes faces back so the outline edges never z-fight with them.
  const OFF = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
  const mats = { body: new THREE.MeshMatcapMaterial(OFF), part: new THREE.MeshMatcapMaterial(OFF), edge: new THREE.LineBasicMaterial() };
  const parts = {};   // id -> { mesh, mat, edge }
  const edges = [];

  function addEdges(mesh, threshold = 28) {
    const l = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, threshold), mats.edge);
    mesh.add(l); edges.push(l); return l;
  }
  function part(id, geometry, [x, y], z, parent = pad) {
    const mat = mats.part.clone();
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh); addEdges(mesh);
    if (id) parts[id] = { mesh, mat, state: 'idle' };
    return mesh;
  }
  const cyl = (r, h) => new THREE.CylinderGeometry(r, r, h, 32).rotateX(Math.PI / 2);

  // Body
  const shape = new THREE.Shape();
  for (const [cmd, ...p] of BODY) {
    if (cmd === 'M') shape.moveTo(...S(p[0], p[1]));
    else if (cmd === 'L') shape.lineTo(...S(p[0], p[1]));
    else shape.quadraticCurveTo(...S(p[0], p[1]), ...S(p[2], p[3]));
  }
  const bodyGeo = new THREE.ExtrudeGeometry(shape, { depth: DEPTH, bevelEnabled: true, bevelThickness: 4, bevelSize: 4, bevelSegments: 3, curveSegments: 24 });
  const body = new THREE.Mesh(bodyGeo, mats.body);
  pad.add(body); addEdges(body, 30);

  // Parts (positions from the 2D design)
  part('touchpad', new THREE.BoxGeometry(150, 92, 4), S(300, 108), TOP);
  for (const [id, x, y, w, h] of [['up', 130, 124, 24, 28], ['down', 130, 176, 24, 28], ['left', 104, 150, 28, 24], ['right', 156, 150, 28, 24]]) part(id, new THREE.BoxGeometry(w, h, 6), S(x, y), TOP + 1);
  for (const [id, x, y] of [['triangle', 470, 118], ['circle', 502, 150], ['cross', 470, 182], ['square', 438, 150]]) part(id, cyl(14, 8), S(x, y), TOP + 2);
  part('share', new THREE.BoxGeometry(12, 22, 5), S(198, 91), TOP);
  part('options', new THREE.BoxGeometry(12, 22, 5), S(402, 91), TOP);
  part('ps', cyl(11, 5), S(300, 212), TOP);
  const sticks = {};
  for (const [side, x] of [['l', 220], ['r', 380]]) {
    part(null, new THREE.TorusGeometry(31, 3, 8, 40), S(x, 225), TOP);
    const g = new THREE.Group(); g.position.set(...S(x, 225), TOP); pad.add(g);
    const stem = part(null, cyl(9, 22), [0, 0], 11, g);
    stem.material = mats.part;
    part(`${side}3`, cyl(24, 8), [0, 0], 24, g);
    sticks[side] = g;
  }
  part('l1', new THREE.BoxGeometry(80, 12, 14), S(150, 50), DEPTH * 0.7);
  part('r1', new THREE.BoxGeometry(80, 12, 14), S(450, 50), DEPTH * 0.7);
  const triggers = {};
  for (const [id, x] of [['l2', 150], ['r2', 450]]) {
    const hinge = new THREE.Group(); hinge.position.set(...S(x, 46), DEPTH * 0.35); pad.add(hinge);
    part(id, new THREE.BoxGeometry(70, 16, 12), [0, 6], -6, hinge);
    triggers[id] = hinge;
  }
  const lightMat = new THREE.MeshBasicMaterial({ color: 0x222222, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const lightbar = new THREE.Mesh(new THREE.BoxGeometry(110, 4, 8), lightMat);
  lightbar.position.set(...S(300, 52), DEPTH * 0.55); pad.add(lightbar); addEdges(lightbar);
  pad.position.set(0, 25, -DEPTH / 2);

  // Callout anchors (model space)
  const ANCHORS = {
    stickL: () => sticks.l.localToWorld(new THREE.Vector3(0, 0, 28)), stickR: () => sticks.r.localToWorld(new THREE.Vector3(0, 0, 28)),
    l2: () => triggers.l2.localToWorld(new THREE.Vector3(0, 6, -6)), r2: () => triggers.r2.localToWorld(new THREE.Vector3(0, 6, -6)),
    touchpad: () => parts.touchpad.mesh.localToWorld(new THREE.Vector3(0, 0, 3)), lightbar: () => lightbar.localToWorld(new THREE.Vector3()),
    body: () => body.localToWorld(new THREE.Vector3(0, -40, DEPTH)),
  };

  let theme = '';
  function applyTheme() {
    const ink = css('--ink'), sheet = css('--sheet'), rule = css('--rule');
    const key = ink + sheet; if (key === theme) return; theme = key;
    mats.body.matcap = matcap(sheet, rule); mats.body.needsUpdate = true;
    mats.part.matcap = matcap(css('--raise'), rule); mats.part.needsUpdate = true;
    for (const p of Object.values(parts)) { p.mat.matcap = mats.part.matcap; p.mat.needsUpdate = true; paint(p); }
    mats.edge.color.set(ink);
    dirty = true;
  }
  function paint(p) {
    p.mat.color.set(p.state === 'on' ? css('--signal') : p.state === 'done' ? css('--pass') : '#ffffff');
  }

  // Camera
  let camFrom = new THREE.Vector3(...CAMERAS.idle), camTo = camFrom.clone(), camT = 1, camStart = 0;
  const camPos = camFrom.clone();
  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const span = 760, aspect = w / h;
    const halfW = aspect >= 1.2 ? span / 2 : span / 2 / Math.min(1, aspect / 1.2);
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
