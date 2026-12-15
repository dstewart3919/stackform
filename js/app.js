// Pixel Sculpt — UI, viewer, voxel editor, export.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { VIEWS, VIEW_SETS, SAMPLES, sampleViews, loadRaw, flipRaw, splitSheet, rawToCanvas, prepView, prepHeight, prepDepth } from './views.js';
import { photoLike, estimateDepth, setDepthStatus } from './depth.js';
import { buildVoxels, buildFromSlices, applyEdits, voxAt, voxOrigin, splitVox, meshVoxels, voxStats, buildInflate, buildSmooth, hasDepthViews, voxelDims } from './build.js';
import { writeOBJ, writeVOX } from './export.js';
import { makeZip } from './core/zip.js';
import { openPicker } from './library.js';
import { PixelView, PALETTES } from './pixel.js';
import { buildStage, stepFlights, disposeGroup } from './stage.js';

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
};

// ================= state =================
const DEFAULTS = {
  count: 1, mode: 'inflate', maskMode: 'alpha', keyTol: 0.2, size: 1,
  res: 0, depth: 4, vDepth: 1, vRound: 0, biasTop: 1, biasMid: 1, biasBot: 1, depthMode: 'flat', bias: 0.6, minDepth: 0.25, invert: false, anchor: 'centre', fusion: 1, aiDepth: true, aiCarve: 1,
  shape: 'inflate', inflate: 0.117, depthScale: 0.05, lumaWeight: 0.6, backRatio: 0.55, plate: 0.033, blur: 2, roundness: 1,
  smoothRes: 110, smooth: 3, crisp: true, maxTris: 40000, dropOutline: true, smoothColour: 'texture', repair: true, groundFit: true, morphFB: true, useSlices: true, ao: 1, profile: 'poisson', blackBottom: false, stageView: 'solid', flyIn: true, split: false, splitAt: 0.6, partYaw: 0, partSpin: false,
  pixelOn: false, pixel: 4, outline: 1, outlineColor: '#120d1f', toon: true, palette: '', steps: 0, dither: 0,
  sheetDirs: 8, sheetH: 64, sheetElev: 30,
};
const P = { ...DEFAULTS };
try { Object.assign(P, JSON.parse(localStorage.getItem('pixel-sculpt-p2') || '{}')); } catch { /* storage unavailable */ }
if (!['inflate', 'cutout', 'relief'].includes(P.shape)) P.shape = 'inflate';
const S = {
  raws: {},          // viewKey -> { raw, name, height?:raw }
  sample: 'Shield',
  baseVox: null, vox: null, edits: [], redo: [], mesh: null,
  tool: 'orbit', paint: 0xff5d73, wire: false, spin: false,
};
const saveP = () => { try { localStorage.setItem('pixel-sculpt-p2', JSON.stringify(P)); } catch { /* ignore */ } };
const keys = () => VIEW_SETS[P.count];
const modeOK = (m) => m === 'voxel' || (m === 'inflate' ? P.count <= 2 : P.count >= 3);
if (!modeOK(P.mode)) P.mode = 'voxel';

// ================= viewer =================
const stage = $('#stage'), canvas = $('#c');
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); }
catch { $('#stats').textContent = 'WebGL is not available in this browser, so the 3D preview cannot run.'; throw new Error('no webgl'); }
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x1b1530);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
const camera = new THREE.PerspectiveCamera(38, 1, 0.01, 200);
const controls = new OrbitControls(camera, canvas); controls.enableDamping = true;
const sun = new THREE.DirectionalLight(0xfff4ea, 1.25); sun.position.set(3, 6, 4); sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.01;
Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 });
scene.add(sun, new THREE.HemisphereLight(0xe6e0ff, 0x3a2f4a, 0.55));
const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.ShadowMaterial({ opacity: 0.35 }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(20, 40, 0x4a3f72, 0x2c2448); grid.position.y = 0.0005; scene.add(grid);
const root = new THREE.Group(); scene.add(root);
const cursor = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff5d73, wireframe: true, depthTest: false, transparent: true, opacity: 0.9 }));
cursor.visible = false; cursor.renderOrder = 10; scene.add(cursor);

// Render only when something changed (orbit, spin, rebuild, resize, settings): idle tabs cost nothing.
let dirty = true; const redraw = () => { dirty = true; };
controls.addEventListener('change', redraw);
function resize() { const r = stage.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix(); redraw(); }
new ResizeObserver(resize).observe(stage); resize();
const pv = new PixelView(renderer), modelSphere = new THREE.Sphere(new THREE.Vector3(), 1);
const pixelOpts = () => ({ pixel: P.pixel, outline: P.outline, outlineColor: P.outlineColor, toon: P.toon, palette: P.palette, steps: P.steps, dither: P.dither });
pv.set(pixelOpts());
// ---- stage views (Stackform): solid, horizontal stack, vertical stack, cubes; stacks can fly in ----
const stageGroup = new THREE.Group(); scene.add(stageGroup);
let flights = [], flightT0 = 0;
function refreshStage() {
  disposeGroup(stageGroup); flights = [];
  const kind = P.mode === 'voxel' && S.vox ? P.stageView : 'solid';
  root.visible = kind === 'solid';
  if (kind !== 'solid') {
    const st = buildStage(S.vox, kind, P.flyIn && !matchMedia('(prefers-reduced-motion: reduce)').matches, { blackBottom: P.blackBottom });
    stageGroup.add(st.group); flights = st.flights; flightT0 = performance.now();
  }
  renderStageChips(); redraw();
}
function renderStageChips() {
  const box = $('#stagechips'); if (!box) return;
  box.hidden = !(P.mode === 'voxel' && S.vox);
  box.replaceChildren(...[['solid', 'Solid'], ['h', 'Layers'], ['v', 'Slices'], ['cubes', 'Cubes']].map(([k, n]) =>
    el('button', { class: 'chip' + (P.stageView === k ? ' on' : ''), title: { solid: 'Merged mesh', h: 'Horizontal stack (sprite-stacking layers)', v: 'Vertical slices, front to back', cubes: 'Every voxel as its own cube' }[k], onclick: () => { P.stageView = k; saveP(); framedFor = ''; refreshStage(); frame(true); } }, n)),
    el('button', { class: 'chip' + (P.flyIn ? ' on' : ''), title: 'Layers fly in one by one', onclick: () => { P.flyIn = !P.flyIn; saveP(); refreshStage(); } }, 'Fly in'));
}
renderer.setAnimationLoop(() => {
  if (S.spin) { root.rotation.y += 0.008; dirty = true; }
  stageGroup.rotation.y = root.rotation.y; guide.rotation.y = root.rotation.y;
  if (topPivot) { if (P.partSpin) { topPivot.rotation.y += 0.35; dirty = true; } else if (topPivot.rotation.y !== P.partYaw * Math.PI / 180) { topPivot.rotation.y = P.partYaw * Math.PI / 180; dirty = true; } }
  if (flights.length && stepFlights(flights, (performance.now() - flightT0) / 1000)) dirty = true;
  if (controls.update()) dirty = true;
  if (!dirty) return; dirty = false;
  if (P.pixelOn && root.children.length) pv.render(scene, camera, modelSphere, [ground, grid, cursor, guide], '#3b3360'); // lighter stage so dark outlines read
  else renderer.render(scene, camera);
});

