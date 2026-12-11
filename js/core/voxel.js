// Voxel remeshing: mesh -> occupancy field (3-axis ray parity vote) -> blur -> Surface Nets (quad-dominant) -> Taubin smooth.
// Also builds fields straight from depth/height maps for the image-to-3D sculptor.

export function makeGrid(min, max, res, pad = 2) {
  const ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const h = ext / res;
  const origin = [min[0] - pad * h, min[1] - pad * h, min[2] - pad * h];
  const dims = [0, 1, 2].map((k) => Math.max(2, Math.ceil((max[k] - min[k]) / h) + 2 * pad + 1));
  return { origin, h, dims, field: new Float32Array(dims[0] * dims[1] * dims[2]) };
}

// position: Float32Array, index: Uint32Array|null
export function voxelizeMesh(position, index, res = 96) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], position[i + k]); max[k] = Math.max(max[k], position[i + k]); }
  const g = makeGrid(min, max, res);
  const [nx, ny, nz] = g.dims, { origin, h } = g;
  const tri = index ? index.length / 3 : position.length / 9;
  const vi = (t, c) => (index ? index[t * 3 + c] : t * 3 + c);
  const votes = new Uint8Array(nx * ny * nz);
  const id = (i, j, k) => i + nx * (j + ny * k);
  // ray along axis `a`; columns span axes b,c
  for (const a of [0, 1, 2]) {
    const b = (a + 1) % 3, c = (a + 2) % 3;
    const nb = g.dims[b], nc = g.dims[c], na = g.dims[a];
    const cols = new Array(nb * nc);
    const jit = [0.000123 * h, 0.000317 * h];
    for (let t = 0; t < tri; t++) {
      const P = [0, 1, 2].map((q) => { const v = vi(t, q) * 3; return [position[v], position[v + 1], position[v + 2]]; });
      const ub = P.map((p) => (p[b] - origin[b]) / h), uc = P.map((p) => (p[c] - origin[c]) / h);
      const b0 = Math.max(0, Math.ceil(Math.min(...ub))), b1 = Math.min(nb - 1, Math.floor(Math.max(...ub)));
      const c0 = Math.max(0, Math.ceil(Math.min(...uc))), c1 = Math.min(nc - 1, Math.floor(Math.max(...uc)));
      if (b0 > b1 || c0 > c1) continue;
      const x0 = ub[0], y0 = uc[0], x1 = ub[1], y1 = uc[1], x2 = ub[2], y2 = uc[2];
      const den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
      if (Math.abs(den) < 1e-12) continue;
      for (let jb = b0; jb <= b1; jb++) for (let jc = c0; jc <= c1; jc++) {
        const px = jb + jit[0] / h, py = jc + jit[1] / h;
        const l0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den;
        const l1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den;
        const l2 = 1 - l0 - l1;
        if (l0 < 0 || l1 < 0 || l2 < 0) continue;
        const za = (l0 * P[0][a] + l1 * P[1][a] + l2 * P[2][a] - origin[a]) / h;
        const ci = jb + nb * jc; (cols[ci] || (cols[ci] = [])).push(za);
      }
    }
    for (let jb = 0; jb < nb; jb++) for (let jc = 0; jc < nc; jc++) {
      const L = cols[jb + nb * jc]; if (!L || L.length < 2) continue;
      L.sort((p, q) => p - q);
      let ptr = 0, inside = false;
      for (let ka = 0; ka < na; ka++) {
        while (ptr < L.length && L[ptr] < ka) { inside = !inside; ptr++; }
        if (inside) { const ijk = [0, 0, 0]; ijk[a] = ka; ijk[b] = jb; ijk[c] = jc; votes[id(ijk[0], ijk[1], ijk[2])]++; }
      }
    }
  }
  for (let i = 0; i < votes.length; i++) g.field[i] = votes[i] >= 2 ? 1 : 0;
  return g;
}

