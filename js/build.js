// The three builders: Voxel (pixel -> cube), Inflate (balloon / relief with height maps), Smooth (multi-view hull, rounded).
import { VIEWS, OPPOSITE, axisOf, sgnOf, flipPrepped } from './views.js';
import { makeGrid, surfaceNets, taubin, fieldFromMaps, heightfieldSolid } from './core/voxel.js';
import { decimate, transferAttribute } from './core/meshops.js';


// =====================================================================================
// Inflation profile from google/monster-mash (Apache-2.0, src/reconstruction.cpp): solve the Poisson equation
// Δu = -1 inside the outline with u = 0 on it, then take sqrt(u). A disc comes out as an exact half-sphere and
// every other shape as a smooth dome, without the crease along the medial axis that an edge-distance dome has.
// Solved on the pixel grid coarse-to-fine with red-black SOR. Returned normalised to 0..1, like the old dome.
// =====================================================================================
export function poissonDome(mask, w, h) {
  const levels = [{ m: mask, w, h }];
  while (Math.max(levels[levels.length - 1].w, levels[levels.length - 1].h) > 24) {
    const L = levels[levels.length - 1], cw = Math.ceil(L.w / 2), ch = Math.ceil(L.h / 2), m = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      let n = 0; for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const X = 2 * x + dx, Y = 2 * y + dy; if (X < L.w && Y < L.h && L.m[Y * L.w + X]) n++; }
      m[y * cw + x] = n >= 2 ? 1 : 0;
    }
    levels.push({ m, w: cw, h: ch });
  }
  let u = null;
  for (let li = levels.length - 1; li >= 0; li--) {
    const { m, w: W, h: H } = levels[li], cur = new Float32Array(W * H);
    if (u) { const P = levels[li + 1]; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) cur[y * W + x] = 4 * u[Math.min(P.h - 1, y >> 1) * P.w + Math.min(P.w - 1, x >> 1)]; }
    const iters = li === levels.length - 1 ? 400 : li === 0 ? 60 : 40, om = 1.85;
    for (let it = 0; it < iters; it++) for (let par = 0; par < 2; par++) for (let y = 0; y < H; y++) for (let x = (y + par) & 1; x < W; x += 2) {
      const i = y * W + x; if (!m[i]) continue;
      const s = (x > 0 ? cur[i - 1] : 0) + (x < W - 1 ? cur[i + 1] : 0) + (y > 0 ? cur[i - W] : 0) + (y < H - 1 ? cur[i + W] : 0);
      cur[i] += om * ((s + 1) / 4 - cur[i]);
    }
    u = cur;
  }
  let mx = 1e-9; for (let i = 0; i < u.length; i++) { u[i] = Math.sqrt(Math.max(0, u[i])); if (u[i] > mx) mx = u[i]; }
  for (let i = 0; i < u.length; i++) u[i] /= mx;
  return u;
}
/** Swap each view's dome for the Monster Mash profile unless p.profile === 'distance'. */
function applyProfile(list, p) {
  if (p.profile === 'distance') return;
  for (const o of list) if (!o.v.pdome) { const m = o.v.solid || o.v.mask; const d = poissonDome(m instanceof Float32Array ? Uint8Array.from(m, (x) => (x > 0.5 ? 1 : 0)) : m, o.v.w, o.v.h); o.v = { ...o.v, dome: d, pdome: true }; }
}

// ---------- view helpers ----------
function viewInfo(key, v, ghost = false) {
  const V = VIEWS[key];
  return { key, v, ghost, d: V.d, aR: axisOf(V.r), sR: sgnOf(V.r), aU: axisOf(V.up), sU: sgnOf(V.up), aD: axisOf(V.d), sD: sgnOf(V.d) };
}
// t: normalized model coords 0..1 per axis -> view uv (v up)
const uvOf = (o, t) => [o.sR > 0 ? t[o.aR] : 1 - t[o.aR], o.sU > 0 ? t[o.aU] : 1 - t[o.aU]];
const depthOf = (o, t) => (o.sD < 0 ? 1 - t[o.aD] : t[o.aD]); // 0 at the face nearest the camera
function pix(o, u, v) { const w = o.v.w, h = o.v.h; return Math.min(h - 1, Math.max(0, Math.floor((1 - v) * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(u * w))); }
function bil(o, arr, u, v, k = 1, c = 0) {
  const w = o.v.w, h = o.v.h;
  const x = Math.max(0, Math.min(w - 1, u * w - 0.5)), y = Math.max(0, Math.min(h - 1, (1 - v) * h - 0.5));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1), fx = x - x0, fy = y - y0;
  const g = (X, Y) => arr[(Y * w + X) * k + c];
  return (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
}
/** Real views plus mirrored "ghosts" of missing opposite sides (colour + rounding only, never silhouette votes). */
function viewList(views) {
  const real = Object.entries(views).filter(([, v]) => v).map(([k, v]) => viewInfo(k, v));
  const ghosts = [];
  for (const o of real) { const [opp, dir] = OPPOSITE[o.key]; if (!views[opp] && !ghosts.some((g) => g.key === opp)) ghosts.push(viewInfo(opp, flipPrepped(o.v, dir), true)); }
  return { real, ghosts, all: [...real, ...ghosts] };
}

/** Proportions relative to height = 1. z is null when no side/top view fixes the depth. */
export function proportions(views) {
  const fb = views.front || views.back, sd = views.left || views.right, tb = views.top || views.bottom;
  let x = fb ? fb.aspect : null, z = sd ? sd.aspect : null;
  if (x == null) x = z != null && tb ? z * tb.aspect : 0.6;
  if (z == null && tb) z = x / tb.aspect;
  return { x, y: 1, z };
}
export const hasDepthViews = (views) => !!(views.left || views.right || views.top || views.bottom);
const kthSmallest = (arr, k) => { const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, k))]; };

// =====================================================================================
// VOXEL
// =====================================================================================
export function voxelDims(views, p) {
  const pr = proportions(views);
  const native = Math.max(...['front', 'back', 'left', 'right'].map((k) => views[k]?.h || 0), views.top ? Math.round(views.top.h / (pr.z || 1)) : 0, 4);
  let ny = p.res > 0 ? p.res : native;
  const LIM = 160, long = Math.max(pr.x, 1, pr.z || 0);
  if (ny * long > LIM) ny = Math.floor(LIM / long);
  const ds = Math.min(3, Math.max(0.2, p.vDepth || 1));
  const nx = Math.max(1, Math.round(ny * pr.x)), nz = pr.z != null ? Math.min(LIM, Math.max(1, Math.round(ny * pr.z * ds))) : Math.max(1, Math.round(p.depth));
  return [nx, ny, nz];
}

// ---- Stackform shaping (src/lib/voxels/build.ts: roundSolidRows, applyDepthBias), run before colouring ----
function solidSpan(m) {
  let a = -1, b = -1;
  for (let i = 0; i < m.length; i++) if (m[i]) { if (a < 0) a = i; b = i; }
  if (a < 0) return null;
  for (let i = a; i <= b; i++) if (!m[i]) return null;
  return { a, b };
}
/**
 * Roundness (lathe from danielwh2/sprite-stacking via Stackform): each row whose side span and front span are both
 * gapless is cut to the ellipse of those spans. 1 = a true ellipse; lower values only clip the corners.
 * The cut-off runs 2 → 1 over the slider (Stackform's 1 + (1 - R) * 4 does nothing to box rows below 0.75).
 * Depth bias: the third (bottom/middle/top) with the highest bias keeps full depth; the others are trimmed
 * symmetrically about each column's centre.
 */
function shapeRows(occ, dims, real, p) {
  const [nx, ny, nz] = dims, id = (i, j, k) => i + nx * (j + ny * k), t = [0, 0, 0];
  const R = p.vRound || 0;
  if (R > 0) {
    const side = real.find((o) => o.key === 'left' || o.key === 'right'), front = real.find((o) => o.key === 'front' || o.key === 'back');
    const limit = 2 - Math.min(1, R), along = new Uint8Array(nz), across = new Uint8Array(nx);
    for (let j = 0; j < ny; j++) {
      t[1] = (j + 0.5) / ny;
      for (let k = 0; k < nz; k++) { t[0] = 0.5; t[2] = (k + 0.5) / nz; if (side) { const [u, v] = uvOf(side, t); along[k] = side.v.mask[pix(side, u, v)]; } else { along[k] = 0; for (let i = 0; i < nx && !along[k]; i++) along[k] = occ[id(i, j, k)]; } }
      for (let i = 0; i < nx; i++) { t[0] = (i + 0.5) / nx; t[2] = 0.5; if (front) { const [u, v] = uvOf(front, t); across[i] = front.v.mask[pix(front, u, v)]; } else { across[i] = 0; for (let k = 0; k < nz && !across[i]; k++) across[i] = occ[id(i, j, k)]; } }
      const zs = solidSpan(along), xs = solidSpan(across);
      if (!zs || !xs) continue;
      const rz = (zs.b - zs.a) / 2 + 0.5, rx = (xs.b - xs.a) / 2 + 0.5, cz = (zs.a + zs.b) / 2, cx = (xs.a + xs.b) / 2;
      for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
        const q = id(i, j, k); if (!occ[q]) continue;
        const ez = (k - cz) / rz, ex = (i - cx) / rx;
        if (ez * ez + ex * ex >= limit) occ[q] = 0;
      }
    }
  }
  const bot = p.biasBot ?? 1, mid = p.biasMid ?? 1, top = p.biasTop ?? 1;
  if (bot !== 1 || mid !== 1 || top !== 1) {
    const peak = Math.max(bot, mid, top, 0.05);
    for (let j = 0; j < ny; j++) {
      const f = ny <= 1 ? 1 : j / (ny - 1), keep = (f < 0.34 ? bot : f < 0.67 ? mid : top) / peak;
      if (keep >= 0.98) continue;
      for (let i = 0; i < nx; i++) {
        let a = -1, b = -1;
        for (let k = 0; k < nz; k++) if (occ[id(i, j, k)]) { if (a < 0) a = k; b = k; }
        if (a < 0) continue;
        const c = (a + b) / 2, half = ((b - a + 1) * keep) / 2;
        for (let k = a; k <= b; k++) if (k < c - half || k > c + half) occ[id(i, j, k)] = 0;
      }
    }
  }
}