let framedFor = '';
function frame(force = false) {
  const box = new THREE.Box3().setFromObject(root.visible ? root : stageGroup); if (box.isEmpty()) return;
  if (!root.visible && flights.length) for (const f of flights) box.expandByPoint(f.to);
  const key = `${P.count}|${P.mode}|${P.stageView}`; if (!force && key === framedFor) return; framedFor = key;
  const c = box.getCenter(new THREE.Vector3()), r = box.getSize(new THREE.Vector3()).length() / 2;
  const d = r / Math.sin((camera.fov * Math.PI) / 360) * 1.05;
  controls.target.copy(c); camera.position.copy(c).add(new THREE.Vector3(0.75, 0.45, 1).normalize().multiplyScalar(d));
  camera.near = d / 100; camera.far = d * 20; camera.updateProjectionMatrix();
  sun.position.copy(c).add(new THREE.Vector3(r * 2, r * 4, r * 3)); sun.target.position.copy(c); sun.target.updateMatrixWorld();
  Object.assign(sun.shadow.camera, { left: -r * 2, right: r * 2, top: r * 2, bottom: -r * 2, near: 0.01, far: r * 12 }); sun.shadow.camera.updateProjectionMatrix();
}

function geometryOf(m) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
  if (m.color) g.setAttribute('color', new THREE.BufferAttribute(m.color, 3));
  if (m.uv) g.setAttribute('uv', new THREE.BufferAttribute(m.uv, 2));
  if (m.normal) g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
  g.setIndex(new THREE.BufferAttribute(m.index, 1));
  if (!m.normal) g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
function textureOf(m) {
  if (!m.texture) return null;
  if (!m.texCanvas) { const c = document.createElement('canvas'); c.width = m.texture.w; c.height = m.texture.h; c.getContext('2d').putImageData(new ImageData(m.texture.rgba, m.texture.w, m.texture.h), 0, 0); m.texCanvas = c; }
  const t = new THREE.CanvasTexture(m.texCanvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (m.nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestMipmapLinearFilter; }
  return t;
}
function materialOf(m, extra = {}) {
  const map = textureOf(m);
  return new THREE.MeshStandardMaterial({ vertexColors: !map, map, roughness: m.flat ? 0.85 : map ? 0.62 : 0.6, metalness: map ? 0.05 : 0, ...extra });
}
// Split models: the top part (turret, rotor) hangs from topPivot, placed on its pivot; its mesh is shifted back by
// the pivot, so the mesh's own space is still model space (picking and exports rely on that).
let topPivot = null;
const guide = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff7a59, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }));
guide.visible = false; guide.renderOrder = 2; scene.add(guide);
let guideT = 0;
function showGuide() {
  const v = S.vox; if (!v) return;
  const s = v.size, bd = v.baseDims || v.dims;
  guide.position.set(0, Math.round(P.splitAt * bd[1]) * s, 0); guide.scale.set(bd[0] * s * 1.25, 1, bd[2] * s * 1.25);
  guide.visible = true; redraw(); clearTimeout(guideT); guideT = setTimeout(() => { guide.visible = false; redraw(); }, 1400);
}
function meshObj(m, name) {
  const mesh = new THREE.Mesh(geometryOf(m), materialOf(m, { envMapIntensity: 0.5, flatShading: m.flat, wireframe: S.wire }));
  mesh.castShadow = mesh.receiveShadow = true; mesh.name = name; return mesh;
}
function show(m, top = null, pivot = null) {
  root.traverse((c) => { if (c.isMesh) { c.geometry.dispose(); c.material.map?.dispose(); c.material.dispose(); } });
  root.clear(); topPivot = null;
  const mesh = meshObj(m, 'model'); root.add(mesh); S.mesh = m; S.topMesh = top; S.pivot = pivot;
  const box = new THREE.Box3().setFromObject(mesh);
  if (top) {
    topPivot = new THREE.Group(); topPivot.name = 'top'; topPivot.position.fromArray(pivot); topPivot.rotation.y = P.partYaw * Math.PI / 180;
    const tm = meshObj(top, 'top-mesh'); tm.position.set(-pivot[0], -pivot[1], -pivot[2]); topPivot.add(tm); root.add(topPivot);
    // room for the top part at any angle: its reach around the pivot, on every side
    const g = tm.geometry; g.computeBoundingBox(); const tb = g.boundingBox; let r = 0;
    for (const x of [tb.min.x, tb.max.x]) for (const z of [tb.min.z, tb.max.z]) r = Math.max(r, Math.hypot(x - pivot[0], z - pivot[2]));
    box.union(new THREE.Box3(new THREE.Vector3(pivot[0] - r, tb.min.y, pivot[2] - r), new THREE.Vector3(pivot[0] + r, tb.max.y, pivot[2] + r)));
  }
  frame(); box.getBoundingSphere(modelSphere); redraw();
}

// ================= build =================
const prepCache = new Map();
function preparedViews() {
  const out = {};
  for (const k of keys()) {
    const e = S.raws[k]; if (!e) { out[k] = null; continue; }
    const up = P.mode === 'voxel' ? 0 : 160, ck = `${k}|${P.maskMode}|${P.keyTol}|${up}|${up && P.dropOutline}`;
    let v = prepCache.get(e); if (!v || v.ck !== ck) { v = { ck, view: prepView(e.raw, { ...P, dropOutline: up && P.dropOutline }, up) }; prepCache.set(e, v); }
    const view = v.view; if (!view) { out[k] = null; continue; }
    if (e.depth && v.depthOf !== e.depth) { v.depthOf = e.depth; v.depth = prepDepth(e.depth, view) || undefined; }
    out[k] = { ...view, height: e.height ? prepHeight(e.height, view) : undefined, depth: e.depth && P.aiDepth !== false ? v.depth : undefined, shapeOnly: !!e.shapeOnly };
  }
  return out;
}

// Hidden refinement: photo-like uploads get an estimated depth map (see depth.js); the model rebuilds when it lands.
setDepthStatus((msg) => { const e = $('#depthmsg'); if (e) { e.textContent = msg; e.hidden = !msg; } });
function wantDepth(e) {
  if (P.aiDepth === false || e.depth || e.depthAsked || !photoLike(e.raw)) return;
  e.depthAsked = true;
  estimateDepth(e.raw).then((d) => { if (d && Object.values(S.raws).includes(e)) { e.depth = d; renderPanel(); rebuild(0); } });
}

let timer = 0;
function rebuild(delay = 140) { clearTimeout(timer); timer = setTimeout(doBuild, delay); }