export function blurField(g, iters = 1) {
  const [nx, ny, nz] = g.dims; let f = g.field, t = new Float32Array(f.length);
  const id = (i, j, k) => i + nx * (j + ny * k);
  for (let it = 0; it < iters; it++) for (const a of [0, 1, 2]) {
    const st = a === 0 ? 1 : a === 1 ? nx : nx * ny, n = g.dims[a];
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const p = id(i, j, k), q = a === 0 ? i : a === 1 ? j : k;
      const l = q > 0 ? f[p - st] : f[p], r = q < n - 1 ? f[p + st] : f[p];
      t[p] = 0.25 * l + 0.5 * f[p] + 0.25 * r;
    }
    [f, t] = [t, f];
  }
  g.field = f; return g;
}

// Surface Nets: one vertex per surface cell, one quad per sign-changing grid edge.
export function surfaceNets(g, iso = 0.5) {
  const [nx, ny, nz] = g.dims, f = g.field, { origin, h } = g;
  const id = (i, j, k) => i + nx * (j + ny * k);
  const cellV = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const corners = []; for (let c = 0; c < 8; c++) corners.push([c & 1, (c >> 1) & 1, (c >> 2) & 1]);
  const edges = []; for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) { const d = (a ^ b); if (d === 1 || d === 2 || d === 4) edges.push([a, b]); }
  const val = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { const [x, y, z] = corners[c]; val[c] = f[id(i + x, j + y, k + z)]; if (val[c] > iso) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      const ia = (mask >> a) & 1, ib = (mask >> b) & 1; if (ia === ib) continue;
      const t = (iso - val[a]) / (val[b] - val[a]);
      sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t; sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t; sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t; n++;
    }
    cellV[id(i, j, k)] = pos.length / 3;
    pos.push(origin[0] + (i + sx / n) * h, origin[1] + (j + sy / n) * h, origin[2] + (k + sz / n) * h);
  }
  const idx = [];
  const P = pos;
  const quad = (a, b, c, d) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const dac = (P[a * 3] - P[c * 3]) ** 2 + (P[a * 3 + 1] - P[c * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[c * 3 + 2]) ** 2;
    const dbd = (P[b * 3] - P[d * 3]) ** 2 + (P[b * 3 + 1] - P[d * 3 + 1]) ** 2 + (P[b * 3 + 2] - P[d * 3 + 2]) ** 2;
    if (dac <= dbd) idx.push(a, b, c, a, c, d); else idx.push(a, b, d, b, c, d);
  };
  const D = [1, nx, nx * ny];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = id(i, j, k), ijk = [i, j, k];
    const inP = f[p] > iso;
    for (let a = 0; a < 3; a++) {
      if (ijk[a] >= g.dims[a] - 1) continue;
      const inQ = f[p + D[a]] > iso; if (inP === inQ) continue;
      const b = (a + 1) % 3, c = (a + 2) % 3;
      if (ijk[b] < 1 || ijk[c] < 1) continue;
      const c0 = cellV[p - D[b] - D[c]], c1 = cellV[p - D[c]], c2 = cellV[p], c3 = cellV[p - D[b]];
      if (inP) quad(c0, c1, c2, c3); else quad(c0, c3, c2, c1);
    }
  }
  return { position: new Float32Array(pos), index: new Uint32Array(idx) };
}