// =====================================================================================
// Clean-up, ported from Stackform (src/lib/voxels/build.ts, game.ts, raster.ts)
// =====================================================================================
/** Mask repair: close 1-pixel gaps, drop islands under 3 pixels, then fill enclosed holes for the solid mask. */
function repairView(v) {
  if (v.solid) return v;
  const { w, h, mask } = v, W = w + 2, H = h + 2, on = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) on[(y + 1) * W + x + 1] = 1;
  const morph = (src, dil) => { const o = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; const n = [src[i], x > 0 ? src[i - 1] : 0, x < W - 1 ? src[i + 1] : 0, y > 0 ? src[i - W] : 0, y < H - 1 ? src[i + W] : 0]; o[i] = dil ? +n.some(Boolean) : +n.every(Boolean); } return o; };
  const closed = morph(morph(on, true), false), cmask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cmask[y * w + x] = closed[(y + 1) * W + x + 1];
  // drop 4-connected islands smaller than 3 pixels
  const seen = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!cmask[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1;
    for (let n = 0; n < q.length; n++) { const c = q[n], x = c % w, y = (c - x) / w; for (const d of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1]) if (d >= 0 && cmask[d] && !seen[d]) { seen[d] = 1; q.push(d); } }
    if (q.length < 3) for (const c of q) cmask[c] = 0;
  }
  // solid = everything not reachable from the border through empty pixels
  const outside = new Uint8Array(w * h), q = [];
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const i = y * w + x; if (!cmask[i] && !outside[i]) { outside[i] = 1; q.push(i); } }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const i = y * w + x; if (!cmask[i] && !outside[i]) { outside[i] = 1; q.push(i); } }
  for (let n = 0; n < q.length; n++) { const c = q[n], x = c % w, y = (c - x) / w; for (const d of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, y > 0 ? c - w : -1, y < h - 1 ? c + w : -1]) if (d >= 0 && !cmask[d] && !outside[d]) { outside[d] = 1; q.push(d); } }
  const solid = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) solid[i] = outside[i] ? 0 : 1;
  return { ...v, cmask, solid };
}
/** Pad a prepared view into a larger frame (ax: 'center'; ay: 'bottom' | 'center'). Colours clamp to the edge. */
function padView(v, nw, nh, ay) {
  if (nw === v.w && nh === v.h) return v;
  const ox = Math.floor((nw - v.w) / 2), oy = ay === 'bottom' ? nh - v.h : Math.floor((nh - v.h) / 2), n = nw * nh;
  const one = (arr, k = 1, fillEdge = false) => {
    if (!arr) return arr;
    const o = new arr.constructor(n * k);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let sx = x - ox, sy = y - oy;
      if (sx < 0 || sy < 0 || sx >= v.w || sy >= v.h) { if (!fillEdge) continue; sx = Math.min(v.w - 1, Math.max(0, sx)); sy = Math.min(v.h - 1, Math.max(0, sy)); }
      for (let c = 0; c < k; c++) o[(y * nw + x) * k + c] = arr[(sy * v.w + sx) * k + c];
    }
    return o;
  };
  return { ...v, w: nw, h: nh, aspect: nw / nh, mask: one(v.mask), cmask: one(v.cmask), solid: one(v.solid), rgb: one(v.rgb, 3, true), lum: one(v.lum, 1, true), dome: one(v.dome), height: one(v.height, 1, true), depth: one(v.depth, 1, true) };
}
/**
 * Ground-line fit: views of one object share a pixel scale, so instead of stretching each cropped view to fill,
 * pad them into common frames: elevations bottom-aligned to the tallest, front/back to the widest, sides to the
 * deepest, and the top/bottom into the width x depth plan (nose pinned to the bottom). Views more than 18% off
 * are left to stretch, as in Stackform's fitHeight.
 */
export function fitViews(views) {
  const out = { ...views }, close = (a, b) => a / b > 0.82 && a / b < 1.18;
  const elev = ['front', 'back', 'left', 'right'].filter((k) => out[k]);
  if (elev.length) {
    const H = Math.max(...elev.map((k) => out[k].h));
    for (const k of elev) if (out[k].h !== H && close(out[k].h, H)) out[k] = padView(out[k], out[k].w, H, 'bottom');
  }
  const fb = ['front', 'back'].filter((k) => out[k]), sd = ['left', 'right'].filter((k) => out[k]);
  const W = fb.length ? Math.max(...fb.map((k) => out[k].w)) : 0, D = sd.length ? Math.max(...sd.map((k) => out[k].w)) : 0;
  for (const k of fb) if (out[k].w !== W && close(out[k].w, W)) out[k] = padView(out[k], W, out[k].h, 'bottom');
  for (const k of sd) if (out[k].w !== D && close(out[k].w, D)) out[k] = padView(out[k], D, out[k].h, 'bottom');
  if (W && D) for (const k of ['top', 'bottom']) {
    const v = out[k]; if (!v) continue;
    if (Math.abs(Math.log(W / v.w) - Math.log(D / v.h)) <= 0.04) continue; // same shape: let it scale
    const s = Math.min(W / v.w, D / v.h), tw = Math.round(W / s), th = Math.round(D / s);
    if (tw >= v.w && th >= v.h) out[k] = padView(v, tw, th, k === 'top' ? 'bottom' : 'center');
  }
  return out;
}
/**
 * Depth carving (3+ views). Silhouettes cannot see dents, so the hull fills every concavity. Each real view that
 * carries an estimated depth map is fitted to the hull's own first-hit depth (scale, offset and tilt, ignoring the
 * rays where depth says "deeper"), and where the fitted depth lies clearly behind the hull the voxels in front of
 * it are removed. A voxel is never removed if it is the last one on any real view's ray, so every silhouette
 * (the "Kept" figures) stays exactly as it was. Views whose depth does not agree with the hull are skipped.
 */
