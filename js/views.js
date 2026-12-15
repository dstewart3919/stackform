// View geometry, image preparation, sprite-sheet splitting and built-in samples.
// Model space: +Y up, the object's front faces +Z. Each view looks INTO the object along d;
// image right = r, image up = up. A pixel at (u,v) in 0..1 (v up) maps to model axes via r/up.

export const VIEWS = {
  front:  { d: [0, 0, -1], r: [1, 0, 0],  up: [0, 1, 0],  label: 'Front',  hint: 'facing you' },
  back:   { d: [0, 0, 1],  r: [-1, 0, 0], up: [0, 1, 0],  label: 'Back',   hint: 'seen from behind' },
  left:   { d: [1, 0, 0],  r: [0, 0, 1],  up: [0, 1, 0],  label: 'Left',   hint: 'object faces right' },
  top:    { d: [0, -1, 0], r: [1, 0, 0],  up: [0, 0, -1], label: 'Top',    hint: 'front at bottom' },
  bottom: { d: [0, 1, 0],  r: [1, 0, 0],  up: [0, 0, 1],  label: 'Bottom', hint: 'front at top' },
  right:  { d: [-1, 0, 0], r: [0, 0, -1], up: [0, 1, 0],  label: 'Right',  hint: 'object faces left' },
};
// The project's view sets: 1 = front … 6 = all sides.
export const VIEW_SETS = [null, ['front'], ['front', 'back'], ['front', 'back', 'left'], ['front', 'back', 'left', 'top'], ['front', 'back', 'left', 'top', 'bottom'], ['front', 'back', 'left', 'top', 'bottom', 'right']];
// Opposite view and how its image relates when mirrored (used to fill missing sides with colour).
export const OPPOSITE = { front: ['back', 'h'], back: ['front', 'h'], left: ['right', 'h'], right: ['left', 'h'], top: ['bottom', 'v'], bottom: ['top', 'v'] };

export const axisOf = (v) => (v[0] ? 0 : v[1] ? 1 : 2);
export const sgnOf = (v) => v[0] + v[1] + v[2];

/** Upscaled pixel art (each art pixel drawn as an f x f block) -> its true pixel size. Returns 1 if not blocky. */
export function detectPixelScale(rgba, w, h) {
  const same = (a, b) => rgba[a * 4] === rgba[b * 4] && rgba[a * 4 + 1] === rgba[b * 4 + 1] && rgba[a * 4 + 2] === rgba[b * 4 + 2] && (rgba[a * 4 + 3] > 127) === (rgba[b * 4 + 3] > 127);
  for (let f = 32; f >= 2; f--) {
    if (w % f || h % f || w / f < 4 || h / f < 4) continue;
    let ok = 0, n = 0;
    for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 97))) for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 89))) { n++; if (same(y * w + x, (y - (y % f)) * w + x - (x % f))) ok++; }
    if (ok / n > 0.985) return f;
  }
  return 1;
}
/** Load any image as raw RGBA: upscaled pixel art is reduced to its real pixels; big images capped at maxRes. */
export function loadRaw(src, maxRes = 512) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  const s0 = Math.min(1, 2048 / Math.max(sw, sh));
  const full = rasterize(src, Math.max(sw, sh) * s0, false);
  const f = s0 === 1 ? detectPixelScale(full.rgba, full.w, full.h) : 1;
  if (f > 1) {
    const w = full.w / f, h = full.h / f, rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set(full.rgba.subarray(((y * f) * full.w + x * f) * 4, ((y * f) * full.w + x * f) * 4 + 4), (y * w + x) * 4);
    return { w, h, rgba, scale: f };
  }
  return Math.max(full.w, full.h) > maxRes ? rasterize(src, maxRes) : full;
}
/** Image/canvas -> raw RGBA at most maxRes on the long side. */
export function rasterize(src, maxRes = 256, smooth = true) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  const s = Math.min(1, maxRes / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * s)), h = Math.max(1, Math.round(sh * s));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = smooth && s < 1; g.drawImage(src, 0, 0, w, h);
  return { w, h, rgba: g.getImageData(0, 0, w, h).data };
}