// Taubin smoothing (shrink-free). pinned: optional Uint8Array of vertices to keep fixed
export function taubin(position, index, iters = 4, lambda = 0.5, mu = -0.53) {
  const n = position.length / 3; const adj = Array.from({ length: n }, () => new Set());
  for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) { const a = index[t + e], b = index[t + (e + 1) % 3]; adj[a].add(b); adj[b].add(a); }
  const A = adj.map((s) => Int32Array.from(s));
  let p = Float32Array.from(position), q = new Float32Array(p.length);
  for (let it = 0; it < iters * 2; it++) {
    const w = it % 2 === 0 ? lambda : mu;
    for (let v = 0; v < n; v++) {
      const nb = A[v]; if (!nb.length) { q[v * 3] = p[v * 3]; q[v * 3 + 1] = p[v * 3 + 1]; q[v * 3 + 2] = p[v * 3 + 2]; continue; }
      let x = 0, y = 0, z = 0; for (const u of nb) { x += p[u * 3]; y += p[u * 3 + 1]; z += p[u * 3 + 2]; }
      const m = nb.length;
      q[v * 3] = p[v * 3] + w * (x / m - p[v * 3]); q[v * 3 + 1] = p[v * 3 + 1] + w * (y / m - p[v * 3 + 1]); q[v * 3 + 2] = p[v * 3 + 2] + w * (z / m - p[v * 3 + 2]);
    }
    [p, q] = [q, p];
  }
  return p;
}

export function remesh(position, index, { res = 96, blur = 1, smooth = 3 } = {}) {
  const g = blurField(voxelizeMesh(position, index, res), blur);
  const m = surfaceNets(g, 0.5);
  if (smooth > 0 && m.index.length) m.position = taubin(m.position, m.index, smooth);
  return m;
}

/**
 * Field straight from 2.5D maps (image-to-3D). Sizes in metres; uv in 0..1 (v up).
 * front(u,v)/back(u,v) return z in metres; mask(u,v) 0..1.
 */
export function fieldFromMaps({ width, height, zMin, zMax, res, front, back, mask }) {
  const g = makeGrid([-width / 2, -height / 2, zMin], [width / 2, height / 2, zMax], res, 2);
  const [nx, ny, nz] = g.dims, { origin, h } = g;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = origin[0] + i * h, y = origin[1] + j * h;
    const u = (x + width / 2) / width, v = (y + height / 2) / height;
    const inUV = u >= 0 && u <= 1 && v >= 0 && v <= 1;
    const m = inUV ? mask(u, v) : 0;
    const zf = inUV ? front(u, v) : 0, zb = inUV ? back(u, v) : 0;
    const me = Math.max(-1, Math.min(1, (m - 0.5) * 6));
    const edgeU = Math.min(u, 1 - u, v, 1 - v) * Math.max(width, height) / h; // close the plate at image borders
    for (let k = 0; k < nz; k++) {
      const z = origin[2] + k * h;
      const s = Math.min((zf - z) / h, (z - zb) / h, me * 2, inUV ? edgeU : -1);
      g.field[i + nx * (j + ny * k)] = 0.5 + 0.5 * Math.max(-1, Math.min(1, s));
    }
  }
  return g;
}

// Closed heightfield slab (bas-relief plate). heights: Float32Array gw*gh (row 0 = bottom), metres.
export function heightfieldSolid(heights, gw, gh, width, height, thickness) {
  const pos = [], idx = [];
  const X = (i) => -width / 2 + (i / (gw - 1)) * width, Y = (j) => -height / 2 + (j / (gh - 1)) * height;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) pos.push(X(i), Y(j), heights[j * gw + i]);
  const back = gw * gh;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) pos.push(X(i), Y(j), -thickness);
  for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
    const a = j * gw + i, b = a + 1, c = a + gw, d = c + 1;
    idx.push(a, b, d, a, d, c);
    idx.push(back + a, back + d, back + b, back + a, back + c, back + d);
  }
  const ring = [];
  for (let i = 0; i < gw - 1; i++) ring.push(i);
  for (let j = 0; j < gh - 1; j++) ring.push(j * gw + gw - 1);
  for (let i = gw - 1; i > 0; i--) ring.push((gh - 1) * gw + i);
  for (let j = gh - 1; j > 0; j--) ring.push(j * gw);
  for (let r = 0; r < ring.length; r++) {
    const a = ring[r], b = ring[(r + 1) % ring.length];
    idx.push(a, back + a, back + b, a, back + b, b);
  }
  return { position: new Float32Array(pos), index: new Uint32Array(idx) };
}