function carveDepth(occ, dims, real, p) {
  const withD = p.aiDepth === false ? [] : real.filter((o) => o.v.depth && !o.ghost);
  if (!withD.length) return null;
  const [nx, ny, nz] = dims, id = (i, j, k) => i + nx * (j + ny * k), t = [0, 0, 0], ijk = [0, 0, 0];
  const strength = p.aiCarve ?? 1;
  // per real view: how many voxels each of its rays still holds
  const rays = real.map((o) => { const a = o.aD, b = (a + 1) % 3, c = (a + 2) % 3, n = new Uint16Array(dims[b] * dims[c]); return { a, b, c, n }; });
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (occ[id(i, j, k)]) { ijk[0] = i; ijk[1] = j; ijk[2] = k; for (const r of rays) r.n[ijk[r.b] * dims[r.c] + ijk[r.c]]++; }
  for (const r of rays) r.n0 = r.n.slice();
  const solve = (A, y) => { // 4x4 Gauss-Jordan
    const n = 4, M = A.map((r, i) => [...r, y[i]]);
    for (let c = 0; c < n; c++) {
      let pv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pv][c])) pv = r;
      if (Math.abs(M[pv][c]) < 1e-9) return null;
      [M[c], M[pv]] = [M[pv], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / M[i][i]);
  };
  const report = {}; let total = 0;
  for (const o of withD) {
    const a = o.aD, b = (a + 1) % 3, c = (a + 2) % 3, nb = dims[b], nc = dims[c], na = dims[a], NR = nb * nc;
    const first = new Int16Array(NR).fill(-1), run = new Uint16Array(NR), X = new Float32Array(NR), U = new Float32Array(NR), V = new Float32Array(NR);
    const at = (ib, ic, s) => { ijk[a] = o.sD > 0 ? s : na - 1 - s; ijk[b] = ib; ijk[c] = ic; return id(ijk[0], ijk[1], ijk[2]); };
    const { w, h, mask, depth } = o.v;
    for (let ib = 0; ib < nb; ib++) for (let ic = 0; ic < nc; ic++) {
      let s = 0; while (s < na && !occ[at(ib, ic, s)]) s++;
      if (s >= na) continue;
      t[0] = (ijk[0] + 0.5) / nx; t[1] = (ijk[1] + 0.5) / ny; t[2] = (ijk[2] + 0.5) / nz;
      const [u, v] = uvOf(o, t), pi = pix(o, u, v), px = pi % w, py = (pi - px) / w;
      // skip the outline itself: depth there is a blend with the backdrop
      if (!mask[pi] || px < 1 || py < 1 || px >= w - 1 || py >= h - 1 || !mask[pi - 1] || !mask[pi + 1] || !mask[pi - w] || !mask[pi + w]) continue;
      let e = s; while (e < na && occ[at(ib, ic, e)]) e++;
      const r = ib * nc + ic; first[r] = s; run[r] = e - s; X[r] = 1 - depth[pi]; U[r] = u - 0.5; V[r] = v - 0.5;
    }
    // robust fit: first ~ ca*X + cb + cu*U + cv*V, dropping rays the depth puts well behind the hull
    const thr = Math.max(1.5, 0.03 * na), wgt = new Uint8Array(NR); let m = 0;
    for (let r = 0; r < NR; r++) if (first[r] >= 0) { wgt[r] = 1; m++; }
    if (m < 40) { report[o.key] = 'few'; continue; }
    let co = null;
    for (let it = 0; it < 3; it++) {
      const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], y = [0, 0, 0, 0];
      for (let r = 0; r < NR; r++) if (wgt[r]) { const f = [X[r], 1, U[r], V[r]]; for (let i = 0; i < 4; i++) { y[i] += f[i] * first[r]; for (let j = 0; j < 4; j++) A[i][j] += f[i] * f[j]; } }
      for (let i = 0; i < 4; i++) A[i][i] += 1e-6;
      co = solve(A, y); if (!co) break;
      const res = []; for (let r = 0; r < NR; r++) if (first[r] >= 0) res.push(Math.abs(co[0] * X[r] + co[1] + co[2] * U[r] + co[3] * V[r] - first[r]));
      res.sort((p1, p2) => p1 - p2); const lim = Math.max(thr, 2.5 * res[Math.floor(res.length / 2)]);
      for (let r = 0; r < NR; r++) if (first[r] >= 0) wgt[r] = co[0] * X[r] + co[1] + co[2] * U[r] + co[3] * V[r] - first[r] > lim ? 0 : 1;
    }
    if (!co || !(co[0] > 0)) { report[o.key] = 'flat'; continue; }
    // does depth explain the hull? correlation of the depth term with the hull depth (tilt removed) over the kept rays
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, k = 0;
    for (let r = 0; r < NR; r++) if (wgt[r]) { const x = X[r], yv = first[r] - co[2] * U[r] - co[3] * V[r]; sx += x; sy += yv; sxx += x * x; syy += yv * yv; sxy += x * yv; k++; }
    const corr = (k * sxy - sx * sy) / Math.sqrt(Math.max(1e-9, (k * sxx - sx * sx) * (k * syy - sy * sy)));
    if (!(corr >= 0.55) || k < m * 0.5) { report[o.key] = `skip ${corr.toFixed(2)}`; continue; }
    const extra = new Float32Array(NR);
    for (let r = 0; r < NR; r++) if (first[r] >= 0) extra[r] = co[0] * X[r] + co[1] + co[2] * U[r] + co[3] * V[r] - first[r];
    // 1) propose: per ray, how deep the depth map says to cut
    const cut = new Uint16Array(NR), mark = new Uint8Array(nx * ny * nz);
    for (let ib = 0; ib < nb; ib++) for (let ic = 0; ic < nc; ic++) {
      const r = ib * nc + ic; if (first[r] < 0) continue;
      // agree with the neighbours: use the smaller of the 3x3 mean and the ray's own value
      let s = 0, cnt = 0;
      for (let db = -1; db <= 1; db++) for (let dc = -1; dc <= 1; dc++) { const B = ib + db, C = ic + dc; if (B < 0 || C < 0 || B >= nb || C >= nc || first[B * nc + C] < 0) continue; s += extra[B * nc + C]; cnt++; }
      const ex = Math.min(extra[r], s / cnt) * strength;
      if (ex < 2) continue;
      cut[r] = Math.floor(Math.min(ex, run[r] * 0.5, na * 0.3));
      for (let d = 0; d < cut[r]; d++) mark[at(ib, ic, first[r] + d)] = 1;
    }
    // 2) veto: a cut that would empty (or nearly empty) another view's ray contradicts that view's outline, so every
    //    proposed voxel on such a ray is given back. Cutting voxel by voxel instead would leave loose strands.
    const rem = rays.map((ry) => new Uint16Array(ry.n.length));
    const each = (fn) => { for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = id(i, j, k); if (mark[q]) { ijk[0] = i; ijk[1] = j; ijk[2] = k; fn(q); } } };
    each(() => { rays.forEach((ry, x) => { rem[x][ijk[ry.b] * dims[ry.c] + ijk[ry.c]]++; }); });
    each((q) => { for (let x = 0; x < rays.length; x++) { const ry = rays[x], ri = ijk[ry.b] * dims[ry.c] + ijk[ry.c]; if (ry.n[ri] - rem[x][ri] < Math.max(1, Math.ceil(ry.n0[ri] * 0.3))) { mark[q] = 0; break; } } });
    // 3) cut each ray only as far as its unbroken run of surviving marks
    let n = 0;
    for (let ib = 0; ib < nb; ib++) for (let ic = 0; ic < nc; ic++) {
      const r = ib * nc + ic;
      for (let d = 0; d < cut[r]; d++) {
        const q = at(ib, ic, first[r] + d); if (!mark[q]) break;
        occ[q] = 0; n++;
        for (const ry of rays) ry.n[ijk[ry.b] * dims[ry.c] + ijk[ry.c]]--;
      }
    }
    report[o.key] = n; total += n;
  }
  return { total, views: report };
}
/** 1-D signed distance along a row: + inside (distance to nearest empty), - outside. */
function sdf1(m, n) {
  const out = new Float32Array(n), INF = n + 2; let lastE = -INF, lastO = -INF;
  const eL = new Float32Array(n), oL = new Float32Array(n);
  for (let x = 0; x < n; x++) { if (!m[x]) lastE = x; else lastO = x; eL[x] = x - lastE; oL[x] = x - lastO; }
  lastE = INF; lastO = INF;
  for (let x = n - 1; x >= 0; x--) { if (!m[x]) lastE = x; else lastO = x; out[x] = m[x] ? Math.min(eL[x], lastE - x) : -Math.min(oL[x], lastO - x); }
  return out;
}
/** Stackform's front-to-back morph: the front outline blends into the back outline along the depth (t: 0 front, 1 back). */
function crossSection(fs, bs, x, t) {
  const f = fs[x], b = bs[x];
  if (b > 0 && f <= 0) return t >= 0.5 || (1 - t) * f + t * b > 0;
  if (f > 0 && b <= 0) return t <= 0.5 || (1 - t) * f + t * b > 0;
  if (f > 0 && b > 0) return true;
  return (1 - t) * f + t * b > 0;
}
/** How much of each view's drawn pixels the solid still covers (Stackform's "Kept"). */
function keptCheck(vox, real) {
  const [nx, ny, nz] = vox.dims, N = [nx, ny, nz], out = {}, c = [0, 0, 0];
  for (const o of real) {
    const v = o.v; let inMask = 0, kept = 0;
    for (let py = 0; py < v.h; py++) for (let px = 0; px < v.w; px++) {
      if (!v.mask[py * v.w + px]) continue; inMask++;
      const u = (px + 0.5) / v.w, vv = 1 - (py + 0.5) / v.h;
      c[o.aR] = Math.min(N[o.aR] - 1, Math.floor((o.sR > 0 ? u : 1 - u) * N[o.aR])); c[o.aU] = Math.min(N[o.aU] - 1, Math.floor((o.sU > 0 ? vv : 1 - vv) * N[o.aU]));
      for (let s = 0; s < N[o.aD]; s++) { c[o.aD] = s; if (vox.occ[c[0] + nx * (c[1] + ny * c[2])]) { kept++; break; } }
    }
    out[o.key] = inMask ? kept / inMask : 1;
  }
  return out;
}
/** Exact voxels from a slice stack (bottom slice first; each slice top-down with row 0 at the nose). */
export function buildFromSlices(slices, p) {
  const nx = slices[0].w, nz = slices[0].h, ny = slices.length, N = nx * ny * nz;
  const occ = new Uint8Array(N), col = new Uint32Array(N);
  slices.forEach((s, j) => {
    for (let y = 0; y < nz; y++) for (let x = 0; x < nx; x++) {
      const i = (y * s.w + x) * 4; if (s.rgba[i + 3] < 128) continue;
      const q = x + nx * (j + ny * (nz - 1 - y)); occ[q] = 1; col[q] = (s.rgba[i] << 16) | (s.rgba[i + 1] << 8) | s.rgba[i + 2];
    }
  });
  return { dims: [nx, ny, nz], occ, col, face: new Map(), size: p.size / ny, exact: true };
}