export function flipRaw(raw, dir) {
  const { w, h, rgba } = raw, o = new Uint8ClampedArray(rgba.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx = dir === 'h' ? w - 1 - x : x, sy = dir === 'v' ? h - 1 - y : y;
    o.set(rgba.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (y * w + x) * 4);
  }
  return { w, h, rgba: o };
}

/** Split a sprite sheet into n equal frames laid out in a row or a column. */
export function splitSheet(raw, n, layout = 'row') {
  const out = [];
  const fw = layout === 'row' ? Math.floor(raw.w / n) : raw.w, fh = layout === 'row' ? raw.h : Math.floor(raw.h / n);
  for (let f = 0; f < n; f++) {
    const ox = layout === 'row' ? f * fw : 0, oy = layout === 'row' ? 0 : f * fh;
    const rgba = new Uint8ClampedArray(fw * fh * 4);
    for (let y = 0; y < fh; y++) rgba.set(raw.rgba.subarray(((oy + y) * raw.w + ox) * 4, ((oy + y) * raw.w + ox + fw) * 4), y * fw * 4);
    out.push({ w: fw, h: fh, rgba });
  }
  return out;
}

export function rawToCanvas(raw) {
  const c = document.createElement('canvas'); c.width = raw.w; c.height = raw.h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(raw.rgba), raw.w, raw.h), 0, 0);
  return c;
}

/** Mask (alpha or keyed background), crop to the silhouette, precompute colour / luma / inflation dome. */
export function prepView(raw0, p, minRes = 0) {
  const raw = upscale(bleed(p.dropOutline ? dropOutline(raw0, p) : raw0), minRes);
  const { w, h, rgba } = raw, n = w * h, mask = new Uint8Array(n);
  if (p.maskMode === 'key') {
    const bg = [0, 0, 0];
    for (const c of [0, w - 1, (h - 1) * w, n - 1]) for (let k = 0; k < 3; k++) bg[k] += rgba[c * 4 + k] / 4;
    const tol = p.keyTol * 441;
    for (let i = 0; i < n; i++) mask[i] = rgba[i * 4 + 3] > 127 && Math.hypot(rgba[i * 4] - bg[0], rgba[i * 4 + 1] - bg[1], rgba[i * 4 + 2] - bg[2]) > tol ? 1 : 0;
  } else for (let i = 0; i < n; i++) mask[i] = rgba[i * 4 + 3] > 127 ? 1 : 0;
  if (raw.f > 1) roundMask(mask, w, h, Math.max(1, Math.round(raw.f * 0.6)));
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, m = new Uint8Array(cw * ch), rgb = new Float32Array(cw * ch * 3), lum = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const s = (y + y0) * w + x + x0, d = y * cw + x;
    m[d] = mask[s];
    for (let k = 0; k < 3; k++) rgb[d * 3 + k] = rgba[s * 4 + k] / 255;
    lum[d] = 0.2126 * rgb[d * 3] + 0.7152 * rgb[d * 3 + 1] + 0.0722 * rgb[d * 3 + 2];
  }
  const dist = distanceTransform(m, cw, ch);
  let dmax = 1; for (let i = 0; i < dist.length; i++) if (dist[i] < 1e8 && dist[i] > dmax) dmax = dist[i];
  const dome = new Float32Array(cw * ch);
  for (let i = 0; i < dome.length; i++) { const t = Math.min(1, dist[i] / dmax); dome[i] = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))); }
  return { w: cw, h: ch, aspect: cw / ch, mask: m, rgb, lum, dome, dmax, box: [x0 / w, y0 / h, cw / w, ch / h] };
}