// Builds run in a module worker so orbiting and sliders stay smooth; if workers are unavailable they run here.
let worker = null, workerOK = true, jobId = 0, running = false, queued = null;
const waiting = new Map();
function getWorker() {
  if (!workerOK) return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (e) => { const w = waiting.get(e.data.id); if (w) { waiting.delete(e.data.id); e.data.error ? w.rej(new Error(e.data.error)) : w.res(e.data); } };
      worker.onerror = (e) => { e.preventDefault?.(); workerOK = false; worker = null; for (const [, w] of waiting) w.rej(Object.assign(new Error('worker'), { retry: true })); waiting.clear(); };
    } catch { workerOK = false; worker = null; }
  }
  return worker;
}
const buildHere = (job) => (job.mode === 'voxel' ? { vox: job.slices ? buildFromSlices(job.slices, job.P) : buildVoxels(job.views, job.P) } : { mesh: job.mode === 'inflate' ? buildInflate(job.views, job.P) : buildSmooth(job.views, job.P) });
function execute(job) {
  const w = getWorker();
  if (!w) return new Promise((res, rej) => setTimeout(() => { try { res(buildHere(job)); } catch (e) { rej(e); } }, 20));
  return new Promise((res, rej) => { const id = ++jobId; waiting.set(id, { res, rej }); w.postMessage({ id, ...job }); })
    .catch((e) => (e.retry ? buildHere(job) : Promise.reject(e)));
}
function doBuild() {
  let views;
  try { views = preparedViews(); if (!Object.values(views).some(Boolean)) throw new Error('Add a front image (or pick a sample) to start.'); }
  catch (e) { $('#err').textContent = e.message; $('#err').hidden = false; return; }
  for (const k of keys()) if (S.raws[k]) wantDepth(S.raws[k]);
  runJob({ mode: P.mode, views, P: { ...P }, slices: P.mode === 'voxel' && P.useSlices && S.slices ? S.slices : null });
}
function runJob(job) {
  if (running) { queued = job; return; }
  running = true; $('#busy').hidden = false;
  const t0 = performance.now();
  execute(job).then((r) => {
    if (job.mode !== P.mode) return;
    if (r.vox) {
      const base = r.vox;
      if (S.baseVox && S.edits.length && base.dims.join() !== S.baseVox.dims.join()) { S.edits = []; S.redo = []; note('The grid size changed, so your voxel edits were cleared.'); }
      S.baseVox = base; remeshVox();
    } else { S.baseVox = null; S.vox = null; S.parts = null; show(r.mesh); refreshStage(); }
    $('#err').hidden = true; stats(performance.now() - t0);
  }).catch((e) => { console.error(e); $('#err').textContent = e.message; $('#err').hidden = false; })
    .finally(() => { running = false; renderTools(); if (queued) { const j = queued; queued = null; runJob(j); } else $('#busy').hidden = true; });
}
function remeshVox() {
  S.vox = applyEdits(S.baseVox, S.edits);
  S.parts = P.split ? splitVox(S.vox, P.splitAt) : null;
  if (S.parts) {
    const s = S.vox.size, O = voxOrigin(S.vox), p = S.parts.pivot;
    show(meshVoxels(S.parts.base, P.ao, P.blackBottom), meshVoxels(S.parts.top, P.ao, P.blackBottom), [O[0] + p[0] * s, p[1] * s, O[2] + p[2] * s]);
  } else show(meshVoxels(S.vox, P.ao, P.blackBottom));
  refreshStage();
}
let remeshT = 0;
const remeshSoon = () => { clearTimeout(remeshT); remeshT = setTimeout(() => { if (S.baseVox) { remeshVox(); stats(); } }, 50); };
function stats(ms) {
  const m = S.mesh; if (!m) return;
  const tris = (m.index.length + (S.topMesh ? S.topMesh.index.length : 0)) / 3; let s = `${tris.toLocaleString()} triangles`;
  if (S.vox) { const v = voxStats(S.vox); s = `${S.vox.dims.join(' × ')} grid · ${v.voxels.toLocaleString()} voxels · ${v.colors} colours\n${s}`; if (S.edits.length) s += ` · ${S.edits.length} edit${S.edits.length > 1 ? "s" : ""}`; }
  if (ms != null) s += ` · ${Math.round(ms)} ms`;
  if (S.vox && P.split) s += S.parts ? `\nParts: base ${S.parts.counts[0].toLocaleString()} · top ${S.parts.counts[1].toLocaleString()} voxels` : '\nParts: nothing above the split line';
  if (S.vox?.exact) s += '\nExact voxels from the slice stack';
  else if (S.baseVox?.check) {
    const parts = Object.entries(S.baseVox.check).map(([k, v]) => `${k} ${Math.round(v * 100)}%`);
    if (S.baseVox.carved?.total) s += `\nDepth refine: ${S.baseVox.carved.total.toLocaleString()} voxels carved`;
    if (parts.length) s += `\nKept: ${parts.join(' · ')}` + (Object.values(S.baseVox.check).some((v) => v < 0.9) ? ' ⚠' : '');
  }
  $('#stats').textContent = s;
}
let noteT = 0;
function note(msg) { const e = $('#err'); e.textContent = msg; e.hidden = false; clearTimeout(noteT); noteT = setTimeout(() => { e.hidden = true; }, 3500); }