export function buildVoxels(views0, p) {
  const views = p.groundFit === false ? views0 : fitViews(views0);
  const [nx, ny, nz] = voxelDims(views, p);
  const N = nx * ny * nz, occ = new Uint8Array(N), col = new Uint32Array(N), face = new Map();
  const id = (i, j, k) => i + nx * (j + ny * k);
  const lists = viewList(views);
  if (p.repair !== false) for (const o of [...lists.real, ...lists.all]) o.v = repairView(o.v);
  applyProfile(lists.all, p);
  const { real, all } = lists;
  if (!real.length) throw new Error('Add at least a front image');
  const packAt = (o, idx) => (Math.round(o.v.rgb[idx * 3] * 255) << 16) | (Math.round(o.v.rgb[idx * 3 + 1] * 255) << 8) | Math.round(o.v.rgb[idx * 3 + 2] * 255);
  const t = [0, 0, 0]; let carved = null;
  if (!hasDepthViews(views)) {
    // ----- extrusion (1-2 views): GazPrash-style flat / silhouette-biased / greyscale (height map) depth -----
    const F = real.find((o) => o.key === 'front'), B = real.find((o) => o.key === 'back');
    const need = Math.max(1, Math.ceil(p.fusion * real.length - 1e-6));
    const prof = (o, idx) => {
      if (!o) return null;
      // estimated depth (when the view carries it) turns the slab into a relief: nearer parts stand prouder
      const ai = p.aiDepth !== false && o.v.depth && !o.v.height ? o.v.depth[idx] : -1, rel = ai < 0 ? 1 : 0.4 + 0.6 * ai;
      if (p.depthMode === 'bias') return Math.pow(o.v.dome[idx], p.bias) * rel;
      if (p.depthMode === 'height') { if (ai >= 0) return p.minDepth + (1 - p.minDepth) * ai; let h = o.v.height ? o.v.height[idx] : o.v.lum[idx]; if (p.invert) h = 1 - h; return p.minDepth + (1 - p.minDepth) * h; }
      return rel;
    };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      t[0] = (i + 0.5) / nx; t[1] = (j + 0.5) / ny; t[2] = 0.5;
      let votes = 0, fi = -1, bi = -1;
      if (F) { const [u, v] = uvOf(F, t); fi = pix(F, u, v); votes += F.v.mask[fi]; }
      if (B) { const [u, v] = uvOf(B, t); bi = pix(B, u, v); votes += B.v.mask[bi]; }
      if (votes < need) continue;
      const pf = F ? prof(F, fi) : prof(B, bi), pb = B ? prof(B, bi) : pf;
      let k0, k1;
      if (p.anchor === 'back') { k0 = 0; k1 = Math.max(1, Math.round(pf * nz)); }
      else { const zc = nz / 2; k0 = Math.min(Math.floor(zc), Math.round(zc - pb * zc)); k1 = Math.max(k0 + 1, Math.round(zc + pf * zc)); }
      const cf = F && F.v.mask[fi] ? packAt(F, fi) : B ? packAt(B, bi) : 0, cb = B && B.v.mask[bi] ? packAt(B, bi) : cf;
      for (let k = k0; k < Math.min(nz, k1); k++) { const q = id(i, j, k); occ[q] = 1; col[q] = (p.anchor === 'back' || k >= nz / 2) ? cf : cb; }
    }
    shapeRows(occ, [nx, ny, nz], real, p);
  } else {
    // ----- visual hull (3+ views): every voxel votes with each real silhouette; Pix2Vox-style tolerant fusion -----
    const need = Math.max(1, Math.ceil(p.fusion * real.length - 1e-6));
    const sol = (o, i) => (o.v.solid || o.v.mask)[i];
    // front + back: blend the front outline into the back outline along the depth (Stackform) instead of
    // intersecting them, so parts drawn in only one of them are kept on that half. It counts as both views' votes.
    const F = real.find((o) => o.key === 'front'), B = real.find((o) => o.key === 'back');
    const morph = F && B && p.morphFB !== false, others = morph ? real.filter((o) => o !== F && o !== B) : real;
    const rowF = new Uint8Array(nx), rowB = new Uint8Array(nx);
    for (let j = 0; j < ny; j++) {
      let fs = null, bs = null;
      if (morph) {
        t[1] = (j + 0.5) / ny; t[2] = 0.5;
        for (let i = 0; i < nx; i++) { t[0] = (i + 0.5) / nx; let [u, v] = uvOf(F, t); rowF[i] = sol(F, pix(F, u, v)); [u, v] = uvOf(B, t); rowB[i] = sol(B, pix(B, u, v)); }
        fs = sdf1(rowF, nx); bs = sdf1(rowB, nx);
      }
      for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
        t[0] = (i + 0.5) / nx; t[1] = (j + 0.5) / ny; t[2] = (k + 0.5) / nz;
        let votes = morph ? (crossSection(fs, bs, i, nz <= 1 ? 0 : (nz - 1 - k) / (nz - 1)) ? 2 : 0) : 0;
        for (const o of others) { const [u, v] = uvOf(o, t); votes += sol(o, pix(o, u, v)); }
        if (votes >= need) occ[id(i, j, k)] = 1;
      }
    }
    // punch a hole only where two views both show one (drawn gaps inside a solid outline)
    if (p.repair !== false) for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const q = id(i, j, k); if (!occ[q]) continue;
      t[0] = (i + 0.5) / nx; t[1] = (j + 0.5) / ny; t[2] = (k + 0.5) / nz;
      let holes = 0;
      for (const o of real) { const [u, v] = uvOf(o, t), pi = pix(o, u, v); if (o.v.solid[pi] && !o.v.cmask[pi]) holes++; }
      if (holes >= 2) occ[q] = 0;
    }
    shapeRows(occ, [nx, ny, nz], real, p);
    carved = carveDepth(occ, [nx, ny, nz], real, p);
    // colour: each view paints the first voxel its ray hits (that face points at the camera)
    const dims = [nx, ny, nz], ijk = [0, 0, 0];
    const painters = all.some((o) => !o.v.shapeOnly) ? all.filter((o) => !o.v.shapeOnly) : all;
    for (const o of painters) {
      const a = o.aD, b = (a + 1) % 3, c = (a + 2) % 3, f = a * 2 + (o.sD < 0 ? 0 : 1); // face normal = -d
      for (let ib = 0; ib < dims[b]; ib++) for (let ic = 0; ic < dims[c]; ic++) {
        for (let s = 0; s < dims[a]; s++) {
          ijk[a] = o.sD > 0 ? s : dims[a] - 1 - s; ijk[b] = ib; ijk[c] = ic;
          const q = id(ijk[0], ijk[1], ijk[2]); if (!occ[q]) continue;
          t[0] = (ijk[0] + 0.5) / nx; t[1] = (ijk[1] + 0.5) / ny; t[2] = (ijk[2] + 0.5) / nz;
          const [u, v] = uvOf(o, t), pi = pix(o, u, v);
          if (o.v.mask[pi] && !(o.ghost && face.has(q * 6 + f))) face.set(q * 6 + f, packAt(o, pi) | (o.ghost ? 0x1000000 : 0));
          break;
        }
      }
    }
    // voxel colour = best visible face (front, back, left, right, top, bottom), then flood-fill the rest
    const pri = [4, 5, 1, 0, 2, 3], queue = [];
    for (let q = 0; q < N; q++) if (occ[q]) {
      let best = -1;
      for (const f of pri) { const c = face.get(q * 6 + f); if (c !== undefined && (best < 0 || ((best >> 24) & 1 && !((c >> 24) & 1)))) best = c; }
      if (best >= 0) { col[q] = best & 0xffffff; queue.push(q); occ[q] = 2; }
    }
    for (const [key, c] of face) face.set(key, c & 0xffffff);
    for (let h = 0; h < queue.length; h++) {
      const q = queue[h], i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / (nx * ny));
      for (const [di, dj, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const a = i + di, b = j + dj, c = k + dk; if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
        const r = id(a, b, c); if (occ[r] === 1) { occ[r] = 2; col[r] = col[q]; queue.push(r); }
      }
    }
    for (let q = 0; q < N; q++) if (occ[q]) { if (occ[q] === 1) col[q] = 0x999999; occ[q] = 1; }
  }
  let count = 0; for (let q = 0; q < N; q++) count += occ[q];
  if (!count) throw new Error('The views do not overlap. Check that each image shows the same object, cropped to it, and the right side.');
  const vox = { dims: [nx, ny, nz], occ, col, face, size: p.size / ny };
  vox.check = keptCheck(vox, real); if (carved) vox.carved = carved;
  return vox;
}

export function cloneVox(v) { return { ...v, occ: v.occ.slice(), col: v.col.slice(), face: new Map(v.face) }; }

/**
 * Apply editor ops to a copy of the base model. Edits use BASE grid coordinates; adding outside the
 * base grid grows it (o = how far the new grid starts before the base one, per axis, always <= 0).
 */