/** Give transparent pixels the colour of the nearest opaque one, so smoothed edges never sample black. */
function bleed(raw) {
  const { w, h } = raw, rgba = new Uint8ClampedArray(raw.rgba), done = new Uint8Array(w * h), q = [];
  for (let i = 0; i < w * h; i++) if (rgba[i * 4 + 3] > 127) { done[i] = 1; q.push(i); }
  for (let n = 0; n < q.length; n++) {
    const i = q[n], x = i % w, y = (i - x) / w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (j < 0 || done[j]) continue; done[j] = 1; rgba[j * 4] = rgba[i * 4]; rgba[j * 4 + 1] = rgba[i * 4 + 1]; rgba[j * 4 + 2] = rgba[i * 4 + 2]; q.push(j);
    }
  }
  return { ...raw, rgba };
}
/** Recolour the sprite's 1-pixel outline with the colour just inside it (shape unchanged). */
function dropOutline(raw, p) {
  const { w, h } = raw, rgba = new Uint8ClampedArray(raw.rgba), solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && raw.rgba[(y * w + x) * 4 + 3] > 127;
  if (p.maskMode === 'key') return raw;
  const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const edge = (x, y) => solid(x, y) && N.some(([a, b]) => !solid(x + a, y + b));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!edge(x, y)) continue;
    for (const [a, b] of [...N, [1, 1], [-1, -1], [1, -1], [-1, 1]]) if (solid(x + a, y + b) && !edge(x + a, y + b)) { const s = ((y + b) * w + x + a) * 4; rgba[(y * w + x) * 4] = raw.rgba[s]; rgba[(y * w + x) * 4 + 1] = raw.rgba[s + 1]; rgba[(y * w + x) * 4 + 2] = raw.rgba[s + 2]; break; }
  }
  return { ...raw, rgba };
}
/** Nearest-neighbour upscale so tiny sprites give smooth silhouettes (colours stay crisp). */
function upscale(raw, minRes) {
  const f = minRes ? Math.ceil(minRes / Math.max(raw.w, raw.h)) : 1;
  if (f <= 1) return raw;
  const w = raw.w * f, h = raw.h * f, rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (Math.floor(y / f) * raw.w + Math.floor(x / f)) * 4; rgba.set(raw.rgba.subarray(s, s + 4), (y * w + x) * 4); }
  return { w, h, rgba, f };
}
/** Blur + re-threshold a binary mask: rounds off the staircase corners of upscaled pixels. */
function roundMask(mask, w, h, r) {
  const a = new Float32Array(w * h), t = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = mask[i];
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x < w + r; x++) { if (x + r < w) s += a[y * w + Math.max(0, x + r)]; if (x - r - 1 >= 0) s -= a[y * w + x - r - 1]; if (x >= 0) t[y * w + x] = s / (2 * r + 1); } }
    for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y < h + r; y++) { if (y + r < h) s += t[Math.max(0, y + r) * w + x]; if (y - r - 1 >= 0) s -= t[(y - r - 1) * w + x]; if (y >= 0) a[y * w + x] = s / (2 * r + 1); } }
  }
  for (let i = 0; i < a.length; i++) mask[i] = a[i] > 0.5 ? 1 : 0;
}

/** Height map image -> Float32 0..1 aligned to a prepared view (cropped with the same box is not known, so we stretch to the view). */
export function prepHeight(raw, view) {
  const out = new Float32Array(view.w * view.h);
  for (let y = 0; y < view.h; y++) for (let x = 0; x < view.w; x++) {
    const sx = Math.min(raw.w - 1, Math.floor(((x + 0.5) / view.w) * raw.w)), sy = Math.min(raw.h - 1, Math.floor(((y + 0.5) / view.h) * raw.h));
    const i = (sy * raw.w + sx) * 4; out[y * view.w + x] = (raw.rgba[i] + raw.rgba[i + 1] + raw.rgba[i + 2]) / 765;
  }
  return out;
}

/** Greyscale image (white = near) -> a depth field {w, h, data 0..1} aligned with that image. */
export function depthFromRaw(raw) {
  const data = new Float32Array(raw.w * raw.h);
  for (let i = 0; i < data.length; i++) data[i] = raw.rgba[i * 4] / 255;
  return { w: raw.w, h: raw.h, data };
}
export function flipDepth(d, dir) {
  const { w, h } = d, data = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = d.data[(dir === 'v' ? h - 1 - y : y) * w + (dir === 'h' ? w - 1 - x : x)];
  return { w, h, data };
}
/**
 * Estimated depth for the whole source image -> Float32 0..1 (1 = nearest the camera) on a prepared view:
 * cropped with the view's own box, stretched between the 1st and 99.5th percentile inside the cut-out and
 * lightly smoothed, as the statue tool builds its height map.
 */