// ================= sources =================
function loadSample(name, withSettings = false) {
  S.slices = null;
  if (withSettings && SAMPLES[name].settings) { Object.assign(P, SAMPLES[name].settings); saveP(); }
  S.sample = name; S.title = name; S.modelId = name; const r = sampleViews(name, keys());
  S.raws = {}; for (const [k, raw] of Object.entries(r)) S.raws[k] = { raw, name };
  S.edits = []; S.redo = [];
}
async function imageFromFile(f) {
  const url = URL.createObjectURL(f);
  try { const im = new Image(); im.src = url; await im.decode(); return im; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
async function setSlot(k, file) {
  try {
    const raw = loadRaw(await imageFromFile(file));
    if (S.sample) { S.sample = null; S.raws = {}; S.title = file.name.replace(/\.[^.]+$/, ''); S.modelId = 'upload'; }
    S.slices = null;
    S.raws[k] = { raw, name: file.name };
    if (raw.scale > 1) note(`Detected upscaled pixel art: reduced ${raw.scale}× to ${raw.w} × ${raw.h} pixels.`);
    S.edits = []; S.redo = []; renderPanel(); rebuild(0);
  } catch { note('That file could not be read as an image.'); }
}
async function setHeight(k, file) {
  try { S.raws[k].height = loadRaw(await imageFromFile(file), 512); renderPanel(); rebuild(0); } catch { note('That file could not be read as an image.'); }
}
async function splitFile(file, layout) {
  try {
    const raw = loadRaw(await imageFromFile(file), 2048), frames = splitSheet(raw, P.count, layout);
    if (raw.scale > 1) note(`Detected upscaled pixel art: sheet reduced ${raw.scale}×.`);
    S.sample = null; S.raws = {}; S.slices = null; S.title = file.name.replace(/\.[^.]+$/, ''); S.modelId = 'sheet';
    keys().forEach((k, i) => { S.raws[k] = { raw: frames[i], name: `${file.name} #${i + 1}` }; });
    S.edits = []; S.redo = []; renderPanel(); rebuild(0);
  } catch { note('That sheet could not be split.'); }
}

// ================= model picker =================
function browse() {
  openPicker({ currentId: S.modelId, onPick: (m) => {
    S.edits = []; S.redo = []; framedFor = '';
    if (m.kind === 'sample') { loadSample(m.sample, true); if (SAMPLES[m.sample].kind === 'sprite' && P.count > 2) P.count = 1; }
    else {
      S.sample = null; S.raws = m.raws; S.slices = m.slices || null; S.title = m.name; S.modelId = m.id; P.count = m.count;
      Object.assign(P, { vDepth: 1, vRound: 0, biasTop: 1, biasMid: 1, biasBot: 1, split: false, partYaw: 0, partSpin: false }, m.settings || {}); // per-model presets (planets: round)
      if (m.kind === 'library') P.mode = 'voxel'; // Stackform models are drawn for the voxel hull
      else if (m.kind !== 'pose' && P.mode === 'inflate') P.mode = 'voxel';
      if (m.pose === 'side') note('This is a side pose: it is extruded as a profile. Pick 1 view and Voxel or Inflate.');
    }
    if (!modeOK(P.mode)) P.mode = P.count <= 2 ? 'inflate' : 'voxel';
    saveP(); renderPanel(); rebuild(0);
  } });
}
$('#btnModels').onclick = browse;

// ================= panel =================
const panel = $('#panel');
function slider(label, key, min, max, step, fmt = (v) => v, after) {
  const out = el('output', {}, fmt(P[key]));
  const inp = el('input', { type: 'range', min, max, step, value: P[key], id: 'r-' + key, oninput: (e) => { P[key] = +e.target.value; out.textContent = fmt(P[key]); saveP(); after ? after() : rebuild(); } });
  return el('div', { class: 'row' }, el('label', { for: 'r-' + key }, label), inp, out);
}
/** Logarithmic slider: even steps from 12 (a box: 2 triangles per side) to 150k. */
function logSlider(label, key, min, max) {
  const toV = (q) => { const v = min * Math.pow(max / min, q / 1000); return v < 100 ? Math.round(v) : v < 1000 ? Math.round(v / 10) * 10 : v < 10000 ? Math.round(v / 100) * 100 : Math.round(v / 1000) * 1000; };
  const toQ = (v) => Math.round((1000 * Math.log(Math.max(min, v) / min)) / Math.log(max / min));
  const fmt = (v) => (v < 1000 ? `${v}` : `${(v / 1000).toFixed(v < 10000 ? 1 : 0)}k`);
  const out = el('output', {}, fmt(P[key]));
  const inp = el('input', { type: 'range', min: 0, max: 1000, step: 1, value: toQ(P[key]), id: 'r-' + key, 'aria-valuetext': fmt(P[key]),
    oninput: (e) => { P[key] = toV(+e.target.value); out.textContent = fmt(P[key]); e.target.setAttribute('aria-valuetext', fmt(P[key])); saveP(); rebuild(); } });
  return el('div', { class: 'row' }, el('label', { for: 'r-' + key }, label), inp, out);
}
function profileSelect() {
  return el('div', {}, select('Profile', 'profile', [['poisson', 'Smooth dome (Monster Mash)'], ['distance', 'Edge distance (Foundry)']]),
    el('p', { class: 'note' }, 'Smooth dome solves for a soap-film bump inside the outline, so circles inflate to true half-spheres and long shapes get round, crease-free cross-sections. Edge distance is the original Foundry look, with a ridge along the middle.'));
}
function select(label, key, opts, after) {
  const s = el('select', { id: 's-' + key, onchange: (e) => { const v = e.target.value; P[key] = isNaN(+v) || v === '' ? v : +v; saveP(); after ? after() : rebuild(); } },
    opts.map(([v, t]) => el('option', { value: v, selected: String(P[key]) === String(v) }, t)));
  return el('div', { class: 'row' }, el('label', { for: 's-' + key }, label), s);
}
function check(label, key, after) {
  return el('label', { class: 'chk' }, el('input', { type: 'checkbox', checked: P[key], onchange: (e) => { P[key] = e.target.checked; saveP(); after ? after() : rebuild(); } }), label);
}
function seg(items, cur, onPick) {
  return el('div', { class: 'seg', role: 'group' }, items.map(([v, t, dis]) => el('button', { class: String(v) === String(cur) ? 'on' : '', disabled: !!dis, 'aria-pressed': String(v) === String(cur), onclick: () => onPick(v) }, t)));
}
const pct = (v) => Math.round(v * 100) + '%';
const fileBtn = (text, accept, cb, cls = 'mini') => el('label', { class: cls }, text, el('input', { type: 'file', accept, onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) cb(f); } }));