export function applyEdits(base, edits) {
  const bd = base.dims, lo = [0, 0, 0], hi = [bd[0] - 1, bd[1] - 1, bd[2] - 1];
  for (const e of edits) if (e.op === 'add') { const c = [e.i, e.j, e.k]; for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], c[a]); hi[a] = Math.max(hi[a], c[a]); } }
  lo[1] = 0;
  const dims = [hi[0] - lo[0] + 1, hi[1] - lo[1] + 1, hi[2] - lo[2] + 1];
  let vox;
  if (dims.every((d, a) => d === bd[a])) vox = { ...cloneVox(base), o: [0, 0, 0], baseDims: bd };
  else {
    const [nx, ny] = dims, N = dims[0] * dims[1] * dims[2], occ = new Uint8Array(N), col = new Uint32Array(N), face = new Map();
    const remap = (q) => { const i = q % bd[0], j = Math.floor(q / bd[0]) % bd[1], k = Math.floor(q / (bd[0] * bd[1])); return (i - lo[0]) + nx * ((j - lo[1]) + ny * (k - lo[2])); };
    for (let q = 0; q < base.occ.length; q++) if (base.occ[q]) { const r = remap(q); occ[r] = 1; col[r] = base.col[q]; }
    for (const [key, c] of base.face) face.set(remap(Math.floor(key / 6)) * 6 + (key % 6), c);
    vox = { ...base, dims, occ, col, face, o: lo.slice(), baseDims: bd };
  }
  const [nx, ny, nz] = vox.dims;
  for (const e of edits) {
    const i = e.i - vox.o[0], j = e.j - vox.o[1], k = e.k - vox.o[2];
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
    const q = i + nx * (j + ny * k);
    if (e.op === 'erase') vox.occ[q] = 0; else { vox.occ[q] = 1; vox.col[q] = e.c; }
    for (let f = 0; f < 6; f++) vox.face.delete(q * 6 + f);
  }
  return vox;
}
/** Read a cell given in base coordinates. */
export function voxAt(vox, i, j, k) {
  const a = i - vox.o[0], b = j - vox.o[1], c = k - vox.o[2], [nx, ny, nz] = vox.dims;
  if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) return null;
  const q = a + nx * (b + ny * c); return vox.occ[q] ? vox.col[q] : null;
}
/** World-space origin of base cell (0,0,0): the base grid stays centred on X/Z whatever the edits do. */
export const voxOrigin = (vox) => { const s = vox.size, bd = vox.baseDims || vox.dims; return [-bd[0] * s / 2, 0, -bd[2] * s / 2]; };

/**
 * Split a voxel model at a height into a base and a top part (a turret, a rotor). `at` is the split height as a
 * share of the base grid's height. The top part is the biggest piece above the line (26-connected), plus any other
 * piece above the line at least a fifth its size; smaller pieces above the line stay with the base. Both parts keep
 * the full grid, so they mesh in place. The base's newly exposed deck (hidden under the top part in every view)
 * takes the colour of the nearest visible deck on the same layer. Returns null when nothing is above the line.
 * pivot: base-cell coordinates [x, y, z] of the centre of the top part's lowest layer, at its underside: where a
 * turret ring or a rotor mast meets the base.
 */
export function splitVox(vox, at) {
  const [nx, ny, nz] = vox.dims, N = nx * ny * nz, NP = nx * nz, occ = vox.occ;
  const bd = vox.baseDims || vox.dims, o = vox.o || [0, 0, 0];
  const cut = Math.max(1, Math.min(ny - 1, Math.round(at * bd[1]) - o[1]));
  const lab = new Int32Array(N), sizes = [0], queue = new Int32Array(N);
  for (let q0 = 0; q0 < N; q0++) {
    if (!occ[q0] || lab[q0] || Math.floor(q0 / nx) % ny < cut) continue;
    const L = sizes.length; let head = 0, tail = 0; queue[tail++] = q0; lab[q0] = L;
    while (head < tail) {
      const q = queue[head++], i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / NP);
      for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, c = k + dk;
        if (a < 0 || c < 0 || a >= nx || c >= nz || b < cut || b >= ny) continue;
        const r = a + nx * (b + ny * c); if (occ[r] && !lab[r]) { lab[r] = L; queue[tail++] = r; }
      }
    }
    sizes.push(tail);
  }
  let big = 0; for (const n of sizes) if (n > big) big = n;
  if (!big) return null;
  const keep = sizes.map((n) => n >= big * 0.2 && n > 0);
  const topOcc = new Uint8Array(N), baseOcc = occ.slice(); let nTop = 0, jl = ny;
  for (let q = 0; q < N; q++) if (lab[q] && keep[lab[q]]) { topOcc[q] = 1; baseOcc[q] = 0; nTop++; jl = Math.min(jl, Math.floor(q / nx) % ny); }
  // pieces left below the line that hang off the top part (a gun barrel dipping under the line) go with it: any base
  // piece other than the biggest one that touches the top part
  const blab = new Int32Array(N), bsizes = [0], touch = [false];
  for (let q0 = 0; q0 < N; q0++) {
    if (!baseOcc[q0] || blab[q0]) continue;
    const L = bsizes.length; let head = 0, tail = 0, t = false; queue[tail++] = q0; blab[q0] = L;
    while (head < tail) {
      const q = queue[head++], i = q % nx, j = Math.floor(q / nx) % ny, k = Math.floor(q / NP);
      for (let dk = -1; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj, c = k + dk;
        if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
        const r = a + nx * (b + ny * c);
        if (topOcc[r]) t = true; else if (baseOcc[r] && !blab[r]) { blab[r] = L; queue[tail++] = r; }
      }
    }
    bsizes.push(tail); touch.push(t);
  }
  let bmain = 0; for (let L = 1; L < bsizes.length; L++) if (bsizes[L] > bsizes[bmain]) bmain = L;
  for (let q = 0; q < N; q++) if (blab[q] && blab[q] !== bmain && touch[blab[q]]) { baseOcc[q] = 0; topOcc[q] = 1; nTop++; }
  let nBase = 0; for (let q = 0; q < N; q++) nBase += baseOcc[q];
  if (!nTop || !nBase) return null;
  // pivot: centre of the top part's lowest layer
  let si = 0, sk = 0, sn = 0;
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) if (topOcc[i + nx * (jl + ny * k)]) { si += i + 0.5; sk += k + 0.5; sn++; }
  const pivot = [si / sn + o[0], jl + o[1], sk / sn + o[2]];
  // base deck: re-colour the top faces the top part used to cover, from the visible deck on the same layer
  const col = vox.col.slice(), face = new Map(vox.face), TOP = 2;
  const above = (i, j, k) => (j + 1 < ny ? i + nx * (j + 1 + ny * k) : -1);
  for (let j = 0; j < ny - 1; j++) {
    const cnum = new Int32Array(NP).fill(-1), lay = [];
    let targets = 0;
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
      const q = i + nx * (j + ny * k); if (!baseOcc[q]) continue;
      const u = above(i, j, k);
      if (topOcc[u]) { targets++; continue; }
      if (!occ[u]) { const c = vox.face.get(q * 6 + TOP); cnum[i + nx * k] = c !== undefined ? c : col[q]; lay.push(i + nx * k); }
    }
    if (!targets || !lay.length) continue;
    for (let h = 0; h < lay.length; h++) {
      const p = lay[h], i = p % nx, k = (p - i) / nx;
      for (const [a, c] of [[i + 1, k], [i - 1, k], [i, k + 1], [i, k - 1]]) {
        if (a < 0 || c < 0 || a >= nx || c >= nz) continue;
        const r = a + nx * c, q = a + nx * (j + ny * c);
        if (cnum[r] >= 0 || !baseOcc[q] || !topOcc[above(a, j, c)]) continue;
        cnum[r] = cnum[p]; col[q] = cnum[p]; face.set(q * 6 + TOP, cnum[p]); lay.push(r);
      }
    }
  }
  return { base: { ...vox, occ: baseOcc, col, face }, top: { ...vox, occ: topOcc }, pivot, cut: cut + o[1], counts: [nBase, nTop] };
}

/**
 * Greedy mesh: merges coplanar faces of identical colour (and identical ambient occlusion) into rectangles.
 * Ambient occlusion ported from fenomas/noa (MIT, src/lib/terrainMesher.js packAOMask / decideTriDir):
 * each face corner gets a level from its three neighbours on the open side: 1 flat, 2 beside one wall,
 * 3 in a corner, 0 an exposed outer edge ("reverse" AO). Levels scale the vertex colour by noa's multipliers
 * [1.0, 0.93, 0.8, 0.5], blended toward 1 by `ao` (0..1). Quads only merge when their AO matches, and each quad
 * is split along the diagonal noa picks so the shading interpolates evenly. Colours are linear; baseColor has no AO.
 */
