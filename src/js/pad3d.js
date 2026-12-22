// 3D DualShock 4 from a real model (src/models/ds4.glb: "Playstation 4 Controller" by LordFatherDan, CC BY 4.0),
// "service manual" render: matte matcap faces + screen-space inverted-hull ink outlines (constant pixel width at any DPR).
// The GLB is one mesh; at load it is split into connected components that are classified into buttons by position.
// Renders on demand, pauses when hidden. Signature: live leader-line callouts. Shows the 2D SVG until the model is in.
import * as THREE from '../vendor/three.min.js';
import { createPad2D } from './pad2d.js';

const css = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Scene: X right, Y toward the lightbar (away from the player), Z out of the face. The model is scaled to WIDTH units wide.
const WIDTH = 600;
const FILL = 0.85;                     // fraction of the view width the controller spans at idle
const SPAN = WIDTH / FILL;
const BACK_SIDE = 1, DOUBLE_SIDE = 2;  // THREE.BackSide / DoubleSide (not in the vendored bundle)
const TILT = 14.26 * Math.PI / 180;
const FILL_OFFSET = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }; // feature lines win the depth test
const MODEL_URL = new URL('../models/ds4.glb', import.meta.url);

// Camera positions (they look at the origin). Screen up is the lightbar side in every preset (see upOf), so L stays on the left and
// moving between them never flips; seen from the front edge (y > 0) the shoulders unfold above the face, as in a top-view drawing. Keep z > 0.
const CAMERAS = {
  idle: [0, -430, 560], top: [0, -1, 700], three: [250, -420, 500],
  buttons: [0, 350, 550], front: [0, 480, 430], rear: [120, 540, 340],
};
// +Y leaned to follow the camera around Z: same image as a fixed +Y for x = 0, and no roll for the off-axis presets.
const upOf = p => new THREE.Vector3(p.x, p.y, 0).multiplyScalar(p.y < 0 ? -1 : 1).normalize();

// Component bounding-box centres in model widths [x right, y toward the lightbar, z up], measured off ds4.glb after
// centring/levelling (R2 sits right under Triangle in top view, so z matters). Stick cap and shaft are separate components, both l3/r3.
// L1/L2 (and R1/R2) are one component in the file; splitShoulders() separates them first. Anything unmatched (the shell) is body.
const LAYOUT = [
  ['l3', -0.162, -0.011, 0.172], ['l3', -0.162, -0.01, 0.071], ['r3', 0.162, -0.011, 0.172], ['r3', 0.162, -0.01, 0.071],
  ['l1', -0.307, 0.261, 0.082], ['r1', 0.307, 0.261, 0.082], ['l2', -0.307, 0.261, -0.03], ['r2', 0.307, 0.261, -0.03], ['touchpad', 0, 0.19, 0.12], ['ps', 0, -0.012, 0.093],
  ['share', -0.208, 0.231, 0.133], ['options', 0.208, 0.231, 0.133],
  ['triangle', 0.317, 0.206, 0.141], ['cross', 0.317, 0.056, 0.141], ['square', 0.243, 0.131, 0.141], ['circle', 0.391, 0.131, 0.141],
  ['up', -0.317, 0.18, 0.129], ['down', -0.317, 0.082, 0.129], ['left', -0.366, 0.132, 0.129], ['right', -0.268, 0.132, 0.129],
];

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

// Load ds4.glb as one indexed geometry in scene space, centred, WIDTH wide. Textures are dropped (they are flat masks).
async function loadModel() {
  const gltf = await new THREE.GLTFLoader().loadAsync(MODEL_URL.href);
  gltf.scene.updateMatrixWorld(true);
  let src; gltf.scene.traverse(o => { if (o.isMesh && !src) src = o; });
  if (!src) throw new Error('ds4.glb: no mesh');
  for (const v of Object.values(src.material)) if (v?.isTexture) v.dispose();
  src.material.dispose();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', src.geometry.attributes.position.clone());
  geo.setAttribute('normal', src.geometry.attributes.normal.clone());
  geo.setIndex(src.geometry.index.clone());
  src.geometry.dispose();
  // glTF Y-up, front -Z -> scene Z-up, front +Y; plus TILT so the face is level (the export leans it ~14 deg toward the player)
  geo.applyMatrix4(src.matrixWorld).rotateX(Math.PI / 2 + TILT);
  const { min, max, center } = bounds(geo);
  const s = WIDTH / (max.x - min.x);
  geo.translate(-center.x, -center.y, -center.z).scale(s, s, s);
  return geo;
}