function renderPanel() {
  panel.innerHTML = '';
  const views = keys();
  const depthViews = hasDepthViews(Object.fromEntries(views.filter((k) => S.raws[k]).map((k) => [k, 1])));
  panel.append(el('h2', {}, 'Views'),
    seg([1, 2, 3, 4, 5, 6].map((n) => [n, String(n)]), P.count, (n) => {
      P.count = n; if (!modeOK(P.mode)) P.mode = n <= 2 ? 'inflate' : 'smooth';
      if (P.mode === 'inflate' && n > 2) P.mode = 'smooth';
      if (S.sample) loadSample(S.sample);
      saveP(); renderPanel(); rebuild(0);
    }),
    el('p', { class: 'segnote' }, views.map((k) => VIEWS[k].label).join(' · ')));
  const slots = el('div', { class: 'slots' });
  for (const k of views) {
    const e = S.raws[k], th = el('div', { class: 'thumb' });
    if (e) th.append(rawToCanvas(e.raw)); else th.append(el('em', {}, 'empty'));
    const btns = el('div', { class: 'sb' }, fileBtn('Load', 'image/*', (f) => setSlot(k, f)));
    if (e) btns.append(
      el('button', { class: 'mini', title: 'Mirror left–right', onclick: () => { e.raw = flipRaw(e.raw, 'h'); prepCache.delete(e); renderPanel(); rebuild(0); } }, 'Flip'),
      el('button', { class: 'mini', onclick: () => { delete S.raws[k]; renderPanel(); rebuild(0); } }, 'Clear'));
    const card = el('div', { class: 'slot' + (e ? ' has' : '') }, el('div', { class: 'nm' }, VIEWS[k].label, el('span', {}, e?.shapeOnly ? 'generated: shape only' : VIEWS[k].hint)), th, btns);
    if (e?.shapeOnly) btns.append(el('button', { class: 'mini', title: 'Let this view paint the model too', onclick: () => { e.shapeOnly = false; renderPanel(); rebuild(0); } }, 'Paint'));
    if (e && (P.mode === 'inflate' || (P.mode === 'voxel' && P.depthMode === 'height' && !depthViews)) && (k === 'front' || k === 'back')) {
      card.append(el('div', { class: 'sb' }, e.height
        ? el('button', { class: 'mini hm', onclick: () => { delete e.height; renderPanel(); rebuild(0); } }, 'Remove height map')
        : fileBtn('+ Height map', 'image/*', (f) => setHeight(k, f), 'mini hm')));
    }
    slots.append(card);
  }
  panel.append(slots);
  const sheetLayout = { v: 'row' };
  panel.append(
    el('div', { class: 'row r3' }, el('label', {}, 'Model'), el('span', { class: 'cur' }, S.title || 'Your images'),
      el('button', { class: 'mini', onclick: browse }, 'Browse…')),
    el('div', { class: 'row r3' }, el('label', {}, 'Sprite sheet'),
      el('select', { 'aria-label': 'Sheet layout', onchange: (ev) => { sheetLayout.v = ev.target.value; } }, el('option', { value: 'row' }, `${P.count} frames in a row`), el('option', { value: 'col' }, `${P.count} frames in a column`)),
      fileBtn('Split', 'image/*', (f) => splitFile(f, sheetLayout.v))),
    el('p', { class: 'note' }, `Frames fill the slots in order: ${views.map((k) => VIEWS[k].label.toLowerCase()).join(', ')}.`),
    select('Background', 'maskMode', [['alpha', 'Transparent pixels'], ['key', 'Key out corner colour']], () => { renderPanel(); rebuild(); }));
  if (P.maskMode === 'key') panel.append(slider('Key tolerance', 'keyTol', 0.02, 0.6, 0.01, pct));

  panel.append(el('h2', {}, 'Mode'), seg([['voxel', 'Voxel'], P.count <= 2 ? ['inflate', 'Inflate'] : ['smooth', 'Smooth model']], P.mode, (m) => { P.mode = m; saveP(); framedFor = ''; renderPanel(); rebuild(0); }));
  if (P.mode === 'voxel') {
    panel.append(el('p', { class: 'segnote' }, depthViews ? 'Every pixel becomes a cube; the views carve the block they agree on.' : 'Every pixel becomes a column of cubes; choose how deep each column goes.'));
    panel.append(slider('Resolution', 'res', 0, 128, 1, (v) => (v ? `${v}` : 'native')));
    if (!depthViews) {
      const aiOn = P.aiDepth !== false && views.some((k) => S.raws[k]?.depth && !S.raws[k].height);
      panel.append(select('Depth', 'depthMode', [['flat', aiOn ? 'Flat + estimated depth' : 'Flat extrude'], ['bias', aiOn ? 'Thicker in the middle + estimated depth' : 'Thicker in the middle'], ['height', aiOn ? 'From estimated depth / height map' : 'From brightness / height map']], () => { renderPanel(); rebuild(); }),
        slider('Thickness', 'depth', 1, 64, 1, (v) => `${v} vox`));
      if (P.depthMode === 'bias') panel.append(slider('Bulge', 'bias', 0.1, 2, 0.05, (v) => v.toFixed(2)), profileSelect());
      if (P.depthMode === 'height') panel.append(slider('Minimum depth', 'minDepth', 0, 1, 0.01, pct), check('Invert (dark = raised)', 'invert'));
      panel.append(select('Grow from', 'anchor', [['centre', 'Centre (both sides)'], ['back', 'Back plate (relief)']]));
    }
    panel.append(check('Black underside', 'blackBottom', () => { if (S.baseVox) { remeshVox(); stats(); } }),
      slider('Ambient occlusion', 'ao', 0, 1.5, 0.05, pct, () => { if (S.baseVox) { remeshVox(); stats(); } }),
      el('p', { class: 'note' }, 'Darkens creases and inside corners, brightens exposed edges (noa voxel engine). Shown on the stage and kept in .glb and vertex-colour exports; .vox and palette .obj stay flat.'));
    const x100 = (v) => `${v.toFixed(2)}×`;
    panel.append(el('h2', {}, 'Depth and shape'));
    if (depthViews) panel.append(slider('Depth scale', 'vDepth', 0.25, 2, 0.05, x100));
    panel.append(slider('Roundness', 'vRound', 0, 1, 0.05, pct),
      slider('Top bias', 'biasTop', 0.25, 2, 0.05, x100), slider('Middle bias', 'biasMid', 0.25, 2, 0.05, x100), slider('Bottom bias', 'biasBot', 0.25, 2, 0.05, x100),
      el('p', { class: 'note' }, `${depthViews ? 'Depth scale stretches or squashes front to back. ' : ''}Roundness cuts each row toward the ellipse of its front and side widths (rows with a gap stay square). The third with the highest bias keeps full depth; the others get thinner.`),
      el('div', { class: 'btns' }, el('button', { class: 'btn', onclick: () => { Object.assign(P, { vDepth: 1, vRound: 0, biasTop: 1, biasMid: 1, biasBot: 1 }); saveP(); renderPanel(); rebuild(0); } }, 'Reset depth and shape')));
    panel.append(el('h2', {}, 'Parts'), check('Split into base and top part', 'split', () => { renderPanel(); remeshSoon(); if (P.split) showGuide(); }));
    if (P.split) panel.append(
      slider('Split height', 'splitAt', 0.05, 0.95, 0.01, pct, () => { showGuide(); remeshSoon(); }),
      slider('Turn top part', 'partYaw', -180, 180, 1, (v) => `${v}°`, redraw),
      check('Spin top part (rotors)', 'partSpin', redraw),
      el('p', { class: 'note' }, 'For turrets and rotors. Put the line where the top part sits on the base: the biggest piece above it becomes the top part, and it turns around the centre of its lowest layer. The deck it hid is coloured from the deck around it. Exports keep the parts separate: a "top" node with its origin on the pivot in .glb, two objects in .obj, two models in .vox.'));
  } else if (P.mode === 'inflate') {
    panel.append(el('p', { class: 'segnote' }, 'Puffs the silhouette from its edges and embosses the image brightness (or a height map) into the surface, then wraps the image on as a texture.'),
      select('Shape', 'shape', [['inflate', 'Inflate (pseudo full 3D)'], ['cutout', 'Cutout (flat back)'], ['relief', 'Bas-relief plate']], () => { renderPanel(); rebuild(); }), profileSelect());
    if (P.shape !== 'relief') panel.append(slider('Inflation', 'inflate', 0, 0.5, 0.001, pct));
    panel.append(slider('Depth scale', 'depthScale', 0, 0.4, 0.001, pct), slider('Brightness → depth', 'lumaWeight', 0, 1, 0.01, pct));
    if (P.shape === 'inflate') panel.append(slider('Back / front', 'backRatio', 0, 1.5, 0.01, pct));
    else panel.append(slider('Plate thickness', 'plate', 0.004, 0.3, 0.001, pct));
    panel.append(slider('Depth blur', 'blur', 0, 12, 1, (v) => `${v} px`), check('Invert depth (dark = raised)', 'invert'),
      el('p', { class: 'note' }, 'Inflation, depth and plate are fractions of the width. A height map on a slot replaces brightness for that side (white = raised).'));
  } else {
    panel.append(el('p', { class: 'segnote' }, 'Carves the shape the views agree on, then rounds each side from its silhouette and paints it from the images.'),
      slider('Roundness', 'roundness', 0, 1.5, 0.01, pct), profileSelect());
  }
  const realCount = views.filter((k) => S.raws[k]).length;
  if (P.mode === 'voxel' && S.slices) panel.append(check('Use the exact slice stack (Voxel)', 'useSlices', () => { renderPanel(); rebuild(); }),
    el('p', { class: 'note' }, 'This model was authored as horizontal slices, so Voxel mode can use its exact voxels. Untick to rebuild it from the views instead. Smooth always uses the views.'));
  if (P.mode !== 'inflate' && realCount >= 2) panel.append(el('h2', {}, 'View clean-up'),
    check('Repair masks (close 1-pixel gaps, drop specks, holes need two views)', 'repair'),
    check('Fit views to one ground line (pad, don’t stretch)', 'groundFit'),
    ...(P.mode === 'voxel' && S.raws.front && S.raws.back ? [check('Blend the front outline into the back', 'morphFB')] : []),
    el('p', { class: 'note' }, 'Kept (on the stage) is how much of each view the model still covers. Under 90% means the views disagree: check that they are drawn at the same scale, on the same ground line, with the right side and orientation.'));
  if (realCount >= 2 && (P.mode !== 'inflate' || S.raws.back)) panel.append(slider('Agreement', 'fusion', 0.5, 1, 0.01, (v) => (v >= 0.995 ? 'all' : pct(v))),
    el('p', { class: 'note' }, 'How many views must agree a spot is solid. All gives a strict visual hull; lower it when hand-drawn views don’t line up exactly.'));
  if (P.mode === 'smooth') panel.append(check('Black underside (downward faces)', 'blackBottom'), select('Colouring', 'smoothColour', [['texture', 'Projected texture (sharp)'], ['vertex', 'Blended vertex colours']]));
  if (P.mode !== 'voxel') panel.append(slider('Detail level', 'smoothRes', 40, 200, 1, (v) => `${v}`), slider('Smoothing', 'smooth', 0, 12, 1),
    logSlider('Triangle limit', 'maxTris', 12, 150000),
    el('p', { class: 'note' }, `Detail level sets how finely the shape is sampled. The triangle limit only simplifies, down to 12 (a box: two triangles per side, each textured from its own view); set above the model's own count (shown on the stage) it changes nothing. Edges sharper than 40° stay hard. ${P.mode === 'smooth' && P.smoothColour === 'vertex' ? 'Vertex colours lose detail as triangles are removed; the projected texture does not.' : 'The texture keeps every pixel whatever the limit.'}`), check(P.mode === 'inflate' ? 'Crisp pixels (nearest texture filter)' : 'Crisp pixel colours', 'crisp'), check('Hide sprite outlines (dark edge pixels)', 'dropOutline'));
  panel.append(slider('Height', 'size', 0.1, 5, 0.05, (v) => `${v.toFixed(2)} m`));
  // ---- pixel view ----
  const pvChange = () => { pv.set(pixelOpts()); saveP(); redraw(); };
  panel.append(el('h2', {}, 'Pixel view'), check('Show the model as pixel art', 'pixelOn', () => { syncPixelChip(); renderPanel(); redraw(); }));
  if (P.pixelOn) panel.append(
    slider('Pixel size', 'pixel', 1, 12, 1, (v) => `${v} px`, pvChange),
    select('Outline', 'outline', [[0, 'None'], [1, '1-pixel silhouette'], [2, 'Silhouette + inner edges']], pvChange),
    el('div', { class: 'row' }, el('label', { for: 'oc' }, 'Outline colour'), el('input', { type: 'color', id: 'oc', class: 'swatch', value: P.outlineColor, oninput: (e) => { P.outlineColor = e.target.value; pvChange(); } })),
    check('3-tier toon lighting', 'toon', pvChange),
    select('Palette', 'palette', [['', 'Model colours'], ...Object.keys(PALETTES).map((k) => [k, k])], pvChange),
    slider('Colour steps', 'steps', 0, 16, 1, (v) => (v < 2 ? 'off' : `${v}`), pvChange),
    slider('Dither', 'dither', 0, 1, 0.05, pct, pvChange),
    el('p', { class: 'note' }, 'Renders at low resolution with nearest-neighbour scaling and no anti-aliasing. The camera snaps to the pixel grid and the leftover sub-pixel shift is applied when scaling up, so panning and zooming glide without the pixels crawling. Turning the model (Spin, orbit) redraws its pixels, which is the nature of pixel art. Export → Sprite sheet renders turnarounds with these settings.'));
  if (P.mode === 'voxel') panel.append(el('h2', {}, 'Edit voxels'),
    el('p', { class: 'note' }, 'Pick a tool on the stage, then click the model: Add places a cube on the face you click, Erase removes one, Paint recolours one, Pick copies a colour. Edits survive setting changes while the grid size stays the same. Ctrl+Z undoes.'),
    el('div', { class: 'btns' }, el('button', { class: 'btn', onclick: () => { if (!S.edits.length) return; S.edits = []; S.redo = []; remeshVox(); stats(); } }, 'Clear edits')));
  panel.append(el('h2', {}, 'Reset'), el('div', { class: 'btns' }, el('button', { class: 'btn', onclick: () => { Object.assign(P, DEFAULTS); saveP(); loadSample('Shield', true); framedFor = ''; renderPanel(); rebuild(0); } }, 'Restore defaults')));
}