const AO_MULT = [1.0, 0.93, 0.8, 0.5];
const BLACK = 0x0c0c0c; // black underside
export function meshVoxels(vox, ao = 0, blackBottom = false) {
  const { dims, occ, col, face, size: s } = vox, [nx, ny, nz] = dims;
  const id = (i, j, k) => i + nx * (j + ny * k);
  const O = voxOrigin(vox), o = vox.o || [0, 0, 0], off = [O[0] + o[0] * s, o[1] * s, O[2] + o[2] * s];
  const pos = [], nor = [], colr = [], base = [], idx = [];
  const lin = (c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  const ijk = [0, 0, 0], nb = [0, 0, 0], tmp = [0, 0, 0];
  const solidAt = (a, b, c, qa, qb, qc) => {
    tmp[a] = qa; tmp[b] = qb; tmp[c] = qc;
    return tmp[0] >= 0 && tmp[1] >= 0 && tmp[2] >= 0 && tmp[0] < nx && tmp[1] < ny && tmp[2] < nz && occ[id(tmp[0], tmp[1], tmp[2])] ? 1 : 0;
  };
  // noa packAOMask: ipos = the open layer the face looks into, ineg = the voxel's own layer; j/k = b/c
  const packAO = (a, b, c, ipos, ineg, j, k) => {
    const S = (l, jj, kk) => solidAt(a, b, c, l, jj, kk);
    let A = 1, B = 1, D = 1, C = 1;
    if (S(ipos, j + 1, k)) { ++D; ++C; }
    if (S(ipos, j - 1, k)) { ++A; ++B; }
    if (S(ipos, j, k + 1)) { ++B; ++C; }
    if (S(ipos, j, k - 1)) { ++A; ++D; }
    const rev = (L, dj, dk) => {
      if (L !== 1) return L;
      if (S(ipos, j + dj, k + dk)) return 2;
      return !S(ineg, j, k + dk) || !S(ineg, j + dj, k) || !S(ineg, j + dj, k + dk) ? 0 : 1;
    };
    C = rev(C, 1, 1); D = rev(D, 1, -1); B = rev(B, -1, 1); A = rev(A, -1, -1);
    return (C << 6) | (D << 4) | (B << 2) | A;
  };
  const triDir = (A, B, C, D) => (A === C ? (D === B ? D === 2 : true) : D === B ? false : A + C > D + B);
  const mult = (L) => 1 - (1 - AO_MULT[L]) * ao;
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, c = (a + 2) % 3, na = dims[a], NB = dims[b], NC = dims[c];
    const plane = new Int32Array(NB * NC), aom = new Uint8Array(NB * NC);
    for (const sgn of [1, -1]) {
      const f = a * 2 + (sgn > 0 ? 0 : 1);
      for (let q = 0; q < na; q++) {
        plane.fill(0);
        for (let ic = 0; ic < NC; ic++) for (let ib = 0; ib < NB; ib++) {
          ijk[a] = q; ijk[b] = ib; ijk[c] = ic;
          const v = id(ijk[0], ijk[1], ijk[2]); if (!occ[v]) continue;
          nb[a] = q + sgn; nb[b] = ib; nb[c] = ic;
          if (nb[a] >= 0 && nb[a] < na && occ[id(nb[0], nb[1], nb[2])]) continue;
          const fc = face.get(v * 6 + f);
          plane[ib + NB * ic] = (blackBottom && a === 1 && sgn < 0 ? BLACK : fc !== undefined ? fc : col[v]) + 1;
          aom[ib + NB * ic] = ao > 0 ? packAO(a, b, c, q + sgn, q, ib, ic) : 0;
        }
        for (let ic = 0; ic < NC; ic++) for (let ib = 0; ib < NB;) {
          const cell = ib + NB * ic, val = plane[cell]; if (!val) { ib++; continue; }
          const am = aom[cell], same = (n) => plane[n] === val && aom[n] === am;
          let w = 1; while (ib + w < NB && same(ib + w + NB * ic)) w++;
          let h = 1;
          grow: while (ic + h < NC) { for (let x = 0; x < w; x++) if (!same(ib + x + NB * (ic + h))) break grow; h++; }
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) plane[ib + x + NB * (ic + y)] = 0;
          const pa = (q + (sgn > 0 ? 1 : 0)) * s, v0 = pos.length / 3;
          const corner = (db, dc) => { const P = [0, 0, 0]; P[a] = pa; P[b] = (ib + db) * s; P[c] = (ic + dc) * s; pos.push(P[0] + off[0], P[1] + off[1], P[2] + off[2]); };
          // b x c = a (cyclic), so (0,0)->(w,0)->(w,h)->(0,h) is CCW seen from +a. AO corners: A(0,0) D(w,0) C(w,h) B(0,h)
          corner(0, 0); corner(w, 0); corner(w, h); corner(0, h);
          const rgb = val - 1, r = lin((rgb >> 16) & 255), g = lin((rgb >> 8) & 255), bl = lin(rgb & 255);
          const A = am & 3, B = (am >> 2) & 3, D = (am >> 4) & 3, C = (am >> 6) & 3;
          const n = [0, 0, 0]; n[a] = sgn;
          for (const L of ao > 0 ? [A, D, C, B] : [1, 1, 1, 1]) { const m = ao > 0 ? mult(L) : 1; nor.push(...n); colr.push(r * m, g * m, bl * m); base.push(r, g, bl); }
          const diagAC = ao > 0 ? triDir(A, B, C, D) : true;
          const t = diagAC ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0];
          if (sgn > 0) idx.push(v0 + t[0], v0 + t[1], v0 + t[2], v0 + t[3], v0 + t[4], v0 + t[5]);
          else idx.push(v0 + t[0], v0 + t[2], v0 + t[1], v0 + t[3], v0 + t[5], v0 + t[4]);
          ib += w;
        }
      }
    }
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), color: new Float32Array(colr), baseColor: new Float32Array(base), index: new Uint32Array(idx), flat: true };
}

export function voxStats(vox) {
  let n = 0; const pal = new Set();
  for (let q = 0; q < vox.occ.length; q++) if (vox.occ[q]) { n++; pal.add(vox.col[q]); }
  return { voxels: n, colors: pal.size };
}

// =====================================================================================
// shared: colour a smooth mesh by projecting the views (with occlusion), optional decimation
// =====================================================================================
function vertexNormals(P, I) {
  const N = new Float32Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const q of [a, b, c]) { N[q] += nx; N[q + 1] += ny; N[q + 2] += nz; }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
  return N;
}
const toLinear = (a) => { for (let i = 0; i < a.length; i++) { const x = a[i]; a[i] = x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); } return a; };
function sampleRGB(o, u, v, crisp, out) {
  if (crisp) { const i = pix(o, u, v); out[0] = o.v.rgb[i * 3]; out[1] = o.v.rgb[i * 3 + 1]; out[2] = o.v.rgb[i * 3 + 2]; }
  else for (let c = 0; c < 3; c++) out[c] = bil(o, o.v.rgb, u, v, 3, c);
  return out;
}
/**
 * Per-corner normals with a crease angle: a corner averages only the neighbouring faces within ~40° of its own
 * face, so curved surfaces shade smoothly while a 12-triangle box keeps hard edges. Returns Float32Array(idx.length*3).
 */
function creaseNormals(pos, idx, creaseDeg = 40) {
  const nf = idx.length / 3, nv = pos.length / 3, fn = new Float32Array(nf * 3), cosT = Math.cos((creaseDeg * Math.PI) / 180);
  const vf = Array.from({ length: nv }, () => []);
  for (let f = 0; f < nf; f++) {
    const a = idx[f * 3] * 3, b = idx[f * 3 + 1] * 3, c = idx[f * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    fn[f * 3] = uy * wz - uz * wy; fn[f * 3 + 1] = uz * wx - ux * wz; fn[f * 3 + 2] = ux * wy - uy * wx; // area-weighted
    for (let k = 0; k < 3; k++) vf[idx[f * 3 + k]].push(f);
  }
  const out = new Float32Array(idx.length * 3);
  for (let f = 0; f < nf; f++) {
    const l0 = Math.hypot(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]) || 1;
    for (let k = 0; k < 3; k++) {
      let x = 0, y = 0, z = 0;
      for (const g of vf[idx[f * 3 + k]]) {
        const l = Math.hypot(fn[g * 3], fn[g * 3 + 1], fn[g * 3 + 2]) || 1;
        if ((fn[f * 3] * fn[g * 3] + fn[f * 3 + 1] * fn[g * 3 + 1] + fn[f * 3 + 2] * fn[g * 3 + 2]) / (l0 * l) < cosT) continue;
        x += fn[g * 3]; y += fn[g * 3 + 1]; z += fn[g * 3 + 2];
      }
      const l = Math.hypot(x, y, z) || 1, o = (f * 3 + k) * 3;
      out[o] = x / l; out[o + 1] = y / l; out[o + 2] = z / l;
    }
  }
  return out;
}
const nkey = (n, o) => `${Math.round(n[o] * 500)},${Math.round(n[o + 1] * 500)},${Math.round(n[o + 2] * 500)}`;

/**
 * Smooth-mode texture: decimate FIRST, then give every triangle the one view that sees it best (most head-on,
 * not hidden behind other geometry, real views before mirrored ones) and project its corners into that view's tile
 * of an atlas. The texture is the original pixels, so the triangle limit no longer blurs the colours.
 */