export function prepDepth(d, view) {
  const { w, h, mask } = view, [bx, by, bw, bh] = view.box || [0, 0, 1, 1], n = w * h;
  let out = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const fx = Math.max(0, Math.min(d.w - 1, (bx + ((x + 0.5) / w) * bw) * d.w - 0.5)), fy = Math.max(0, Math.min(d.h - 1, (by + ((y + 0.5) / h) * bh) * d.h - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(d.w - 1, x0 + 1), y1 = Math.min(d.h - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
    out[y * w + x] = (d.data[y0 * d.w + x0] * (1 - ax) + d.data[y0 * d.w + x1] * ax) * (1 - ay) + (d.data[y1 * d.w + x0] * (1 - ax) + d.data[y1 * d.w + x1] * ax) * ay;
  }
  const vals = []; for (let i = 0; i < n; i++) if (mask[i]) vals.push(out[i]);
  if (!vals.length) return out;
  vals.sort((a, b) => a - b);
  const lo = vals[Math.floor(vals.length * 0.01)], hi = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.995))], span = hi - lo;
  if (!(span > 1e-6)) return null;
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(1, (out[i] - lo) / span));
  // one masked 3x3 smooth, so single-pixel noise cannot become a pit
  const sm = new Float32Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!mask[i]) { sm[i] = out[i]; continue; }
    let s = 0, c = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h || !mask[Y * w + X]) continue; s += out[Y * w + X]; c++; }
    sm[i] = s / c;
  }
  return sm;
}

export function distanceTransform(mask, w, h) {
  const INF = 1e9, d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? INF : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (d[i]) d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414); }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (d[i]) d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414); }
  return d;
}

// ---------------- samples: tiny voxel models rendered to orthographic views, so every view agrees ----------------
const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];

function robot() {
  const N = [14, 20, 9], f = new Map(), put = (x, y, z, c) => f.set(`${x},${y},${z}`, hex(c));
  const box = (x0, x1, y0, y1, z0, z1, c) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) put(x, y, z, typeof c === 'function' ? c(x, y, z) : c); };
  box(3, 5, 0, 4, 3, 6, '#3b4252'); box(8, 10, 0, 4, 3, 6, '#3b4252');
  box(3, 5, 0, 1, 2, 7, '#262c38'); box(8, 10, 0, 1, 2, 7, '#262c38');
  box(2, 11, 5, 11, 2, 7, (x, y, z) => (z === 7 && x >= 4 && x <= 9 && y >= 7 && y <= 10 ? (x >= 6 && x <= 7 && y >= 8 && y <= 9 ? '#e04a4a' : '#f2e3c6') : y === 5 ? '#c96a2b' : '#e8833a'));
  box(3, 10, 6, 11, 1, 1, (x, y) => (y === 7 || y === 9 ? '#1f6f66' : '#2a9d8f'));
  box(0, 1, 6, 11, 3, 6, '#c96a2b'); box(12, 13, 6, 11, 3, 6, '#c96a2b');
  box(0, 1, 4, 5, 3, 6, '#8a94a3'); box(12, 13, 4, 5, 3, 6, '#8a94a3');
  box(3, 10, 12, 17, 2, 7, (x, y, z) => {
    if (z === 7 && y >= 15 && y <= 16 && (x === 4 || x === 5 || x === 8 || x === 9)) return (x === 5 || x === 9) && y === 16 ? '#9be7ff' : '#1d2733';
    if (z === 7 && y === 13 && x >= 5 && x <= 8) return '#1d2733';
    return y === 17 ? '#e6ebf0' : '#cfd6de';
  });
  box(2, 2, 14, 15, 4, 5, '#2a9d8f'); box(11, 11, 14, 15, 4, 5, '#2a9d8f');
  box(6, 7, 18, 18, 4, 5, '#8a94a3'); box(6, 7, 19, 19, 4, 5, '#e04a4a');
  return { N, f };
}