// ================= voxel editor =================
const TOOLS = [['orbit', 'Orbit'], ['add', 'Add'], ['erase', 'Erase'], ['paint', 'Paint'], ['pick', 'Pick']];
function renderTools() {
  const tc = $('#tc'); tc.innerHTML = ''; tc.hidden = P.mode !== 'voxel' || !S.vox;
  if (tc.hidden) { S.tool = 'orbit'; cursor.visible = false; return; }
  for (const [t, n] of TOOLS) tc.append(el('button', { class: 'chip' + (S.tool === t ? ' on' : ''), onclick: () => { S.tool = t; renderTools(); } }, n));
  const hex = '#' + S.paint.toString(16).padStart(6, '0');
  tc.append(el('input', { type: 'color', class: 'swatch', value: hex, 'aria-label': 'Paint colour', oninput: (e) => { S.paint = parseInt(e.target.value.slice(1), 16); } }),
    el('button', { class: 'chip', onclick: undo, disabled: !S.edits.length }, 'Undo'), el('button', { class: 'chip', onclick: redo, disabled: !S.redo.length }, 'Redo'));
}
function undo() { if (!S.edits.length) return; S.redo.push(S.edits.pop()); remeshVox(); stats(); renderTools(); }
function redo() { if (!S.redo.length) return; S.edits.push(S.redo.pop()); remeshVox(); stats(); renderTools(); }
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.target.closest('input,select')) return;
  if (e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); } else if (e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
});
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function cellAt(ev) {
  const v = S.vox; if (!v || P.mode !== 'voxel' || S.tool === 'orbit') return null;
  const r = canvas.getBoundingClientRect(); ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, P.pixelOn ? pixelPickCamera() : camera);
  const s = v.size, off = voxOrigin(v), [bx, , bz] = v.baseDims;
  const toCell = (p) => [Math.floor((p.x - off[0]) / s), Math.floor((p.y - off[1]) / s), Math.floor((p.z - off[2]) / s)];
  root.updateMatrixWorld();
  const hit = ray.intersectObject(root, true)[0];
  if (hit) {
    const p = hit.object.worldToLocal(hit.point.clone()), n = hit.face.normal.clone();
    p.addScaledVector(n, (S.tool === 'add' ? 0.5 : -0.5) * s);
    return toCell(p);
  }
  if (S.tool === 'add') { const p = new THREE.Vector3(); if (ray.ray.intersectPlane(groundPlane, p)) { root.worldToLocal(p); p.y = s * 0.5; const c = toCell(p); if (c[0] >= -8 && c[2] >= -8 && c[0] < bx + 8 && c[2] < bz + 8) return c; } }
  return null;
}
/** Orthographic camera matching what the pixel view shows on screen (unsnapped), for clicks. */
function pixelPickCamera() {
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const dist = Math.max(1e-3, modelSphere.center.clone().sub(camera.position).dot(fwd)), halfH = dist * Math.tan((camera.fov * Math.PI) / 360);
  const oc = new THREE.OrthographicCamera(-halfH * camera.aspect, halfH * camera.aspect, halfH, -halfH, 0.001, dist * 10);
  oc.position.copy(camera.position); oc.quaternion.copy(camera.quaternion); oc.updateProjectionMatrix(); oc.updateMatrixWorld();
  return oc;
}
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; S.spin = false; $('#btnSpin').classList.remove('on'); });
canvas.addEventListener('pointermove', (e) => {
  const c = cellAt(e); const v = S.vox;
  if (!c || !v) { cursor.visible = false; return; }
  if (c[1] < 0 || c[1] > 255) { cursor.visible = false; return; }
  const s = v.size, O = voxOrigin(v); cursor.scale.setScalar(s * 1.02);
  cursor.position.set(O[0] + (c[0] + 0.5) * s, (c[1] + 0.5) * s, O[2] + (c[2] + 0.5) * s);
  const inTop = topPivot && S.parts && voxAt(S.parts.top, c[0], c[1], c[2]) !== null;
  if (inTop) topPivot.children[0].localToWorld(cursor.position); else cursor.position.applyMatrix4(root.matrixWorld);
  cursor.material.color.set(S.tool === 'erase' ? 0xffffff : 0xff5d73); cursor.visible = true; redraw();
});
canvas.addEventListener('pointerleave', () => { cursor.visible = false; redraw(); });
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) { down = null; return; }
  down = null; const c = cellAt(e), v = S.vox; if (!c || !v) return;
  if (c[1] < 0) return;
  const cur = voxAt(v, ...c);
  if (S.tool === 'pick') { if (cur != null) { S.paint = cur; S.tool = 'paint'; renderTools(); } return; }
  if (S.tool === 'add' ? cur != null : cur == null) return;
  const bd = v.baseDims; if (S.tool === 'add' && (Math.max(bd[0] - c[0], c[0] + 1, bd[1] - c[1], c[1] + 1, bd[2] - c[2], c[2] + 1) > 256)) return note('The grid can\u2019t grow past 256 voxels.');
  S.edits.push({ i: c[0], j: c[1], k: c[2], op: S.tool, c: S.paint }); S.redo = [];
  remeshVox(); stats(); renderTools();
});