function projectAtlas(m, all, hits, geo, p) {
  const { X, H, Z, dims, origin, h } = geo;
  let pos = m.position, idx = m.index;
  if (p.maxTris && idx.length / 3 > p.maxTris) { const d = decimate(pos, idx, p.maxTris); pos = d.position; idx = d.index; }
  const pad = 2, MAXW = 2048, tiles = []; let x = 0, y = 0, rowH = 0;
  for (const o of all) {
    const w = o.v.w + 2 * pad, hh = o.v.h + 2 * pad;
    if (x + w > MAXW && x > 0) { x = 0; y += rowH; rowH = 0; }
    tiles.push({ x, y }); x += w; rowH = Math.max(rowH, hh);
  }
  const AW = Math.max(...all.map((o, i) => tiles[i].x + o.v.w + 2 * pad)), AH = y + rowH + 4, rgba = new Uint8ClampedArray(AW * AH * 4);
  for (let yy = AH - 4; yy < AH; yy++) for (let xx = 0; xx < 4; xx++) { const d = (yy * AW + xx) * 4; rgba[d] = rgba[d + 1] = rgba[d + 2] = 12; rgba[d + 3] = 255; } // black-underside tile
  all.forEach((o, i) => {
    const T = tiles[i], w = o.v.w, hh = o.v.h;
    for (let yy = -pad; yy < hh + pad; yy++) for (let xx = -pad; xx < w + pad; xx++) {
      const sx = Math.min(w - 1, Math.max(0, xx)), sy = Math.min(hh - 1, Math.max(0, yy)), s3 = (sy * w + sx) * 3, d = ((T.y + pad + yy) * AW + T.x + pad + xx) * 4;
      rgba[d] = o.v.rgb[s3] * 255; rgba[d + 1] = o.v.rgb[s3 + 1] * 255; rgba[d + 2] = o.v.rgb[s3 + 2] * 255; rgba[d + 3] = 255;
    }
  });
  const CN = creaseNormals(pos, idx), t = [0, 0, 0], tc = [0, 0, 0], cen = [0, 0, 0], anyPainter = all.some((o) => !o.v.shapeOnly);
  const norm = (out, px, py, pz) => { out[0] = (px + X / 2) / X; out[1] = py / H; out[2] = (pz + Z / 2) / Z; return out; };
  const remap = new Map(), P = [], N = [], UV = [], I = [];
  for (let tr = 0; tr < idx.length; tr += 3) {
    const a = idx[tr] * 3, b = idx[tr + 1] * 3, c = idx[tr + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    let fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
    for (let k = 0; k < 3; k++) cen[k] = (pos[a + k] + pos[b + k] + pos[c + k]) / 3;
    norm(tc, cen[0], cen[1], cen[2]);
    let best = -1, bs = -Infinity, fb = 0, fbs = -Infinity;
    for (let oi = 0; oi < all.length; oi++) {
      const o = all[oi]; if (o.v.shapeOnly && anyPainter) continue;
      const facing = -(fx * o.d[0] + fy * o.d[1] + fz * o.d[2]);
      if (facing > fbs) { fbs = facing; fb = oi; }
      if (facing <= 0.05) continue;
      const Hh = hits[oi], ib = Math.min(Hh.nb - 1, Math.max(0, Math.round((cen[Hh.b] - origin[Hh.b]) / h))), ic = Math.min(Hh.nc - 1, Math.max(0, Math.round((cen[Hh.c] - origin[Hh.c]) / h)));
      if (depthOf(o, tc) * dims[o.aD] > Hh.first[ib + Hh.nb * ic] + 2.5 * h) continue;
      const sc = facing * (o.ghost ? 0.6 : 1);
      if (sc > bs) { bs = sc; best = oi; }
    }
    if (best < 0) best = fb;
    if (p.blackBottom && fy < -0.6) { // underside: map to the black tile
      for (let e = 0; e < 3; e++) {
        const vi = idx[tr + e], co = (tr + e) * 3, key = `${vi}|K|${nkey(CN, co)}`; let ni = remap.get(key);
        if (ni === undefined) { ni = P.length / 3; remap.set(key, ni); P.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]); N.push(CN[co], CN[co + 1], CN[co + 2]); UV.push(2 / AW, 2 / AH); }
        I.push(ni);
      }
      continue;
    }
    const o = all[best], T = tiles[best];
    for (let e = 0; e < 3; e++) {
      const vi = idx[tr + e], co = (tr + e) * 3, key = `${vi}|${best}|${nkey(CN, co)}`; let ni = remap.get(key);
      if (ni === undefined) {
        ni = P.length / 3; remap.set(key, ni);
        P.push(pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]); N.push(CN[co], CN[co + 1], CN[co + 2]);
        const [u, v] = uvOf(o, norm(t, pos[vi * 3], pos[vi * 3 + 1], pos[vi * 3 + 2]));
        const cu = Math.min(1, Math.max(0, u)), cv = Math.min(1, Math.max(0, v));
        UV.push((T.x + pad + cu * o.v.w) / AW, 1 - (T.y + pad + (1 - cv) * o.v.h) / AH);
      }
      I.push(ni);
    }
  }
  return { position: new Float32Array(P), normal: new Float32Array(N), uv: new Float32Array(UV), index: new Uint32Array(I), texture: { w: AW, h: AH, rgba }, nearest: p.crisp, flat: false };
}

function finishSmooth(m, p) {
  let { position, index, color } = m;
  if (p.maxTris && index.length / 3 > p.maxTris) {
    const d = decimate(position, index, p.maxTris);
    color = transferAttribute(position, color, 3, d.position); position = d.position; index = d.index;
  }
  return { position, index, color, flat: false };
}

// =====================================================================================
// INFLATE (1-2 views) — ported from Sculpt & Props Foundry (js/sculpt.js buildMaps/buildSculpt):
// pseudo-depth from brightness (or a height map) + an inflation dome from the distance to the silhouette edge,
// blurred, meshed as a closed solid; the images are applied as a planar-projected texture (front | back atlas).
// =====================================================================================
function boxBlur(a, w, h, r, passes = 2) {
  if (r < 1) return a;
  let src = Float32Array.from(a); const tmp = new Float32Array(a.length);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) { let s = 0, n = 0; for (let x = -r; x < w + r; x++) { if (x + r < w) { s += src[y * w + Math.min(w - 1, x + r)]; n++; } if (x - r - 1 >= 0) { s -= src[y * w + x - r - 1]; n--; } if (x >= 0 && x < w) tmp[y * w + x] = s / n; } }
    for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let y = -r; y < h + r; y++) { if (y + r < h) { s += tmp[Math.min(h - 1, y + r) * w + x]; n++; } if (y - r - 1 >= 0) { s -= tmp[(y - r - 1) * w + x]; n--; } if (y >= 0 && y < h) src[y * w + x] = s / n; } }
  }
  return src;
}
/** Foundry front map for one view, in metres: D * lumaWeight * depthScale + dome * inflate, blurred. */
function frontMap(o, p, W) {
  const { w, h, mask } = o.v, n = w * h;
  const ai = !o.v.height && p.aiDepth !== false ? o.v.depth : null; // estimated depth stands in for a height map
  const D = Float32Array.from(o.v.height || ai || o.v.lum);
  if (p.invert && !ai) for (let i = 0; i < n; i++) D[i] = 1 - D[i];
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) if (mask[i]) { if (D[i] < lo) lo = D[i]; if (D[i] > hi) hi = D[i]; }
  if (!(hi > lo)) { lo = 0; hi = 1; }
  const lumW = o.v.height ? 1 : ai ? Math.max(1, p.lumaWeight * 2.5) : p.lumaWeight, dS = p.depthScale * W, inf = p.inflate * W;
  let f = new Float32Array(n);
  for (let i = 0; i < n; i++) f[i] = Math.max(0, Math.min(1, (D[i] - lo) / (hi - lo))) * lumW * dS + o.v.dome[i] * inf;
  f = boxBlur(f, w, h, Math.round(p.blur), 2);
  let fmax = 0; for (let i = 0; i < n; i++) if (f[i] > fmax) fmax = f[i];
  return { f, fmax, maskS: boxBlur(Float32Array.from(mask), w, h, 1, 1) };
}
/** Atlas: left half = what the front sees, right half = what the back sees (back image, or the front seen through). */
function inflateAtlas(F, B, at) {
  const w = F.v.w, h = F.v.h, pad = 2, AW = 2 * w + 3 * pad, AH = h + 2 * pad, rgba = new Uint8ClampedArray(AW * AH * 4);
  const put = (x, y, r, g, b) => { const i = (y * AW + x) * 4; rgba[i] = r * 255; rgba[i + 1] = g * 255; rgba[i + 2] = b * 255; rgba[i + 3] = 255; };
  const rgb = [0, 0, 0];
  for (let y = -pad; y < h + pad; y++) for (let x = -pad; x < w + pad; x++) {
    const U = Math.min(1, Math.max(0, (x + 0.5) / w)), V = Math.min(1, Math.max(0, 1 - (y + 0.5) / h));
    let [u, v] = at(F, U, V); sampleRGB(F, u, v, true, rgb); put(pad + x + pad, y + pad, ...rgb);
    const BB = B || F; [u, v] = at(BB, U, V); sampleRGB(BB, u, v, true, rgb); put(2 * pad + w + x + pad, y + pad, ...rgb);
  }
  return { w: AW, h: AH, rgba, uv: (side, U, V) => [((side ? 2 * pad + w : pad) + U * w) / AW, (pad + V * h) / AH] };
}
export function buildInflate(views, p) {
  const { real } = viewList(views);
  applyProfile(real, p);
  const F = real.find((o) => o.key === 'front') || real[0], B = real.find((o) => o.key === 'back' && o !== F);
  if (!F) throw new Error('Add a front image');
  const H = p.size, W = H * F.v.aspect, t = [0, 0, 0];
  const at = (o, u, v) => { t[0] = u; t[1] = v; t[2] = 0.5; return uvOf(o, t); };
  const mF = frontMap(F, p, W), mB = B ? frontMap(B, p, W) : null;
  const sampF = (arr) => (U, V) => { const [u, v] = at(F, U, V); return bil(F, arr, u, v); };
  const sampB = (arr) => (U, V) => { const [u, v] = at(B, U, V); return bil(B, arr, u, v); };
  const fF = sampF(mF.f), maskF = sampF(mF.maskS);
  const fB = B ? sampB(mB.f) : fF, maskB = B ? sampB(mB.maskS) : null;
  const mask = maskB ? (p.fusion >= 0.99 ? (u, v) => Math.min(maskF(u, v), maskB(u, v)) : (u, v) => Math.max(maskF(u, v), maskB(u, v))) : maskF;
  const thick = p.plate * W, minT = Math.max(0.0033 * W, thick * 0.25);
  let m, midZ;
  if (p.shape === 'relief') {
    midZ = (u, v) => (fF(u, v) * maskF(u, v) - thick) / 2;
    const long = Math.round(p.smoothRes * 1.2), gw = F.v.aspect >= 1 ? long : Math.max(4, Math.round(long * F.v.aspect)), gh = F.v.aspect >= 1 ? Math.max(4, Math.round(long / F.v.aspect)) : long;
    const hs = new Float32Array(gw * gh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) { const U = i / (gw - 1), V = j / (gh - 1); hs[j * gw + i] = fF(U, V) * maskF(U, V); }
    m = heightfieldSolid(hs, gw, gh, W, H, thick);
  } else {
    const front = (u, v) => Math.max(minT, fF(u, v));
    const back = p.shape === 'cutout' ? () => -thick : (u, v) => -Math.max(minT, fB(u, v) * p.backRatio);
    midZ = (u, v) => (front(u, v) + back(u, v)) / 2;
    const zMin = p.shape === 'cutout' ? -thick : -(B ? mB.fmax : mF.fmax) * p.backRatio - minT;
    const g = fieldFromMaps({ width: W, height: H, zMin, zMax: Math.max(mF.fmax, minT), res: p.smoothRes, front, back, mask });
    m = surfaceNets(g, 0.5);
    if (!m.index.length) throw new Error('Nothing to inflate: the image has no opaque pixels after masking');
    if (p.smooth > 0) m.position = taubin(m.position, m.index, p.smooth);
    if (p.maxTris && m.index.length / 3 > p.maxTris) m = decimate(m.position, m.index, p.maxTris);
  }
  // texture: split vertices shared by front- and back-facing triangles so each side maps into its own half of the atlas
  const P = m.position, I = m.index, CN = creaseNormals(P, I), atlas = inflateAtlas(F, B, at);
  const remap = new Map(), pos = [], nor = [], uv = [], idx = [];
  for (let tr = 0; tr < I.length; tr += 3) {
    const a = I[tr] * 3, b = I[tr + 1] * 3, c = I[tr + 2] * 3;
    // which half of the atlas: is the triangle in front of or behind the shape's mid-surface? (decimation can fold
    // triangles, which flips their normals, so the normal alone put patches of the back image on the front)
    const cx = (P[a] + P[b] + P[c]) / 3, cy = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const side = cz >= midZ(Math.min(1, Math.max(0, (cx + W / 2) / W)), Math.min(1, Math.max(0, (cy + H / 2) / H))) ? 0 : 1;
    for (let e = 0; e < 3; e++) {
      const v = I[tr + e], co = (tr + e) * 3, key = `${v}|${side}|${nkey(CN, co)}`; let ni = remap.get(key);
      if (ni === undefined) {
        ni = pos.length / 3; remap.set(key, ni);
        const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
        pos.push(x, y + H / 2, z); nor.push(CN[co], CN[co + 1], CN[co + 2]);
        uv.push(...atlas.uv(side, Math.min(1, Math.max(0, (x + W / 2) / W)), Math.min(1, Math.max(0, (y + H / 2) / H))));
      }
      idx.push(ni);
    }
  }
  return { position: new Float32Array(pos), normal: new Float32Array(nor), uv: new Float32Array(uv), index: new Uint32Array(idx), texture: { w: atlas.w, h: atlas.h, rgba: atlas.rgba }, nearest: p.crisp, flat: false };
}