// Weld by position, union-find over triangles -> { weld, comps: [[triangle index...]...] } (largest first).
function components(geo) {
  const p = geo.attributes.position.array, idx = geo.index.array, n = p.length / 3;
  const weld = new Int32Array(n), keys = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(p[i * 3] * 50)},${Math.round(p[i * 3 + 1] * 50)},${Math.round(p[i * 3 + 2] * 50)}`;
    let w = keys.get(k); if (w === undefined) keys.set(k, w = keys.size); weld[i] = w;
  }
  const par = new Int32Array(keys.size).map((_, i) => i);
  const find = x => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
  for (let t = 0; t < idx.length; t += 3) {
    const a = find(weld[idx[t]]); par[find(weld[idx[t + 1]])] = a; par[find(weld[idx[t + 2]])] = a;
  }
  const groups = new Map();
  for (let t = 0; t < idx.length / 3; t++) {
    const r = find(weld[idx[t * 3]]); let g = groups.get(r); if (!g) groups.set(r, g = []); g.push(t);
  }
  const comps = [...groups.values()].sort((a, b) => b.length - a.length);
  // Mirrored copies in this model (d-pad, L2) are inside out: negative signed volume -> flip winding and normals.
  const nrm = geo.attributes.normal.array, flipped = new Set();
  for (const tris of comps) {
    let vol = 0;
    for (const t of tris) {
      const [a, b, c] = [idx[t * 3] * 3, idx[t * 3 + 1] * 3, idx[t * 3 + 2] * 3];
      vol += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
    }
    if (vol >= 0) continue;
    for (const t of tris) {
      [idx[t * 3 + 1], idx[t * 3 + 2]] = [idx[t * 3 + 2], idx[t * 3 + 1]];
      for (let k = 0; k < 3; k++) if (!flipped.has(idx[t * 3 + k])) { const v = idx[t * 3 + k]; flipped.add(v); for (let j = 0; j < 3; j++) nrm[v * 3 + j] *= -1; }
    }
  }
  return { weld, comps };
}

// Each shoulder is one closed solid holding both the bumper (L1/R1) and the trigger (L2/R2), with a modelled step between them.
// Cut it along that step (SEAM: height at |x| = 185, slope in |x|) into two closed solids a hair apart, so they classify, light and
// move separately. Triangles crossing the cut are clipped and each half is capped. Returns a new geometry.
const SEAM = { z: 23, slope: 0.079, gap: 0.8 };
const HINGE_Y = 180, PULL = 0.24; // trigger hinge (just in front of the shell wall, y ~178) and full travel, rad
const PRESSED = 0.7;             // least signal strength of a digitally pressed trigger
const seamZ = x => SEAM.z + SEAM.slope * (Math.abs(x) - 185);
function splitShoulders(geo, comps) {
  const src = geo.index.array, pos = [...geo.attributes.position.array], nrm = [...geo.attributes.normal.array], out = [];
  const vert = (p, n) => { pos.push(...p); nrm.push(...n); return pos.length / 3 - 1; };
  const at = (a, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
  for (const tris of comps) {
    const { min, max, center: c } = bounds(geo, tris);
    if (!(Math.abs(c.x) > 0.25 * WIDTH && c.y > 0.24 * WIDTH && max.z - min.z > 0.2 * WIDTH)) { // not a shoulder: copy
      for (const t of tris) out.push(src[t * 3], src[t * 3 + 1], src[t * 3 + 2]);
      continue;
    }
    for (const side of [1, -1]) { // 1: bumper, above the seam; -1: trigger, below
      const dist = i => side * (pos[i * 3 + 2] - seamZ(pos[i * 3])) - SEAM.gap;
      const cross = (a, b) => { // always from the same end, so both triangles on an edge get the identical point
        if ((pos[a * 3] - pos[b * 3] || pos[a * 3 + 1] - pos[b * 3 + 1] || pos[a * 3 + 2] - pos[b * 3 + 2]) > 0) [a, b] = [b, a];
        const k = dist(a) / (dist(a) - dist(b)), mix = arr => { const p = at(arr, a), q = at(arr, b); return p.map((v, i) => v + (q[i] - v) * k); };
        return vert(mix(pos), mix(nrm));
      };
      const rim = [];
      for (const t of tris) {
        const poly = []; let enter, leave;
        for (let k = 0; k < 3; k++) {
          const a = src[t * 3 + k], b = src[t * 3 + (k + 1) % 3], ia = dist(a) >= 0, ib = dist(b) >= 0;
          if (ia) poly.push(a);
          if (ia !== ib) { const v = cross(a, b); poly.push(v); if (ia) leave = v; else enter = v; }
        }
        for (let k = 2; k < poly.length; k++) out.push(poly[0], poly[k - 1], poly[k]);
        if (leave !== undefined) rim.push([leave, enter]);
      }
      // ponytail: fan cap from the centroid; fine for this near-rectangular section, a concave one would need ear clipping
      const mid = [0, 1, 2].map(i => rim.reduce((sum, [v]) => sum + pos[v * 3 + i], 0) / rim.length), n = [0, 0, -side];
      const hub = vert(mid, n);
      for (const [a, b] of rim) out.push(vert(at(pos, b), n), vert(at(pos, a), n), hub);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nrm), 3));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(out), 1));
  return g;
}

// Normals averaged over welded vertices: crack-free inverted-hull extrusion (shading keeps the model's own normals).
function hullNormals(geo, weld) {
  const n = geo.attributes.normal.array, acc = new Float32Array(weld.length * 3), out = new Float32Array(n.length);
  for (let i = 0; i < weld.length; i++) for (let k = 0; k < 3; k++) acc[weld[i] * 3 + k] += n[i * 3 + k];
  for (let i = 0; i < weld.length; i++) {
    const w = weld[i] * 3, l = Math.hypot(acc[w], acc[w + 1], acc[w + 2]) || 1;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = acc[w + k] / l;
  }
  return new THREE.BufferAttribute(out, 3);
}

// Sub-geometry over a triangle list, sharing the vertex buffers.
function subset(base, tris, attrs) {
  const src = base.index.array, idx = new Uint32Array(tris.length * 3);
  tris.forEach((t, i) => { idx[i * 3] = src[t * 3]; idx[i * 3 + 1] = src[t * 3 + 1]; idx[i * 3 + 2] = src[t * 3 + 2]; });
  const g = new THREE.BufferGeometry();
  for (const [k, v] of Object.entries(attrs)) g.setAttribute(k, v);
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

// Axis-aligned bounds of a triangle list (all triangles if omitted).
function bounds(geo, tris) {
  const p = geo.attributes.position, idx = geo.index.array, v = new THREE.Vector3();
  const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const each = t => { for (let k = 0; k < 3; k++) { v.fromBufferAttribute(p, idx[t * 3 + k]); min.min(v); max.max(v); } };
  if (tris) tris.forEach(each); else for (let t = 0; t < idx.length / 3; t++) each(t);
  return { min, max, center: min.clone().add(max).multiplyScalar(0.5) };
}

export function webglAvailable() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function createPad3D(container) {
  let flat = null; // 2D pad, only if WebGL or the model fails
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  overlay.setAttribute('class', 'callouts'); overlay.setAttribute('aria-hidden', 'true');

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 2000);
  const model = new THREE.Group(); // gyro orientation + shake
  scene.add(model);

  // Ink outline: back faces pushed out along the (welded) normal in screen space by a fixed number of CSS px,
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
        gl_Position.z -= 0.001 * gl_Position.w;`);
    };
    m.customProgramCacheKey = () => `ink${px}`;
    return m;
  }
  const mats = {
    body: new THREE.MeshMatcapMaterial(FILL_OFFSET), part: new THREE.MeshMatcapMaterial(FILL_OFFSET),
    inkBody: inkMat(1.6), ink: inkMat(1.1), line: new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 }),
  };
  const lightMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
  const parts = {};   // id -> { mat, state }
  const sticks = {}, triggers = {}, anchors = {}; // anchors: id -> [object, local point]
  let ready = false;

  function build(geo) {
    geo = splitShoulders(geo, components(geo).comps);
    const { weld, comps } = components(geo);
    const pos = geo.attributes.position, shade = { position: pos, normal: geo.attributes.normal }, hull = { position: pos, normal: hullNormals(geo, weld) };
    const byId = {}, body = [...comps[0]];
    for (const tris of comps.slice(1)) {
      const c = bounds(geo, tris).center.divideScalar(WIDTH);
      let best = null, bd = 0.03; // max distance, model widths
      for (const [id, x, y, z] of LAYOUT) { const d = Math.hypot(c.x - x, c.y - y, c.z - z); if (d < bd) { bd = d; best = id; } }
      if (best) (byId[best] ??= []).push(tris); else body.push(...tris);
    }
    // Open components (the stick caps have no bottom) get no hull: its back faces would show through the hole as ink.
    const isOpen = tris => {
      const idx = geo.index.array, edges = new Map();
      for (const t of tris) for (let k = 0; k < 3; k++) {
        const a = weld[idx[t * 3 + k]], b = weld[idx[t * 3 + (k + 1) % 3]], key = a < b ? a * 1e6 + b : b * 1e6 + a;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
      for (const n of edges.values()) if (n !== 2) return true;
      return false;
    };
    const add = (tris, mat, ink, parent = model, offset, crease = 40) => {
      const open = isOpen(tris), m = new THREE.Mesh(subset(geo, tris, shade), mat);
      if (open) mat.side = DOUBLE_SIDE;
      // Feature lines (creases, part edges): the service-manual detail the hull alone can't draw inside the silhouette.
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, crease), mats.line);
      if (offset) { m.position.copy(offset); e.position.copy(offset); }
      parent.add(m, e);
      if (open) return;
      const h = new THREE.Mesh(subset(geo, tris, hull), ink);
      if (offset) h.position.copy(offset);
      parent.add(h);
    };
    add(body, mats.body, mats.inkBody);
    for (const [id, list] of Object.entries(byId)) {
      const mat = mats.part.clone(), all = list.flat(), b = bounds(geo, all);
      parts[id] = { mat, state: 'idle' };
      let parent = model, fixed = null;
      if (id === 'l3' || id === 'r3') { // the cap swings about the centre of its well; the well stays put
        fixed = list.reduce((x, y) => (y.length > x.length ? y : x));
        parent = new THREE.Group(); parent.position.copy(bounds(geo, fixed).center);
        sticks[id[0]] = parent; anchors[id] = [parent, new THREE.Vector3(0, 0, b.max.z - parent.position.z)];
      } else if (id === 'l2' || id === 'r2') { // hinge just behind the seam, so the pull opens no gap under the bumper
        parent = new THREE.Group(); parent.position.set(b.center.x, HINGE_Y, seamZ(b.center.x));
        triggers[id] = parent; anchors[id] = [parent, new THREE.Vector3(0, b.max.y - HINGE_Y, b.center.z - parent.position.z)];
      } else if (id === 'l1' || id === 'r1') anchors[id] = [model, new THREE.Vector3(b.center.x, b.max.y, b.center.z)];
      else anchors[id] = [model, new THREE.Vector3(b.center.x, b.center.y, b.max.z)];
      if (parent !== model) model.add(parent);
      for (const tris of list) {
        if (tris === fixed) add(tris, mats.body, mats.ink); // the well around the stick: shell-coloured, never lit
        else add(tris, mat, mats.ink, parent, parent === model ? undefined : parent.position.clone().negate(), /^[lr][12]$/.test(id) ? 60 : 40);
      }
    }
    // ponytail: the lightbar is fused into the shell in this model, so it is an overlay strip under the touchpad's front edge.
    const tp = byId.touchpad ? bounds(geo, byId.touchpad.flat()) : bounds(geo, body);
    const lightbar = new THREE.Mesh(new THREE.CapsuleGeometry(0.007 * WIDTH, 0.6 * (tp.max.x - tp.min.x), 4, 12).rotateZ(Math.PI / 2).scale(1, 0.5, 1), lightMat);
    lightbar.position.set(0, tp.max.y, tp.min.z - 0.012 * WIDTH); model.add(lightbar);
    anchors.lightbar = [model, lightbar.position.clone()];
    anchors.body = [model, new THREE.Vector3(-0.36 * WIDTH, -0.2 * WIDTH, 0)];
  }

  // Callout anchors (world space); a part the model lacks falls back to the body point.
  const tmpV = new THREE.Vector3(), tmpC = new THREE.Color();
  const CALLOUT = { stickL: 'l3', stickR: 'r3', l1: 'l1', r1: 'r1', l2: 'l2', r2: 'r2', touchpad: 'touchpad', lightbar: 'lightbar', body: 'body' };
  const anchor = name => {
    if (camPos.y < 0) name = { l2: 'l1', r2: 'r1' }[name] || name; // from the player's side the trigger is behind the shoulder
    const [o, v] = anchors[CALLOUT[name]] || anchors.body;
    return o.localToWorld(tmpV.copy(v));
  };

  let theme = '', partCap = null;
  const litCap = matcap('#ffffff', '#b8b8b8'); // neutral, so a lit part reads the same in both themes
  function applyTheme() {
    const ink = css('--ink'), sheet = css('--sheet'), rule = css('--rule');
    const key = ink + sheet; if (key === theme) return; theme = key;
    mats.body.matcap?.dispose(); partCap?.dispose();
    mats.body.matcap = matcap(sheet, rule); mats.body.needsUpdate = true;
    partCap = matcap(css('--raise'), rule);
    for (const p of Object.values(parts)) paint(p);
    for (const m of [mats.inkBody, mats.ink, mats.line]) m.color.set(ink);
    dirty = true;
  }
  // pull (0..1, L2/R2 only) sets the strength of the signal colour; a digital press never drops under PRESSED.
  function paint(p) {
    const signal = p.state === 'on' || p.pull > 0.04; // a worn trigger resting at 1-10/255 must not hide its done state
    p.mat.color.set(signal ? css('--signal') : p.state === 'done' ? css('--pass') : '#ffffff');
    if (signal && p.pull !== undefined) { // mixed in sRGB: a linear mix of orange and white goes pink
      const k = Math.max(p.pull, p.state === 'on' ? PRESSED : 0);
      p.mat.color.convertLinearToSRGB().lerp(tmpC.set(css('--raise')).convertLinearToSRGB(), 1 - k).convertSRGBToLinear();
    }
    const cap = signal || p.state === 'done' ? litCap : partCap;
    if (p.mat.matcap !== cap) { p.mat.matcap = cap; p.mat.needsUpdate = true; }
  }

  // Camera
  let camFrom = new THREE.Vector3(...CAMERAS.idle), camTo = camFrom.clone(), camT = 1, camStart = 0;
  const camPos = camFrom.clone(), camUp = upOf(camFrom); let upFrom = camUp.clone(), upTo = camUp.clone();
  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1, pr = renderer.getPixelRatio();
    renderer.setSize(w, h, false);
    view.uRes.value = [w * pr, h * pr]; view.uPr.value = pr;
    overlay.setAttribute('viewBox', `0 0 ${w} ${h}`);
    aspect = w / h; fitFrom = fit(camFrom); fitTo = fit(camTo); frustum(fitTo); dirty = true;
  }
  // Fit the whole swing (turntable +-0.35 rad, plus headroom for gyro tilt) for a camera position, so nothing is clipped.
  let aspect = 1.4, fitFrom = null, fitTo = null, sample = null;
  const tmpCam = new THREE.OrthographicCamera(), fitV = new THREE.Vector3(), tmpR = new THREE.Quaternion();
  function fit(pos) {
    if (!sample) return SPAN / 2;
    tmpCam.position.copy(pos); tmpCam.up.copy(upOf(pos)); tmpCam.lookAt(0, 0, 0); tmpCam.updateMatrixWorld();
    let mx = 0, my = 0;
    for (let a = -0.45; a <= 0.451; a += 0.15) {
      tmpR.setFromEuler(tmpE.set(0, 0, a));
      for (let i = 0; i < sample.length; i += 3) {
        fitV.set(sample[i], sample[i + 1], sample[i + 2]).applyQuaternion(tmpR).applyMatrix4(tmpCam.matrixWorldInverse);
        mx = Math.max(mx, Math.abs(fitV.x)); my = Math.max(my, Math.abs(fitV.y));
      }
    }
    return Math.max(mx * 1.06, my * 1.1 * aspect, SPAN / 2); // never closer than the designed framing
  }
  function frustum(halfW) {
    camera.left = -halfW; camera.right = halfW; camera.top = halfW / aspect; camera.bottom = -halfW / aspect;
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container);

  // State
  let dirty = true, visible = true, turntable = true, spin = 0, shake = 0, callouts = [], lastFrame = performance.now(), slowFrames = 0;
  let last = null, raf = 0; // last update() args, replayed once the model is in
  const q = new THREE.Quaternion(), tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler();
  let imuMode = false;

  const onVis = () => { visible = !document.hidden; };
  document.addEventListener('visibilitychange', onVis);
  const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden; }); io.observe(container);
  const mq = matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', applyTheme);

  function project(v) {
    const p = v.clone().project(camera);
    return { x: (p.x + 1) / 2 * container.clientWidth, y: (1 - p.y) / 2 * container.clientHeight };
  }
  function drawCallouts() {
    const w = container.clientWidth, row = [0, 0]; // each side fills from the top
    overlay.innerHTML = callouts.map(c => {
      const a = project(anchor(c.anchor));
      const right = a.x > w / 2;
      const lx = right ? w - 8 : 8, ly = 28 + row[+right]++ * 34;
      const elbow = right ? lx - 120 : lx + 120;
      return `<polyline points="${a.x.toFixed(1)},${a.y.toFixed(1)} ${elbow},${ly} ${lx},${ly}" />
        <circle cx="${a.x.toFixed(1)}" cy="${a.y.toFixed(1)}" r="3" />
        <text x="${lx}" y="${ly - 6}" text-anchor="${right ? 'end' : 'start'}">${c.text}</text>`;
    }).join('');
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!visible || !ready) return;
    const dt = Math.min(0.05, (now - lastFrame) / 1000); lastFrame = now;
    let animating = false;
    if (camT < 1) {
      camT = reduceMotion() ? 1 : Math.min(1, (now - camStart) / 600);
      const k = camT < 0.5 ? 4 * camT ** 3 : 1 - (-2 * camT + 2) ** 3 / 2;
      camPos.lerpVectors(camFrom, camTo, k); camUp.lerpVectors(upFrom, upTo, k); frustum(fitFrom + (fitTo - fitFrom) * k); animating = true;
    }
    if (turntable && !reduceMotion() && !imuMode) { spin += dt * 0.14; animating = true; }
    if (imuMode) { tmpQ.identity(); q.slerp(tmpQ, 0.004); animating = true; } // slow return-to-level against gyro drift
    model.quaternion.copy(imuMode ? q : tmpQ.setFromEuler(tmpE.set(0, 0, Math.sin(spin) * 0.35)));
    if (shake > 0) { model.position.set((Math.random() - .5) * shake, (Math.random() - .5) * shake, 0); animating = true; }
    else model.position.set(0, 0, 0);
    if (!dirty && !animating && !callouts.length) return;
    camera.position.copy(camPos); camera.up.copy(camUp); camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    if (callouts.length) drawCallouts(); else if (overlay.firstChild) overlay.innerHTML = '';
    dirty = false;
    // ponytail: crude perf guard; drop pixel ratio once if frames are slow
    slowFrames = dt > 0.022 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 60 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); resize(); slowFrames = 0; }
  }

  function update(s, led, doneSet) {
    if (!ready) { last = [s, led, doneSet]; return flat?.update(s, led, doneSet); }
    for (const [id, p] of Object.entries(parts)) {
      const btn = s && s.pressed?.has(id);
      const st = btn ? 'on' : doneSet?.has(id) ? 'done' : 'idle';
      const pull = id in triggers ? (s?.[id] || 0) / 255 : undefined;
      if (st !== p.state || pull !== p.pull) { p.state = st; p.pull = pull; paint(p); }
    }
    if (s) {
      const tilt = v => ((v ?? 128) - 128) / 128 * 0.3; // ponytail: real DS4 throw is ~0.4 rad; more clips the well
      sticks.l?.rotation.set(tilt(s.ly), tilt(s.lx), 0); // stick up (y = 0) leans the cap toward the lightbar
      sticks.r?.rotation.set(tilt(s.ry), tilt(s.rx), 0);
      for (const id in triggers) triggers[id].rotation.x = -(s[id] || 0) / 255 * PULL;
    }
    const col = led && led.some(v => v) ? new THREE.Color(`rgb(${led.join(',')})`) : new THREE.Color(css('--rule'));
    if (!lightMat.color.equals(col)) lightMat.color.copy(col);
    dirty = true;
  }

  const api = {
    kind: '3d',
    setCamera(name) { camFrom = camPos.clone(); camTo = new THREE.Vector3(...(CAMERAS[name] || CAMERAS.idle)); upFrom = camUp.clone(); upTo = upOf(camTo); fitFrom = camera.right; fitTo = fit(camTo); camT = 0; camStart = performance.now(); },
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
    update,
    setShake(v) { shake = reduceMotion() ? 0 : v; },
    setCallouts(list) { callouts = list; dirty = true; if (!list.length) overlay.innerHTML = ''; flat?.setCallouts(list); },
    applyTheme,
    dispose() {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); mq.removeEventListener('change', applyTheme);
      document.removeEventListener('visibilitychange', onVis); renderer.dispose(); flat?.dispose(); container.innerHTML = '';
    },
  };

  // Async model: swap the 2D placeholder for the canvas when ready; on failure keep the 2D pad and become it.
  loadModel().then(geo => {
    build(geo);
    const pa = geo.attributes.position.array; sample = new Float32Array(Math.ceil(pa.length / 60) * 3);
    for (let i = 0, j = 0; i < pa.length; i += 60, j += 3) sample.set(pa.subarray(i, i + 3), j); // every 20th vertex
    container.append(renderer.domElement, overlay);
    container.dataset.ready = '1';
    ready = true; theme = ''; applyTheme(); resize();
    if (last) update(...last);
  }).catch(e => {
    console.warn('3D model unavailable, using 2D', e);
    cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); renderer.dispose();
    flat = createPad2D(container); if (last) flat.update(...last); flat.setCallouts(callouts || []);
    Object.assign(api, flat, { kind: '2d' }); container.dataset.kind = '2d';
  });

  applyTheme(); resize(); raf = requestAnimationFrame(frame);
  return api;
}
