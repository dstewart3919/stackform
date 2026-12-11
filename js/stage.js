// Stage views of a voxel model, after Stackform's viewport (src/components/viewport.tsx):
//  'h'     horizontal stack: one textured layer per voxel row, spread apart (sprite-stacking preview)
//  'v'     vertical stack: one layer per depth slice, front to back
//  'cubes' every visible voxel as its own small cube
// Layers can fly in one after another (Stackform: stagger 0.07 s, or 0.045 s past 24 layers; 0.5 s each).
import * as THREE from 'three';

const GAP = 1.65; // layer spacing, in voxels (Stackform)

function layerTexture(w, h, fill) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'), img = g.createImageData(w, h);
  let any = false;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const rgb = fill(x, y); if (rgb == null) continue;
    const i = (y * w + x) * 4; img.data[i] = (rgb >> 16) & 255; img.data[i + 1] = (rgb >> 8) & 255; img.data[i + 2] = rgb & 255; img.data[i + 3] = 255; any = true;
  }
  if (!any) return null;
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// lower layers slightly darker so the stack reads as depth (Stackform shadeLayer)
const shade = (rgb, f) => (Math.round(((rgb >> 16) & 255) * f) << 16) | (Math.round(((rgb >> 8) & 255) * f) << 8) | Math.round((rgb & 255) * f);

/** Build the stage group for a voxel model. Returns { group, flights }. */
export function buildStage(vox, kind, fly, opts = {}) {
  const group = new THREE.Group(), flights = [];
  const { dims: [nx, ny, nz], occ, col, size: s } = vox, id = (i, j, k) => i + nx * (j + ny * k);
  const o = vox.o || [0, 0, 0], bd = vox.baseDims || vox.dims, x0 = -bd[0] * s / 2 + o[0] * s, z0 = -bd[2] * s / 2 + o[2] * s;
  const bottomBlack = (i, j, k) => opts.blackBottom && (j === 0 || !occ[id(i, j - 1, k)]);
  if (kind === 'cubes') {
    let n = 0; const vis = [];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = id(i, j, k); if (!occ[q]) continue;
      const hidden = i > 0 && i < nx - 1 && j > 0 && j < ny - 1 && k > 0 && k < nz - 1 && occ[q - 1] && occ[q + 1] && occ[q - nx] && occ[q + nx] && occ[q - nx * ny] && occ[q + nx * ny];
      if (!hidden) { vis.push(q); n++; }
    }
    const geo = new THREE.BoxGeometry(s * 0.82, s * 0.82, s * 0.82), mat = new THREE.MeshStandardMaterial({ roughness: 0.8 });
    const mesh = new THREE.InstancedMesh(geo, mat, n), m4 = new THREE.Matrix4(), c = new THREE.Color();
    vis.forEach((q, n2) => {
      const i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      m4.makeTranslation(x0 + (i + 0.5) * s, o[1] * s + (j + 0.5) * s, z0 + (k + 0.5) * s); mesh.setMatrixAt(n2, m4);
      mesh.setColorAt(n2, c.setHex(bottomBlack(i, j, k) ? 0x0c0c0c : col[q], THREE.SRGBColorSpace));
    });
    mesh.castShadow = mesh.receiveShadow = true; group.add(mesh);
    return { group, flights };
  }
  const layers = [];
  if (kind === 'h') {
    for (let j = 0; j < ny; j++) {
      const f = 0.72 + 0.28 * (ny <= 1 ? 1 : j / (ny - 1));
      // top-down image: column = x, row 0 = back (-z), so the plane's top edge points away from the viewer's front
      const tex = layerTexture(nx, nz, (x, r) => { const q = id(x, j, r); return occ[q] ? shade(col[q], f) : null; });
      if (tex) layers.push({ tex, j });
    }
  } else {
    for (let k = nz - 1; k >= 0; k--) { // front slice first
      const tex = layerTexture(nx, ny, (x, r) => { const q = id(x, ny - 1 - r, k); return occ[q] ? col[q] : null; });
      if (tex) layers.push({ tex, k });
    }
  }
  const stagger = layers.length > 24 ? 0.045 : 0.07, travel = Math.max(nx, ny, nz) * s * 1.8;
  layers.forEach((L, order) => {
    const mat = new THREE.MeshBasicMaterial({ map: L.tex, transparent: false, alphaTest: 0.5, side: THREE.DoubleSide });
    let geo, rest;
    if (kind === 'h') {
      geo = new THREE.PlaneGeometry(nx * s, nz * s); geo.rotateX(-Math.PI / 2);
      rest = new THREE.Vector3(x0 + nx * s / 2, o[1] * s + order * GAP * s, z0 + nz * s / 2);
    } else {
      geo = new THREE.PlaneGeometry(nx * s, ny * s);
      rest = new THREE.Vector3(x0 + nx * s / 2, o[1] * s + ny * s / 2, z0 + nz * s / 2 + ((layers.length - 1) / 2 - order) * GAP * s);
    }
    const mesh = new THREE.Mesh(geo, mat); mesh.position.copy(rest); group.add(mesh);
    if (fly) {
      const from = rest.clone(); from.x += travel; from.y += Math.min(36 * s, travel * 0.22);
      mesh.position.copy(from); mesh.visible = false;
      flights.push({ mesh, from, to: rest, delay: order * stagger, dur: 0.5 });
    }
  });
  return { group, flights };
}

/** Advance flights; returns true while any are still moving. */
export function stepFlights(flights, t) {
  let moving = false;
  for (const f of flights) {
    const p = Math.min(1, Math.max(0, (t - f.delay) / f.dur));
    f.mesh.visible = t >= f.delay;
    const e = 1 - Math.pow(1 - p, 3);
    f.mesh.position.lerpVectors(f.from, f.to, e);
    if (p < 1) moving = true;
  }
  return moving;
}

export function disposeGroup(g) {
  g.traverse((m) => { if (m.isMesh) { m.geometry.dispose(); m.material.map?.dispose(); m.material.dispose(); } });
  g.clear();
}