// =====================================================================================
// SMOOTH (3+ views): visual hull, each side rounded inward from its own silhouette, colours projected
// =====================================================================================
export function buildSmooth(views0, p) {
  const views = p.groundFit === false ? views0 : fitViews(views0);
  const lists = viewList(views);
  if (p.repair !== false) for (const o of [...lists.real, ...lists.all]) { const r = repairView(o.v); o.v = { ...r, mask: Float32Array.from(r.solid) }; }
  applyProfile(lists.all, p);
  const { real, all } = lists;
  if (real.length < 1) throw new Error('Add a front image');
  const pr = proportions(views), H = p.size, X = H * pr.x, Z = H * (pr.z ?? pr.x * 0.6);
  const dims = [X, H, Z];
  const g = makeGrid([-X / 2, 0, -Z / 2], [X / 2, H, Z / 2], p.smoothRes, 2);
  const [nx, ny, nz] = g.dims, { origin, h } = g;
  const slack = real.length - Math.max(1, Math.ceil(p.fusion * real.length - 1e-6));
  const me = new Float32Array(real.length), t = [0, 0, 0];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    t[0] = (origin[0] + i * h + X / 2) / X; t[1] = (origin[1] + j * h) / H; t[2] = (origin[2] + k * h + Z / 2) / Z;
    let s;
    if (t[0] < 0 || t[0] > 1 || t[1] < 0 || t[1] > 1 || t[2] < 0 || t[2] > 1) s = -1;
    else {
      for (let r = 0; r < real.length; r++) { const o = real[r], [u, v] = uvOf(o, t); me[r] = (bil(o, o.v.mask, u, v) - 0.5) * 4; }
      s = slack ? kthSmallest(me, slack) : Math.min(...me);
      if (s > -1) for (const o of all) {
        const [u, v] = uvOf(o, t), L = dims[o.aD];
        const carve = (1 - bil(o, o.v.dome, u, v)) * p.roundness * L * 0.5;
        s = Math.min(s, (depthOf(o, t) * L - carve) / h);
        if (s <= -1) break;
      }
    }
    g.field[i + nx * (j + ny * k)] = 0.5 + 0.5 * Math.max(-1, Math.min(1, s));
  }
  const m = surfaceNets(g, 0.5);
  if (!m.index.length) throw new Error('The views do not overlap. Check that each image shows the same object, cropped to it, and the right side.');
  if (p.smooth > 0) m.position = taubin(m.position, m.index, p.smooth);
  // colour projection with per-view occlusion (first-hit depth along each view axis)
  const hits = all.map((o) => {
    const a = o.aD, b = (a + 1) % 3, c = (a + 2) % 3, na = g.dims[a], nb = g.dims[b], ncc = g.dims[c];
    const first = new Float32Array(nb * ncc).fill(Infinity), idx = [0, 0, 0];
    for (let ib = 0; ib < nb; ib++) for (let ic = 0; ic < ncc; ic++) for (let s2 = 0; s2 < na; s2++) {
      const ia = o.sD > 0 ? s2 : na - 1 - s2; idx[a] = ia; idx[b] = ib; idx[c] = ic;
      if (g.field[idx[0] + nx * (idx[1] + ny * idx[2])] > 0.5) { const tt = (origin[a] + ia * h + (a === 1 ? 0 : dims[a] / 2)) / dims[a]; first[ib + nb * ic] = (o.sD < 0 ? 1 - tt : tt) * dims[a]; break; }
    }
    return { first, b, c, nb, nc: ncc };
  });
  if (p.smoothColour !== 'vertex') return projectAtlas(m, all, hits, { X, H, Z, dims, origin, h }, p);
  const hasPainter = all.some((o) => !o.v.shapeOnly);
  const P = m.position, Nn = vertexNormals(P, m.index), nV = P.length / 3, color = new Float32Array(nV * 3), rgb = [0, 0, 0];
  for (let vi = 0; vi < nV; vi++) {
    t[0] = (P[vi * 3] + X / 2) / X; t[1] = P[vi * 3 + 1] / H; t[2] = (P[vi * 3 + 2] + Z / 2) / Z;
    let ws = 0, r = 0, gg = 0, bb = 0;
    all.forEach((o, oi) => {
      if (o.v.shapeOnly && hasPainter) return;
      const facing = -(Nn[vi * 3] * o.d[0] + Nn[vi * 3 + 1] * o.d[1] + Nn[vi * 3 + 2] * o.d[2]);
      if (facing <= 0.05) return;
      const Hh = hits[oi], ib = Math.max(0, Math.round((P[vi * 3 + Hh.b] - origin[Hh.b]) / h)), ic = Math.max(0, Math.round((P[vi * 3 + Hh.c] - origin[Hh.c]) / h));
      if (depthOf(o, t) * dims[o.aD] > Hh.first[ib + Hh.nb * ic] + 2.5 * h) return;
      const [u, v] = uvOf(o, t); sampleRGB(o, u, v, p.crisp, rgb);
      const w = Math.pow(facing, 4) * (o.ghost ? 0.25 : 1);
      r += w * rgb[0]; gg += w * rgb[1]; bb += w * rgb[2]; ws += w;
    });
    if (ws > 0) { color[vi * 3] = r / ws; color[vi * 3 + 1] = gg / ws; color[vi * 3 + 2] = bb / ws; } else color.fill(0.6, vi * 3, vi * 3 + 3);
  }
  toLinear(color);
  return finishSmooth({ position: P, index: m.index, color }, p);
}