function mushroom() {
  const N = [17, 17, 17], f = new Map(), c = 8;
  for (let x = 0; x < 17; x++) for (let y = 0; y < 17; y++) for (let z = 0; z < 17; z++) {
    const dx = x - c, dz = z - c, r = Math.hypot(dx, dz);
    if (y <= 7 && r <= 3.6) {
      const door = z >= 11 && x >= 7 && x <= 9 && y >= 1 && y <= 4;
      const win = (Math.abs(dx) >= 3 && y === 5 && Math.abs(dz) <= 0.5);
      f.set(`${x},${y},${z}`, hex(door ? (y === 4 ? '#5a3a22' : '#7a4e2d') : win ? '#ffd25e' : y === 0 ? '#d8c9ad' : '#efe4cf'));
    } else if (y >= 8 && y <= 15 && (dx * dx + dz * dz) / 64 + ((y - 8) * (y - 8)) / 56 <= 1) {
      const spot = ((x * 7 + y * 3 + z * 5) % 11 < 2) && y > 9;
      f.set(`${x},${y},${z}`, hex(y === 8 ? '#f3d9b1' : spot ? '#fff6ea' : y >= 14 ? '#e8524f' : '#d63c3c'));
    }
  }
  return { N, f };
}


// Pixel fighter jet: nose toward +Z. Airframe greys, cyan canopy with a highlight, red wing and fin stripes,
// rivet lines, dark radome, intake and nozzle with an afterburner glow at the back.
function jet() {
  const N = [21, 10, 28], f = new Map(), put = (x, y, z, c) => f.set(`${x},${y},${z}`, hex(c));
  const AIR = '#8e99a6', AIR2 = '#7d8894', RIV = '#5b6470', RED = '#d93a3a', DARK = '#2f343b';
  for (let z = 2; z <= 25; z++) for (let x = 9; x <= 11; x++) for (let y = 2; y <= 4; y++) {
    const rivet = (y === 4 || x === 9 || x === 11) && z % 3 === 0 && z > 3 && z < 23 && !(y === 4 && x === 10);
    put(x, y, z, rivet ? RIV : y === 2 ? AIR2 : AIR);
  }
  for (let x = 9; x <= 11; x++) for (let y = 2; y <= 4; y++) { put(x, y, 26, x === 10 && y === 3 ? DARK : '#4a525c'); }
  put(10, 3, 27, DARK); // radome tip
  for (let z = 17; z <= 22; z++) put(10, 5, z, z === 17 ? '#3a4048' : z === 20 ? '#e8fbff' : z === 21 ? '#9be9ff' : '#3fb8e8'); // canopy
  for (let z = 18; z <= 21; z++) { put(9, 5, z, '#2f8fc0'); put(11, 5, z, '#2f8fc0'); }
  for (let z = 13; z <= 18; z++) for (let x = 9; x <= 11; x++) put(x, 1, z, z === 18 ? '#15181c' : DARK); // intake
  for (let z = 7; z <= 16; z++) { // swept wings at y = 3
    const half = Math.round(9 - ((z - 7) * 7) / 9);
    for (let x = 10 - half; x <= 10 + half; x++) {
      if (x >= 9 && x <= 11) continue;
      const d = Math.abs(x - 10), stripe = d === half - 1 || d === half - 2, rivet = (x + z) % 4 === 0 && !stripe;
      put(x, 3, z, stripe && half > 3 ? RED : rivet ? RIV : AIR2);
    }
  }
  for (let z = 2; z <= 5; z++) { // tailplanes
    const half = 6 - (z - 2);
    for (let x = 10 - half; x <= 10 + half; x++) if (x < 9 || x > 11) put(x, 3, z, Math.abs(x - 10) === half ? RED : AIR2);
  }
  for (let z = 2; z <= 7; z++) for (let y = 5; y <= 9; y++) { // fin, swept back
    if (y - 5 > 7 - z + (z <= 3 ? 2 : 0) && !(z <= 4)) continue;
    if (y > 5 + (7 - z) + 2) continue;
    put(10, y, z, y >= 8 ? RED : AIR);
  }
  for (let x = 9; x <= 11; x++) for (let y = 2; y <= 4; y++) { put(x, y, 1, '#3a3f46'); put(x, y, 0, x === 10 && y === 3 ? '#ffb347' : '#ff7a2f'); } // nozzle + afterburner
  put(10, 3, 0, '#fff1b8');
  return { N, f };
}