// ================= toolbar =================
$('#btnFrame').onclick = () => { frame(true); redraw(); };
$('#btnWire').onclick = (e) => { S.wire = !S.wire; e.currentTarget.classList.toggle('on', S.wire); root.traverse((c) => { if (c.isMesh) c.material.wireframe = S.wire; }); redraw(); };
const syncPixelChip = () => $('#btnPixel').classList.toggle('on', !!P.pixelOn);
$('#btnPixel').onclick = () => { P.pixelOn = !P.pixelOn; saveP(); syncPixelChip(); renderPanel(); redraw(); };
syncPixelChip();
$('#btnSpin').onclick = (e) => { S.spin = !S.spin; e.currentTarget.classList.toggle('on', S.spin); if (!S.spin) root.rotation.y = 0; redraw(); };

// ================= export =================
let downloads = null;
try { window.claude?.use?.('downloads').then((d) => { downloads = d; }).catch(() => {}); } catch { /* outside Claude */ }
const slug = (s) => (s || 'model').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'model';
const exp = { name: '', fmt: 'glb' };
function openExport() {
  if (!S.mesh) return note('Nothing to export yet.');
  closeExport();
  exp.name = slug(S.title || 'model') + '_' + P.mode;
  if (exp.fmt === 'vox' && P.mode !== 'voxel') exp.fmt = 'glb';
  const box = el('div', { class: 'dlg', role: 'dialog', 'aria-label': 'Export' });
  const fmts = [['glb', '.glb'], ['obj', '.obj + .mtl'], ...(P.mode === 'voxel' ? [['vox', '.vox']] : []), ['sheet', 'Sprite sheet']];
  const partsNote = S.topMesh ? { glb: ' Split model: the base and a "top" node, whose origin is on the pivot so it can turn.', obj: ' Split model: base and top part are separate objects.', vox: ' Split model: base and top part are two models.', sheet: '' } : {};
  const desc = { sheet: 'Turnaround sprite sheet rendered with the Pixel view settings (outline, toon, palette), transparent background. Zip of the .png and a .json with frame size and the yaw of each frame (0 = front, 90 = right view, 180 = back, 270 = left view).', glb: 'One binary glTF (vertex colours, or the embedded texture for Inflate). Opens in Blender, Unity, Godot, three.js.', obj: 'Zip of .obj and .mtl (plus the .png texture for Inflate). Voxel models get one material per colour; Smooth models carry vertex colours.', vox: 'MagicaVoxel file, one cube per voxel with a palette of up to 255 colours.' };
  const d = el('p', { class: 'note' }, desc[exp.fmt] + (partsNote[exp.fmt] || ''));
  const sheetBox = el('div', { class: 'sheetopts' });
  const drawSheet = () => {
    sheetBox.innerHTML = ''; if (exp.fmt !== 'sheet') return;
    const preview = el('div', { class: 'sheetprev' });
    const upd = () => { try { const { canvas: c } = renderSheet(); c.className = 'sheetimg'; preview.replaceChildren(c); } catch (e) { preview.textContent = e.message; } };
    sheetBox.append(
      select('Directions', 'sheetDirs', [[4, '4'], [8, '8'], [16, '16']], upd),
      select('Sprite size', 'sheetH', [32, 48, 64, 96, 128, 192, 256].map((v) => [v, `${v} × ${v} px`]), upd),
      select('Camera height', 'sheetElev', [[0, 'Level (0°)'], [30, 'Game view (30°)'], [45, '45°'], [60, '60°'], [90, 'Top-down (90°)']], upd),
      preview);
    upd();
  };
  const draw = () => { box.querySelector('.seg')?.replaceWith(seg(fmts, exp.fmt, (f) => { exp.fmt = f; d.textContent = desc[f] + (partsNote[f] || ''); draw(); drawSheet(); })); };
  const nameIn = el('input', { type: 'text', value: exp.name, 'aria-label': 'File name', oninput: (e) => { exp.name = e.target.value; } });
  const msg = el('p', { class: 'note' });
  box.append(el('h3', {}, 'Export'), el('div', { class: 'row' }, el('label', {}, 'File name'), nameIn), el('div', { class: 'seg' }), d, sheetBox, msg,
    el('div', { class: 'btns' }, el('button', { class: 'btn', onclick: closeExport }, 'Cancel'), el('button', { class: 'btn primary', onclick: () => doExport(msg) }, 'Download')));
  draw(); drawSheet();
  if (!downloads) msg.textContent = 'If the download doesn’t start, this view doesn’t allow file saves; open the artifact on claude.ai.';
  document.body.append(el('div', { class: 'scrim', onclick: closeExport }), box);
  nameIn.focus();
}
/** Turnaround sheet: one orthographic sprite per direction, same scale for every frame, Pixel view look. */
function renderSheet() {
  if (!root.children.length) throw new Error('Nothing to render yet.');
  const dirs = +P.sheetDirs, H = +P.sheetH, W = H, cols = Math.min(dirs, 8), rows = Math.ceil(dirs / cols);
  const rotY = root.rotation.y; root.rotation.y = 0; root.updateMatrixWorld();
  const sph = new THREE.Sphere(); new THREE.Box3().setFromObject(root).getBoundingSphere(sph);
  const c = document.createElement('canvas'); c.width = W * cols; c.height = H * rows;
  const g = c.getContext('2d'), frames = [];
  pv.set({ ...pixelOpts(), pixel: 1 });
  for (let i = 0; i < dirs; i++) {
    const yaw = (i * 360) / dirs, x = (i % cols) * W, y = Math.floor(i / cols) * H;
    g.putImageData(pv.sprite(scene, [ground, grid, cursor, guide], sph, yaw, +P.sheetElev, W, H), x, y);
    frames.push({ index: i, yaw, x, y });
  }
  pv.set(pixelOpts()); root.rotation.y = rotY; root.updateMatrixWorld(); redraw();
  return { canvas: c, meta: { frameWidth: W, frameHeight: H, columns: cols, rows, elevation: +P.sheetElev, yaw: '0 = front, 90 = right view, 180 = back, 270 = left view', frames, pixelView: pixelOpts() } };
}
function closeExport() { document.querySelector('.dlg')?.remove(); document.querySelector('.scrim')?.remove(); }
const toGLB = (obj) => new Promise((res, rej) => new GLTFExporter().parse(obj, (r) => res(new Uint8Array(r)), rej, { binary: true, trs: true }));
async function makeFile(fmt, name, msg = { textContent: '' }) {
  const m = S.mesh; let file;
    if (fmt === 'sheet') {
      const { canvas: c, meta } = renderSheet();
      const png = await new Promise((res) => c.toBlob(res, 'image/png'));
      file = { filename: `${name}_sheet.zip`, data: new Blob([makeZip([{ name: `${name}_sheet.png`, data: new Uint8Array(await png.arrayBuffer()) }, { name: `${name}_sheet.json`, data: JSON.stringify({ ...meta, image: `${name}_sheet.png` }, null, 2) }])], { type: 'application/zip' }) };
    } else if (fmt === 'glb') {
      const mat = materialOf(m); mat.name = name;
      let obj = new THREE.Mesh(geometryOf(m), mat); obj.name = name;
      if (S.topMesh) { // split: base mesh + a "top" node on the pivot holding the top mesh, at rest (facing forward)
        const p = S.pivot, g = geometryOf(S.topMesh).clone().translate(-p[0], -p[1], -p[2]), tm = new THREE.Mesh(g, mat); tm.name = `${name}_top_mesh`; // clone: geometryOf shares the mesh's arrays
        const top = new THREE.Object3D(); top.name = 'top'; top.position.fromArray(p); top.add(tm);
        obj.name = 'base'; const grp = new THREE.Group(); grp.name = name; grp.add(obj, top); obj = grp;
      }
      file = { filename: `${name}.glb`, data: new Blob([await toGLB(obj)], { type: 'model/gltf-binary' }) };
    } else if (fmt === 'obj') {
      const o = writeOBJ(m, name, S.topMesh ? [{ mesh: m, name: `${name}_base` }, { mesh: S.topMesh, name: `${name}_top` }] : null), files = [{ name: `${name}.obj`, data: o.obj }, { name: `${name}.mtl`, data: o.mtl }];
      if (m.texture) { textureOf(m)?.dispose(); const png = await new Promise((res) => m.texCanvas.toBlob(res, 'image/png')); files.push({ name: `${name}.png`, data: new Uint8Array(await png.arrayBuffer()) }); }
      file = { filename: `${name}.zip`, data: new Blob([makeZip(files)], { type: 'application/zip' }) };
    } else {
      const v = writeVOX(S.vox, S.parts ? [{ vox: S.parts.base, name: 'base' }, { vox: S.parts.top, name: 'top' }] : null);
      if (v.reduced) msg.textContent = `Palette reduced to ${v.colors} colours to fit MagicaVoxel.`;
      file = { filename: `${name}.vox`, data: new Blob([v.data], { type: 'application/octet-stream' }) };
    }
  return file;
}
async function doExport(msg) {
  const name = slug(exp.name);
  try {
    const file = await makeFile(exp.fmt, name, msg);
    if (!downloads && window.claude?.use) { try { downloads = await window.claude.use('downloads'); } catch { /* ignore */ } }
    if (downloads) {
      try { await downloads.save(file); closeExport(); note(`Saved ${file.filename}`); }
      catch (e) { if (e?.code !== 'declined') msg.textContent = `Save failed: ${e?.message || e?.code}`; }
    } else {
      const url = URL.createObjectURL(file.data), a = el('a', { href: url, download: file.filename });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  } catch (e) { msg.textContent = `Export failed: ${e.message}`; }
}
$('#btnExport').onclick = openExport;

// ================= start =================
/** Test hook: one rendered sprite of the current model (data URL), for checking models in bulk. */
function snapshot(size = 128, yaw = 35, elev = 25) {
  const sph = new THREE.Sphere(); new THREE.Box3().setFromObject(root).getBoundingSphere(sph);
  pv.set({ pixel: 1, outline: 0, toon: false, palette: '', steps: 0, dither: 0 });
  const img = pv.sprite(scene, [ground, grid, cursor, guide], sph, yaw, elev, size, size);
  pv.set(pixelOpts()); redraw();
  const c = document.createElement('canvas'); c.width = c.height = size; c.getContext('2d').putImageData(img, 0, 0); return c.toDataURL();
}
window.__ps = { camera, makeFile, remesh: () => { remeshVox(); stats(); }, snapshot, get busy() { return running || !!queued; }, P, S, rebuild, doBuild, renderPanel, loadSample, frame, voxelDims, root, pv, redraw, get workerOK() { return workerOK && !!worker; } };
loadSample(S.sample); renderPanel(); doBuild();