function renderView({ N, f }, key) {
  const V = VIEWS[key], aR = axisOf(V.r), aU = axisOf(V.up), aD = axisOf(V.d), sR = sgnOf(V.r), sU = sgnOf(V.up), sD = sgnOf(V.d);
  const w = N[aR], h = N[aU], rgba = new Uint8ClampedArray(w * h * 4), p = [0, 0, 0];
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    p[aR] = sR > 0 ? px : w - 1 - px; p[aU] = sU > 0 ? h - 1 - py : py;
    for (let s = 0; s < N[aD]; s++) {
      p[aD] = sD > 0 ? s : N[aD] - 1 - s;
      const c = f.get(`${p[0]},${p[1]},${p[2]}`);
      if (c) { rgba.set([...c, 255], (py * w + px) * 4); break; }
    }
  }
  return { w, h, rgba };
}


// ---------------- Shield: the Foundry's emblem, given a 3D form so every other side can be drawn from it ----------------
// Drawn at half the Foundry's 384x448 size. The form: a plate bowed forward at the centre, thicker where the emblem
// domes (distance from the edge), with a grip bar on the back. Each view is rendered from that one form, so they agree.
function shieldPath(g, W, H) { g.beginPath(); g.moveTo(W / 2, 18); g.bezierCurveTo(W * 0.78, 52, W * 0.9, 40, W - 28, 60); g.bezierCurveTo(W - 20, 250, W * 0.72, 360, W / 2, H - 16); g.bezierCurveTo(W * 0.28, 360, 20, 250, 28, 60); g.bezierCurveTo(W * 0.1, 40, W * 0.22, 52, W / 2, 18); g.closePath(); }
function shieldCanvas(drawInside) {
  const W = 384, H = 448, k = 0.5, c = document.createElement('canvas'); c.width = W * k; c.height = H * k;
  const g = c.getContext('2d'); g.scale(k, k); drawInside(g, W, H);
  return g.getImageData(0, 0, c.width, c.height);
}
function shieldFront(g, W, H) {
  shieldPath(g, W, H);
  let grd = g.createRadialGradient(W / 2, H * 0.42, 20, W / 2, H * 0.45, W * 0.6);
  grd.addColorStop(0, '#d9b36a'); grd.addColorStop(0.6, '#8f6a2c'); grd.addColorStop(1, '#3b2a10');
  g.fillStyle = grd; g.fill(); g.lineWidth = 14; g.strokeStyle = '#2a1e0b'; g.stroke();
  g.save(); shieldPath(g, W, H); g.clip();
  g.lineWidth = 6; g.strokeStyle = '#f2dca0'; g.beginPath(); g.arc(W / 2, H * 0.44, 110, 0, Math.PI * 2); g.stroke();
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 42 : 96; g.lineTo(W / 2 + Math.cos(a) * r, H * 0.44 + Math.sin(a) * r); }
  g.closePath();
  grd = g.createRadialGradient(W / 2, H * 0.44, 5, W / 2, H * 0.44, 100); grd.addColorStop(0, '#fff6d8'); grd.addColorStop(1, '#c79a3e');
  g.fillStyle = grd; g.fill(); g.lineWidth = 4; g.strokeStyle = '#5a4214'; g.stroke();
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2, x = W / 2 + Math.cos(a) * 145, y = H * 0.44 + Math.sin(a) * 160; const rg = g.createRadialGradient(x - 3, y - 3, 1, x, y, 10); rg.addColorStop(0, '#fff'); rg.addColorStop(1, '#6b4f1d'); g.fillStyle = rg; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); }
  g.restore();
}
// The back as seen from behind, drawn in FRONT coordinates (mirrored later): wooden planks, two leather straps, grip, rim.
function shieldBack(g, W, H) {
  shieldPath(g, W, H); g.fillStyle = '#6b4626'; g.fill();
  g.save(); shieldPath(g, W, H); g.clip();
  for (let x = 0, i = 0; x < W; x += 48, i++) { const gr = g.createLinearGradient(x, 0, x + 48, 0); gr.addColorStop(0, i % 2 ? '#7a5130' : '#6a4427'); gr.addColorStop(1, i % 2 ? '#5e3c21' : '#55361d'); g.fillStyle = gr; g.fillRect(x, 0, 48, H); g.fillStyle = '#3e2714'; g.fillRect(x, 0, 3, H); }
  g.strokeStyle = 'rgba(40,24,10,.35)'; g.lineWidth = 2;
  for (let i = 0; i < 26; i++) { const x = 10 + ((i * 97) % (W - 20)), y = 30 + ((i * 61) % (H - 80)); g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 6, y + 20, x - 4, y + 40, x + 3, y + 60); g.stroke(); }
  for (const y of [H * 0.27, H * 0.62]) { g.fillStyle = '#3a2412'; g.fillRect(0, y - 15, W, 30); g.fillStyle = '#4e321a'; g.fillRect(0, y - 11, W, 22);
    for (const x of [W * 0.2, W * 0.8]) { g.fillStyle = '#b8b0a2'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill(); } }
  g.restore();
  g.fillStyle = '#2b1a0c'; g.fillRect(W / 2 - 34, H * 0.44 - 26, 68, 52);
  const gr = g.createLinearGradient(0, H * 0.44 - 20, 0, H * 0.44 + 20); gr.addColorStop(0, '#8a5a32'); gr.addColorStop(0.5, '#5a3818'); gr.addColorStop(1, '#3a220e');
  g.fillStyle = gr; g.fillRect(W / 2 - 30, H * 0.44 - 20, 60, 40);
  shieldPath(g, W, H); g.lineWidth = 14; g.strokeStyle = '#2a1e0b'; g.stroke();
}
function shieldModel() {
  const F = shieldCanvas(shieldFront), Bk = shieldCanvas(shieldBack), w = F.width, h = F.height, n = w * h;
  const mask = new Uint8Array(n); for (let i = 0; i < n; i++) mask[i] = F.data[i * 4 + 3] > 127 ? 1 : 0;
  const dist = distanceTransform(mask, w, h); let dmax = 1; for (let i = 0; i < n; i++) if (mask[i] && dist[i] > dmax) dmax = dist[i];
  const zb = new Float32Array(n), zf = new Float32Array(n), D = 40, cx = w / 2, half = w * 0.46;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!mask[i]) continue;
    const s = Math.min(1, Math.abs(x + 0.5 - cx) / half), bow = 12 * (1 - s * s), t = Math.min(1, dist[i] / dmax);
    zb[i] = 6 + bow; zf[i] = zb[i] + 4 + 9 * Math.sqrt(1 - (1 - t) * (1 - t));
    if (Math.abs(x + 0.5 - cx) < 15 && Math.abs(y + 0.5 - h * 0.44) < 10) zb[i] -= 6; // grip bar
  }
  return { w, h, D, mask, zb, zf, front: F.data, back: Bk.data };
}
function renderShield(key, m) {
  const { w, h, D, mask, zb, zf } = m, inside = (x, y, z) => mask[y * w + x] && z >= zb[y * w + x] && z < zf[y * w + x];
  const hexrgb = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const RIM = hexrgb('#2a1e0b'), BRONZE = hexrgb('#7a5824'), WOOD = hexrgb('#4e321a'), GRIP = hexrgb('#5a3818');
  const edge = (i, z) => (z >= zf[i] - 3 ? RIM : z < zb[i] + 2 ? WOOD : BRONZE);
  const out = (W, H) => ({ w: W, h: H, rgba: new Uint8ClampedArray(W * H * 4) });
  const set = (r, x, y, c) => r.rgba.set([c[0], c[1], c[2], 255], (y * r.w + x) * 4);
  if (key === 'front' || key === 'back') {
    const src = key === 'front' ? m.front : m.back, r = out(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = key === 'front' ? x : w - 1 - x, i = (y * w + sx) * 4; if (src[i + 3] > 127) r.rgba.set([src[i], src[i + 1], src[i + 2], 255], (y * w + x) * 4); }
    return r;
  }
  if (key === 'left' || key === 'right') { // left: camera at -X, image right = front (+z)
    const r = out(D, h);
    for (let y = 0; y < h; y++) for (let z = 0; z < D; z++) for (let x = 0; x < w; x++) {
      if (!inside(x, y, z)) continue;
      const i = y * w + x, onRim = x === 0 || !mask[i - 1] || !inside(x - 1, y, z);
      set(r, z, y, onRim ? (zb[i] < 6 + 12 * (1 - Math.min(1, Math.abs(x + 0.5 - w / 2) / (w * 0.46)) ** 2) - 1 ? GRIP : edge(i, z)) : z >= zf[i] - 1 ? [m.front[i * 4], m.front[i * 4 + 1], m.front[i * 4 + 2]] : WOOD);
      break;
    }
    return key === 'left' ? r : flipRaw(r, 'h');
  }
  // top (camera above, front at image bottom) / bottom (camera below, front at image top)
  const r = out(w, D);
  for (let x = 0; x < w; x++) for (let z = 0; z < D; z++) for (let s = 0; s < h; s++) {
    const y = key === 'top' ? s : h - 1 - s; if (!inside(x, y, z)) continue;
    const i = y * w + x, onRim = !inside(x, key === 'top' ? y - 1 : y + 1, z);
    set(r, x, key === 'top' ? z : D - 1 - z, onRim ? edge(i, z) : z >= zf[i] - 1 ? [m.front[i * 4], m.front[i * 4 + 1], m.front[i * 4 + 2]] : WOOD);
    break;
  }
  return r;
}

const HEART = [
  '..xxxx....xxxx..', '.xRRRRx..xRRRRx.', 'xRRWWRRxxRRRRRRx', 'xRWWRRRRRRRRRRRx', 'xRWRRRRRRRRRRRRx', 'xRRRRRRRRRRRRRRx',
  '.xRRRRRRRRRRRRx.', '..xRRRRRRRRRRx..', '...xRRRRRRRRx...', '....xRRRRRRx....', '.....xRRRRx.....', '......xRRx......', '.......xx.......',
];
function heart() {
  const C = { x: '#5b1020', R: '#e83a4f', W: '#ffd7dc' }, w = 16, h = HEART.length, rgba = new Uint8ClampedArray(w * h * 4);
  HEART.forEach((row, y) => [...row].forEach((ch, x) => { if (C[ch]) rgba.set([...hex(C[ch]), 255], (y * w + x) * 4); }));
  return { w, h, rgba };
}

// settings: applied when the sample is picked (the shield carries the Foundry's inflate settings for it)
export const SAMPLES = {
  'Shield': { kind: 'shield', settings: { inflate: 0.117, depthScale: 0.05, lumaWeight: 0.6, backRatio: 0.55, blur: 2, plate: 0.033, shape: 'inflate', smoothRes: 110, smooth: 3, invert: false, crisp: false, dropOutline: false, roundness: 0.35, profile: 'distance' } },
  'Pixel robot': { kind: 'model', make: robot },
  'Pixel jet': { kind: 'model', make: jet },
  'Mushroom house': { kind: 'model', make: mushroom },
  'Pixel heart': { kind: 'sprite', make: heart },
};
/** Returns { viewKey: raw } for the requested views. */
export function sampleViews(name, keys) {
  const s = SAMPLES[name]; const out = {};
  if (s.kind === 'shield') { const m = shieldModel(); for (const k of keys) out[k] = renderShield(k, m); return out; }
  if (s.kind === 'sprite') { const r = s.make(); out.front = r; if (keys.includes('back')) out.back = flipRaw(r, 'h'); return out; }
  const m = s.make(); for (const k of keys) out[k] = renderView(m, k);
  return out;
}

/** Mirror a prepared view (all per-pixel arrays). dir 'h' or 'v'. */
export function flipPrepped(v, dir) {
  const { w, h } = v, out = { ...v };
  const flip = (arr, k = 1) => {
    if (!arr) return arr;
    const o = new arr.constructor(arr.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = ((dir === 'v' ? h - 1 - y : y) * w + (dir === 'h' ? w - 1 - x : x)) * k, d = (y * w + x) * k;
      for (let c = 0; c < k; c++) o[d + c] = arr[s + c];
    }
    return o;
  };
  out.mask = flip(v.mask); out.rgb = flip(v.rgb, 3); out.lum = flip(v.lum); out.dome = flip(v.dome); out.height = flip(v.height); out.depth = flip(v.depth);
  return out;
}
