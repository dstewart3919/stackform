import { emissiveHexes } from "./mesh";
import type { BuiltModel, Raster, RGB, Socket } from "./types";

export const VOXEL_METER = 0.1;

/** Shared stage size in voxels. A smaller model stays smaller. A larger one still fits. */
export const STAGE_VOXELS = 64;

type Box = { min: [number, number, number]; max: [number, number, number] };
type VBox = { x: number; y: number; z: number; sx: number; sy: number; sz: number };

export function paletteFromBuilt(built: BuiltModel): RGB[] {
  const counts = new Map<string, { rgb: RGB; n: number }>();
  for (const layer of built.slices) {
    for (const pixel of layer.pix) {
      if (!pixel) continue;
      const key = `${pixel[0]},${pixel[1]},${pixel[2]}`;
      const hit = counts.get(key);
      if (hit) hit.n++;
      else counts.set(key, { rgb: [pixel[0], pixel[1], pixel[2]], n: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 256)
    .map((item) => item.rgb);
}

export function nearestPalette(r: number, g: number, b: number, palette: readonly RGB[]): RGB {
  let best = palette[0] ?? [r, g, b];
  let bestD = Infinity;
  for (const color of palette) {
    const dr = r - color[0];
    const dg = g - color[1];
    const db = b - color[2];
    const dist = dr * dr + dg * dg + db * db;
    if (dist < bestD) {
      bestD = dist;
      best = color;
    }
  }
  return best;
}

/** Snap drawn pixels to the source palette. Transparent pixels stay empty. */
export function clampPixels(data: Uint8ClampedArray, palette: readonly RGB[]) {
  if (!palette.length) return;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) < 16) continue;
    const color = nearestPalette(data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0, palette);
    data[i] = color[0];
    data[i + 1] = color[1];
    data[i + 2] = color[2];
  }
}

function occupancy(built: BuiltModel): Uint8Array | null {
  const { w, h, d, slices } = built;
  if (!w || !h || !d || !slices.length) return null;
  const occ = new Uint8Array(w * h * d);
  for (let y = 0; y < h && y < slices.length; y++) {
    const layer = slices[y];
    if (!layer) continue;
    for (let z = 0; z < d && z < layer.h; z++) {
      for (let x = 0; x < w && x < layer.w; x++) {
        if (layer.pix[z * layer.w + x]) occ[(y * d + z) * w + x] = 1;
      }
    }
  }
  return occ;
}

export function heightRaster(built: BuiltModel): { w: number; h: number; pix: (RGB | null)[] } {
  const { w, d, h } = built;
  const pix: (RGB | null)[] = new Array(w * d).fill(null);
  const occ = occupancy(built);
  if (!occ) return { w: Math.max(1, w), h: Math.max(1, d), pix };
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) {
      let top = -1;
      for (let y = h - 1; y >= 0; y--) {
        if (occ[(y * d + z) * w + x]) {
          top = y;
          break;
        }
      }
      if (top < 0) continue;
      const shade = Math.max(1, Math.round(((top + 1) / h) * 255));
      pix[(d - 1 - z) * w + x] = [shade, shade, shade];
    }
  }
  return { w, h: d, pix };
}

export function normalRaster(built: BuiltModel): { w: number; h: number; pix: (RGB | null)[] } {
  const height = heightRaster(built);
  const { w, h } = height;
  const at = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    return height.pix[y * w + x]?.[0] ?? 0;
  };
  const pix: (RGB | null)[] = new Array(w * h).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!height.pix[y * w + x]) continue;
      const dx = at(x + 1, y) - at(x - 1, y);
      const dy = at(x, y + 1) - at(x, y - 1);
      let nx = -dx;
      let ny = 48;
      let nz = -dy;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;
      pix[y * w + x] = [Math.round((nx * 0.5 + 0.5) * 255), Math.round((ny * 0.5 + 0.5) * 255), Math.round((nz * 0.5 + 0.5) * 255)];
    }
  }
  return { w, h, pix };
}

export function emissiveRaster(built: BuiltModel): { w: number; h: number; pix: (RGB | null)[] } {
  const glow = emissiveHexes(built.voxels);
  const layers = Math.max(1, built.slices.length);
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const canvasW = w * layers;
  const pix: (RGB | null)[] = new Array(canvasW * h).fill(null);
  for (const voxel of built.voxels) {
    let lit = glow.has(voxel.color);
    if (!lit) {
      for (const face of voxel.face) {
        if (face >= 0 && glow.has(face)) {
          lit = true;
          break;
        }
      }
    }
    if (!lit || voxel.y < 0 || voxel.y >= layers) continue;
    if (voxel.x < 0 || voxel.z < 0 || voxel.x >= w || voxel.z >= h) continue;
    pix[voxel.z * canvasW + voxel.y * w + voxel.x] = [255, 255, 255];
  }
  return { w: canvasW, h, pix };
}

/** How far lower slices darken. 0 is flat color. 0.2 matches a lit stack. */
export const SLICE_SHADE = 0.2;

function clamp8(value: number) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

/** Cooler and darker toward the ground, a little warmer at the roof. */
export function shadeColor(color: RGB, y: number, height: number, amount = SLICE_SHADE): RGB {
  if (amount <= 0 || height <= 1) return [color[0], color[1], color[2]];
  const t = Math.max(0, Math.min(1, y / (height - 1)));
  const dark = amount * (1 - t);
  const lift = 1 - dark;
  return [
    clamp8(color[0] * (lift - dark * 0.06) + t * amount * 14),
    clamp8(color[1] * lift),
    clamp8(color[2] * (lift + dark * 0.1)),
  ];
}

export function shadeLayer(layer: Raster, y: number, height: number, glow?: Set<number>, amount = SLICE_SHADE): Raster {
  const pix = layer.pix.map((color) => {
    if (!color) return null;
    const hex = (color[0] << 16) | (color[1] << 8) | color[2];
    if (glow?.has(hex)) return [color[0], color[1], color[2]] as RGB;
    return shadeColor(color, y, height, amount);
  });
  return { w: layer.w, h: layer.h, pix };
}

/** Same layout as the slice sheet. Headlights stay full bright. */
export function shadeSlices(built: BuiltModel, amount = SLICE_SHADE): Raster {
  const layers = Math.max(1, built.slices.length);
  const w = Math.max(1, built.w);
  const depth = Math.max(1, built.d);
  const canvasW = w * layers;
  const pix: (RGB | null)[] = new Array(canvasW * depth).fill(null);
  const glow = emissiveHexes(built.voxels);
  for (let y = 0; y < built.slices.length; y++) {
    const layer = built.slices[y];
    if (!layer) continue;
    const shaded = shadeLayer(layer, y, layers, glow, amount);
    for (let z = 0; z < depth && z < shaded.h; z++) {
      for (let x = 0; x < w && x < shaded.w; x++) {
        const color = shaded.pix[z * shaded.w + x];
        if (color) pix[z * canvasW + y * w + x] = color;
      }
    }
  }
  return { w: canvasW, h: depth, pix };
}

const FACE_NORMALS: [number, number, number, number][] = [
  [1, -1, 0, 0],
  [2, 1, 0, 0],
  [4, 0, -1, 0],
  [8, 0, 1, 0],
  [16, 0, 0, -1],
  [32, 0, 0, 1],
];

/** Exposed-face normal for each slice pixel. 128 is zero. Same layout as slices. */
export function normalSlices(built: BuiltModel): Raster {
  const layers = Math.max(1, built.slices.length);
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const canvasW = w * layers;
  const pix: (RGB | null)[] = new Array(canvasW * h).fill(null);
  for (const voxel of built.voxels) {
    if (voxel.y < 0 || voxel.y >= layers || voxel.x < 0 || voxel.z < 0 || voxel.x >= w || voxel.z >= h) continue;
    const layer = built.slices[voxel.y];
    if (!layer || voxel.x >= layer.w || voxel.z >= layer.h || !layer.pix[voxel.z * layer.w + voxel.x]) continue;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let count = 0;
    for (const [bit, x, y, z] of FACE_NORMALS) {
      if ((voxel.mask & bit) === 0) continue;
      nx += x;
      ny += y;
      nz += z;
      count++;
    }
    if (!count) {
      ny = 1;
      count = 1;
    }
    const len = Math.hypot(nx, ny, nz) || 1;
    pix[voxel.z * canvasW + voxel.y * w + voxel.x] = [
      Math.round((nx / len * 0.5 + 0.5) * 255),
      Math.round((ny / len * 0.5 + 0.5) * 255),
      Math.round((nz / len * 0.5 + 0.5) * 255),
    ];
  }
  return { w: canvasW, h, pix };
}

export function collisionOf(built: BuiltModel, meter = VOXEL_METER): { meter: number; pivot: string; aabb: Box; boxes: Box[] } {
  const scale = packMeter(meter);
  const occ = occupancy(built);
  const empty: Box = { min: [0, 0, 0], max: [0, 0, 0] };
  if (!occ) return { meter: scale, pivot: "bottom-center", aabb: empty, boxes: [] };
  const { w, h, d } = built;
  const used = new Uint8Array(occ.length);
  const on = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d) return false;
    const i = (y * d + z) * w + x;
    return occ[i] === 1 && used[i] === 0;
  };
  const boxes: VBox[] = [];
  let minX = w;
  let minY = h;
  let minZ = d;
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < d; z++) {
      for (let x = 0; x < w; x++) {
        const i = (y * d + z) * w + x;
        if (!occ[i]) continue;
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x + 1);
        maxY = Math.max(maxY, y + 1);
        maxZ = Math.max(maxZ, z + 1);
        if (used[i]) continue;
        let sx = 1;
        while (on(x + sx, y, z)) sx++;
        let sz = 1;
        while (z + sz < d) {
          let row = true;
          for (let ix = 0; ix < sx; ix++) if (!on(x + ix, y, z + sz)) row = false;
          if (!row) break;
          sz++;
        }
        let sy = 1;
        while (y + sy < h) {
          let slab = true;
          for (let iz = 0; iz < sz && slab; iz++) {
            for (let ix = 0; ix < sx; ix++) if (!on(x + ix, y + sy, z + iz)) slab = false;
          }
          if (!slab) break;
          sy++;
        }
        for (let iy = 0; iy < sy; iy++) {
          for (let iz = 0; iz < sz; iz++) {
            for (let ix = 0; ix < sx; ix++) used[((y + iy) * d + (z + iz)) * w + (x + ix)] = 1;
          }
        }
        boxes.push({ x, y, z, sx, sy, sz });
      }
    }
  }
  const merged = simplifyBoxes(boxes, occ, w, h, d);
  const aabb = minX > maxX ? empty : meters(minX, minY, minZ, maxX - minX, maxY - minY, maxZ - minZ, w, d, scale);
  return {
    meter: scale,
    pivot: "bottom-center",
    aabb,
    boxes: merged.map((box) => meters(box.x, box.y, box.z, box.sx, box.sy, box.sz, w, d, scale)),
  };
}

function meters(x: number, y: number, z: number, sx: number, sy: number, sz: number, w: number, d: number, scale: number): Box {
  const s = scale;
  return {
    min: [round1((x - w / 2) * s), round1(y * s), round1((z - d / 2) * s)],
    max: [round1((x + sx - w / 2) * s), round1((y + sy) * s), round1((z + sz - d / 2) * s)],
  };
}

function round1(n: number) {
  return Math.round(n * 10000) / 10000;
}

function boxGap(a0: number, a1: number, b0: number, b1: number) {
  return Math.max(0, Math.max(a0, b0) - Math.min(a1, b1));
}

function boxTouches(a: VBox, b: VBox) {
  const gap =
    boxGap(a.x, a.x + a.sx, b.x, b.x + b.sx) +
    boxGap(a.y, a.y + a.sy, b.y, b.y + b.sy) +
    boxGap(a.z, a.z + a.sz, b.z, b.z + b.sz);
  return gap === 0;
}

function unionBox(a: VBox, b: VBox): VBox {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const z = Math.min(a.z, b.z);
  return {
    x,
    y,
    z,
    sx: Math.max(a.x + a.sx, b.x + b.sx) - x,
    sy: Math.max(a.y + a.sy, b.y + b.sy) - y,
    sz: Math.max(a.z + a.sz, b.z + b.sz) - z,
  };
}

function solidIn(occ: Uint8Array, w: number, h: number, d: number, box: VBox) {
  let n = 0;
  const y1 = Math.min(h, box.y + box.sy);
  const z1 = Math.min(d, box.z + box.sz);
  const x1 = Math.min(w, box.x + box.sx);
  for (let y = Math.max(0, box.y); y < y1; y++) {
    for (let z = Math.max(0, box.z); z < z1; z++) {
      for (let x = Math.max(0, box.x); x < x1; x++) if (occ[(y * d + z) * w + x]) n++;
    }
  }
  return n;
}

/** Merge slivers thinner than 2 voxels into a neighbor when the join stays solid. A gap is left open. */
function simplifyBoxes(boxes: VBox[], occ: Uint8Array, w: number, h: number, d: number) {
  let items = boxes.slice();
  for (let guard = 0; guard < 64; guard++) {
    let merged = false;
    for (let i = 0; i < items.length && !merged; i++) {
      const a = items[i];
      if (!a) continue;
      for (let j = 0; j < items.length; j++) {
        if (i === j) continue;
        const b = items[j];
        if (!b) continue;
        const thinA = Math.min(a.sx, a.sy, a.sz) < 2;
        const thinB = Math.min(b.sx, b.sy, b.sz) < 2;
        if (!thinA && !thinB) continue;
        if (!boxTouches(a, b)) continue;
        const slim = thinA && (!thinB || a.sx * a.sy * a.sz <= b.sx * b.sy * b.sz) ? a : b;
        const slimVol = slim.sx * slim.sy * slim.sz;
        if (!slimVol || solidIn(occ, w, h, d, slim) / slimVol < 0.5) continue;
        const union = unionBox(a, b);
        items = items.filter((_, index) => index !== i && index !== j);
        items.push(union);
        merged = true;
        break;
      }
    }
    if (!merged) break;
  }
  return items;
}

/**
 * Bits 0..7 are the eight voxels around a grid corner.
 * Bit = dx + 2*dy + 4*dz, where 1 is the positive side of the corner.
 * A diagonal pair is a stair and may move. A single cube corner and a flat face stay put.
 * The shift is clamped to half a voxel so the vertex cannot leave its cell.
 */
export function stairShift(bits: number): [number, number, number] | null {
  const cells: [number, number, number][] = [];
  for (let i = 0; i < 8; i++) {
    if ((bits & (1 << i)) === 0) continue;
    cells.push([i & 1, (i >> 1) & 1, (i >> 2) & 1]);
  }
  const n = cells.length;
  if (n < 2 || n > 3) return null;
  if (n === 2) {
    let diff = 0;
    for (let axis = 0; axis < 3; axis++) if (cells[0]?.[axis] !== cells[1]?.[axis]) diff++;
    if (diff !== 2) return null;
  }
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const cell of cells) {
    cx += (cell[0] ?? 0) - 0.5;
    cy += (cell[1] ?? 0) - 0.5;
    cz += (cell[2] ?? 0) - 0.5;
  }
  cx /= n;
  cy /= n;
  cz /= n;
  const clamp = (value: number) => Math.max(-0.5, Math.min(0.5, value * 0.85));
  return [clamp(cx), clamp(cy), clamp(cz)];
}

const BEVEL_FACES = [
  { bit: 1, q: (x: number, y: number, z: number) => [[x, y, z], [x, y, z + 1], [x, y + 1, z + 1], [x, y + 1, z]] },
  { bit: 2, q: (x: number, y: number, z: number) => [[x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x + 1, y, z + 1]] },
  { bit: 4, q: (x: number, y: number, z: number) => [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]] },
  { bit: 8, q: (x: number, y: number, z: number) => [[x, y + 1, z], [x, y + 1, z + 1], [x + 1, y + 1, z + 1], [x + 1, y + 1, z]] },
  { bit: 16, q: (x: number, y: number, z: number) => [[x, y, z], [x, y + 1, z], [x + 1, y + 1, z], [x + 1, y, z]] },
  { bit: 32, q: (x: number, y: number, z: number) => [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]] },
] as const;

/** Cube mesh with only staircase corners pulled in. Flat panels and 90° corners stay. Export only. */
export function bevelObj(built: BuiltModel, meter = VOXEL_METER): string {
  const scale = packMeter(meter);
  const occ = occupancy(built);
  const { w, h, d } = built;
  const bitsAt = (gx: number, gy: number, gz: number) => {
    if (!occ) return 0;
    let bits = 0;
    let i = 0;
    for (let dz = 0; dz <= 1; dz++) {
      for (let dy = 0; dy <= 1; dy++) {
        for (let dx = 0; dx <= 1; dx++) {
          const x = gx - 1 + dx;
          const y = gy - 1 + dy;
          const z = gz - 1 + dz;
          if (x >= 0 && y >= 0 && z >= 0 && x < w && y < h && z < d && occ[(y * d + z) * w + x]) bits |= 1 << i;
          i++;
        }
      }
    }
    return bits;
  };
  const verts: number[] = [];
  const index = new Map<string, number>();
  const at = (gx: number, gy: number, gz: number) => {
    const key = `${gx},${gy},${gz}`;
    const hit = index.get(key);
    if (hit) return hit;
    const shift = stairShift(bitsAt(gx, gy, gz)) ?? [0, 0, 0];
    const id = verts.length / 3 + 1;
    const ox = w / 2;
    const oz = d / 2;
    verts.push(((gx + shift[0] - ox) * scale), ((gy + shift[1]) * scale), ((gz + shift[2] - oz) * scale));
    index.set(key, id);
    return id;
  };
  const faces: string[] = [];
  for (const voxel of built.voxels) {
    if (!voxel.mask) continue;
    for (const face of BEVEL_FACES) {
      if ((voxel.mask & face.bit) === 0) continue;
      const ids = face.q(voxel.x, voxel.y, voxel.z).map((corner) => at(corner[0] ?? 0, corner[1] ?? 0, corner[2] ?? 0));
      faces.push(`f ${ids.join(" ")}`);
    }
  }
  const lines = ["# stair bevel. Vertices stay inside their cell. 1 voxel = 0.1 m. Origin at the bottom center."];
  for (let i = 0; i < verts.length; i += 3) {
    lines.push(`v ${(verts[i] ?? 0).toFixed(4)} ${(verts[i + 1] ?? 0).toFixed(4)} ${(verts[i + 2] ?? 0).toFixed(4)}`);
  }
  lines.push(...faces);
  return lines.join("\n");
}

/** Drop empty slices under the model so the first solid voxel is y = 0. */
export function plantGrid(occ: Uint8Array, rgb: Uint8Array, w: number, h: number, d: number) {
  let minY = h;
  outer: for (let y = 0; y < h; y++) {
    const start = y * d * w;
    for (let i = 0; i < d * w; i++) {
      if (occ[start + i]) {
        minY = y;
        break outer;
      }
    }
  }
  if (minY <= 0 || minY >= h) return { occ, rgb, h, dropped: 0 };
  const nextH = h - minY;
  const next = new Uint8Array(w * nextH * d);
  const nextRgb = new Uint8Array(w * nextH * d * 3);
  next.set(occ.subarray(minY * d * w));
  nextRgb.set(rgb.subarray(minY * d * w * 3));
  return { occ: next, rgb: nextRgb, h: nextH, dropped: minY };
}

function maskAt(on: Uint8Array, w: number, h: number, x: number, y: number) {
  if (x < 0 || y < 0 || x >= w || y >= h) return 0;
  return on[y * w + x] ?? 0;
}

function dilate4(on: Uint8Array, w: number, h: number) {
  const out = on.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (on[y * w + x]) continue;
      if (maskAt(on, w, h, x - 1, y) || maskAt(on, w, h, x + 1, y) || maskAt(on, w, h, x, y - 1) || maskAt(on, w, h, x, y + 1)) {
        out[y * w + x] = 1;
      }
    }
  }
  return out;
}

function erode4(on: Uint8Array, w: number, h: number) {
  const out = on.slice();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!on[i]) continue;
      if (!maskAt(on, w, h, x - 1, y) || !maskAt(on, w, h, x + 1, y) || !maskAt(on, w, h, x, y - 1) || !maskAt(on, w, h, x, y + 1)) {
        out[i] = 0;
      }
    }
  }
  return out;
}

function neighborColor(src: Raster, x: number, y: number): RGB | null {
  for (let radius = 1; radius <= 3; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= src.w || ny >= src.h) continue;
        const pixel = src.pix[ny * src.w + nx];
        if (pixel) return [pixel[0], pixel[1], pixel[2]];
      }
    }
  }
  return null;
}

function dropIslands(src: Raster, minSize: number): Raster {
  const seen = new Uint8Array(src.w * src.h);
  const pix = src.pix.map((pixel) => (pixel ? ([pixel[0], pixel[1], pixel[2]] as RGB) : null));
  for (let start = 0; start < pix.length; start++) {
    if (seen[start] || !pix[start]) continue;
    const stack = [start];
    const members: number[] = [];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop() ?? 0;
      members.push(i);
      const x = i % src.w;
      const y = Math.floor(i / src.w);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= src.w || ny >= src.h) continue;
        const ni = ny * src.w + nx;
        if (seen[ni] || !pix[ni]) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    if (members.length < minSize) for (const i of members) pix[i] = null;
  }
  return { w: src.w, h: src.h, pix };
}

function fillHoles(src: Raster): Raster {
  const seen = new Uint8Array(src.w * src.h);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= src.w || y >= src.h) return;
    const i = y * src.w + x;
    if (seen[i] || src.pix[i]) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < src.w; x++) {
    push(x, 0);
    push(x, src.h - 1);
  }
  for (let y = 0; y < src.h; y++) {
    push(0, y);
    push(src.w - 1, y);
  }
  while (stack.length) {
    const i = stack.pop() ?? 0;
    const x = i % src.w;
    const y = Math.floor(i / src.w);
    push(x + 1, y);
    push(x - 1, y);
    push(x, y + 1);
    push(x, y - 1);
  }
  const pix = src.pix.map((pixel) => (pixel ? ([pixel[0], pixel[1], pixel[2]] as RGB) : null));
  for (let i = 0; i < pix.length; i++) {
    if (pix[i] || seen[i]) continue;
    const x = i % src.w;
    const y = Math.floor(i / src.w);
    pix[i] = neighborColor(src, x, y) ?? [1, 1, 1];
  }
  return { w: src.w, h: src.h, pix };
}

/** 1px close, then drop islands under 3 pixels. `solid` also fills enclosed holes. */
export function repairMask(src: Raster): { color: Raster; solid: Raster } {
  const w = src.w + 2;
  const h = src.h + 2;
  const on = new Uint8Array(w * h);
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) if (src.pix[y * src.w + x]) on[(y + 1) * w + (x + 1)] = 1;
  }
  const closed = erode4(dilate4(on, w, h), w, h);
  const pix: (RGB | null)[] = new Array(src.w * src.h).fill(null);
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      if (!closed[(y + 1) * w + (x + 1)]) continue;
      pix[y * src.w + x] = src.pix[y * src.w + x] ?? neighborColor(src, x, y) ?? [1, 1, 1];
    }
  }
  const color = dropIslands({ w: src.w, h: src.h, pix }, 3);
  return { color, solid: fillHoles(color) };
}

const FACE_NORMAL: [number, number, number][] = [
  [-1, 0, 0],
  [1, 0, 0],
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
];

function facingRgb(voxel: { color: number; face: number[] }, cam: [number, number, number]): RGB {
  let best = 0.15;
  let color = voxel.color;
  for (let i = 0; i < FACE_NORMAL.length; i++) {
    const normal = FACE_NORMAL[i] ?? [0, 1, 0];
    const face = voxel.face[i] ?? -1;
    if (face < 0) continue;
    const dot = normal[0] * cam[0] + normal[1] * cam[1] + normal[2] * cam[2];
    if (dot > best) {
      best = dot;
      color = face;
    }
  }
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255];
}

function paintOutline(sheet: Raster, cellW: number, cellH: number, frames: number) {
  const src = sheet.pix.slice();
  const ink: RGB = [12, 14, 12];
  for (let frame = 0; frame < frames; frame++) {
    const ox = frame * cellW;
    for (let y = 0; y < cellH; y++) {
      for (let x = 0; x < cellW; x++) {
        const i = y * sheet.w + ox + x;
        if (src[i]) continue;
        let touch = false;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cellW || ny >= cellH) continue;
          if (src[ny * sheet.w + ox + nx]) touch = true;
        }
        if (touch) sheet.pix[i] = ink;
      }
    }
  }
}

/** True side view at each yaw. 1 voxel = 1 pixel. Pivot is the bottom center of every frame. */
export function yawLayout(built: BuiltModel, count: 8 | 16, outline = false) {
  const pad = outline ? 1 : 0;
  const innerW = Math.max(1, Math.ceil(Math.hypot(Math.max(1, built.w), Math.max(1, built.d))) + 1);
  const cellW = innerW + pad * 2;
  const cellH = Math.max(1, built.h) + pad * 2;
  const pivotX = Math.floor(innerW / 2) + pad;
  return { pad, cellW, cellH, pivotX, pivotY: cellH, frames: count };
}

export function yawSheet(built: BuiltModel, count: 8 | 16, outline = false): Raster {
  const voxels = built.shell ? built.voxels.filter((voxel) => voxel.mask) : built.voxels;
  const { pad, cellW, cellH, pivotX } = yawLayout(built, count, outline);
  const sheet: Raster = { w: cellW * count, h: cellH, pix: new Array(cellW * count * cellH).fill(null) };
  const palette = paletteFromBuilt(built);
  for (let index = 0; index < count; index++) {
    const yaw = (index / count) * Math.PI * 2;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const cam: [number, number, number] = [sin, 0, -cos];
    const dots = voxels.map((voxel) => {
      const rx = (voxel.x + 0.5 - built.w / 2) * cos + (voxel.z + 0.5 - built.d / 2) * sin;
      const rz = -(voxel.x + 0.5 - built.w / 2) * sin + (voxel.z + 0.5 - built.d / 2) * cos;
      return {
        x: pivotX + Math.round(rx),
        y: pad + (cellH - pad * 2 - 1 - voxel.y),
        depth: rz,
        color: facingRgb(voxel, cam),
      };
    });
    dots.sort((a, b) => b.depth - a.depth);
    const origin = index * cellW;
    for (const dot of dots) {
      if (dot.x < pad || dot.y < pad || dot.x >= cellW - pad || dot.y >= cellH - pad) continue;
      const color = palette.length ? nearestPalette(dot.color[0], dot.color[1], dot.color[2], palette) : dot.color;
      sheet.pix[dot.y * sheet.w + origin + dot.x] = color;
    }
  }
  if (outline) paintOutline(sheet, cellW, cellH, count);
  return sheet;
}

function sheetOf(built: BuiltModel, paint: (x: number, y: number, z: number, color: RGB) => RGB | null): Raster {
  const layers = Math.max(1, built.slices.length);
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const canvasW = w * layers;
  const pix: (RGB | null)[] = new Array(canvasW * h).fill(null);
  for (let y = 0; y < layers; y++) {
    const layer = built.slices[y];
    if (!layer) continue;
    for (let z = 0; z < h && z < layer.h; z++) {
      for (let x = 0; x < w && x < layer.w; x++) {
        const color = layer.pix[z * layer.w + x];
        if (!color) continue;
        const next = paint(x, y, z, color);
        if (next) pix[z * canvasW + y * w + x] = next;
      }
    }
  }
  return { w: canvasW, h, pix };
}

/** White where the slice pixel is the chosen source color. Same layout as the slice sheet. */
export function tintSheet(built: BuiltModel, hex: number): Raster {
  const target: RGB = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  return sheetOf(built, (_x, _y, _z, color) => {
    if (Math.abs(color[0] - target[0]) > 1 || Math.abs(color[1] - target[1]) > 1 || Math.abs(color[2] - target[2]) > 1) return null;
    return [255, 255, 255];
  });
}

/** Red channel is the palette index. 0 is empty. Index 1 is colors[0]. */
export function indexSheet(built: BuiltModel): { sheet: Raster; colors: RGB[] } {
  const colors = paletteFromBuilt(built).slice(0, 255);
  const sheet = sheetOf(built, (_x, _y, _z, color) => {
    const nearest = colors.length ? nearestPalette(color[0], color[1], color[2], colors) : color;
    const index = colors.findIndex((item) => item[0] === nearest[0] && item[1] === nearest[1] && item[2] === nearest[2]);
    return [Math.max(1, index + 1), 0, 0];
  });
  return { sheet, colors };
}

type Grid = { w: number; h: number; d: number; occ: Uint8Array; rgb: Uint8Array };

function gridFromBuilt(built: BuiltModel): Grid {
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.h);
  const d = Math.max(1, built.d);
  const occ = new Uint8Array(w * h * d);
  const rgb = new Uint8Array(w * h * d * 3);
  for (let y = 0; y < h && y < built.slices.length; y++) {
    const layer = built.slices[y];
    if (!layer) continue;
    for (let z = 0; z < d && z < layer.h; z++) {
      for (let x = 0; x < w && x < layer.w; x++) {
        const color = layer.pix[z * layer.w + x];
        if (!color) continue;
        const i = (y * d + z) * w + x;
        occ[i] = 1;
        rgb[i * 3] = color[0];
        rgb[i * 3 + 1] = color[1];
        rgb[i * 3 + 2] = color[2];
      }
    }
  }
  return { w, h, d, occ, rgb };
}

function downsample(grid: Grid): Grid {
  const w = Math.max(1, Math.ceil(grid.w / 2));
  const h = Math.max(1, Math.ceil(grid.h / 2));
  const d = Math.max(1, Math.ceil(grid.d / 2));
  const occ = new Uint8Array(w * h * d);
  const rgb = new Uint8Array(w * h * d * 3);
  for (let cy = 0; cy < h; cy++) {
    for (let cz = 0; cz < d; cz++) {
      for (let cx = 0; cx < w; cx++) {
        const tally = new Map<string, { n: number; rgb: RGB }>();
        let solid = 0;
        let samples = 0;
        for (let dy = 0; dy < 2; dy++) {
          for (let dz = 0; dz < 2; dz++) {
            for (let dx = 0; dx < 2; dx++) {
              const x = cx * 2 + dx;
              const y = cy * 2 + dy;
              const z = cz * 2 + dz;
              if (x >= grid.w || y >= grid.h || z >= grid.d) continue;
              samples++;
              const i = (y * grid.d + z) * grid.w + x;
              if (!grid.occ[i]) continue;
              solid++;
              const color: RGB = [grid.rgb[i * 3] ?? 0, grid.rgb[i * 3 + 1] ?? 0, grid.rgb[i * 3 + 2] ?? 0];
              const key = `${color[0]},${color[1]},${color[2]}`;
              const hit = tally.get(key);
              if (hit) hit.n++;
              else tally.set(key, { n: 1, rgb: color });
            }
          }
        }
        if (!samples || solid * 2 <= samples) continue;
        let best: RGB = [0, 0, 0];
        let bestN = -1;
        for (const item of tally.values()) {
          if (item.n > bestN) {
            bestN = item.n;
            best = item.rgb;
          }
        }
        const i = (cy * d + cz) * w + cx;
        occ[i] = 1;
        rgb[i * 3] = best[0];
        rgb[i * 3 + 1] = best[1];
        rgb[i * 3 + 2] = best[2];
      }
    }
  }
  return { w, h, d, occ, rgb };
}

function sheetFromGrid(grid: Grid): Raster {
  const canvasW = grid.w * Math.max(1, grid.h);
  const pix: (RGB | null)[] = new Array(canvasW * Math.max(1, grid.d)).fill(null);
  for (let y = 0; y < grid.h; y++) {
    for (let z = 0; z < grid.d; z++) {
      for (let x = 0; x < grid.w; x++) {
        const i = (y * grid.d + z) * grid.w + x;
        if (!grid.occ[i]) continue;
        pix[z * canvasW + y * grid.w + x] = [grid.rgb[i * 3] ?? 0, grid.rgb[i * 3 + 1] ?? 0, grid.rgb[i * 3 + 2] ?? 0];
      }
    }
  }
  return { w: canvasW, h: Math.max(1, grid.d), pix };
}

/** Half or quarter slices by majority. `times` 1 is half, 2 is quarter. Empty bottom slices are dropped. */
export function lodSheet(built: BuiltModel, times: 1 | 2): Raster {
  let grid = gridFromBuilt(built);
  for (let i = 0; i < times; i++) grid = downsample(grid);
  const planted = plantGrid(grid.occ, grid.rgb, grid.w, grid.h, grid.d);
  return sheetFromGrid({ w: grid.w, h: planted.h, d: grid.d, occ: planted.occ, rgb: planted.rgb });
}

/** Top-down blob. Rear is the top row, matching top.png. Alpha is the only channel that varies. */
export function shadowMap(built: BuiltModel): { w: number; h: number; alpha: Uint8Array } {
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const solid = new Uint8Array(w * h);
  const occ = occupancy(built);
  const alpha = new Uint8Array(w * h);
  if (!occ) return { w, h, alpha };
  for (let z = 0; z < built.d; z++) {
    for (let x = 0; x < built.w; x++) {
      for (let y = 0; y < built.h; y++) {
        if (!occ[(y * built.d + z) * built.w + x]) continue;
        solid[(built.d - 1 - z) * w + x] = 1;
        break;
      }
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = 99;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !solid[ny * w + nx]) continue;
          best = Math.min(best, Math.max(Math.abs(dx), Math.abs(dy)));
        }
      }
      const i = y * w + x;
      if (best === 0) alpha[i] = 210;
      else if (best === 1) alpha[i] = 110;
      else if (best === 2) alpha[i] = 48;
    }
  }
  return { w, h, alpha };
}

export function socketMeters(built: BuiltModel, sockets: readonly Socket[], meter = VOXEL_METER) {
  const scale = packMeter(meter);
  return sockets.map((socket) => ({
    name: socket.name,
    x: round1((socket.x + 0.5 - built.w / 2) * scale),
    y: round1((socket.y + 0.5) * scale),
    z: round1((socket.z + 0.5 - built.d / 2) * scale),
  }));
}

/** Meters per voxel for the pack. The editor stays in voxels. */
export function packMeter(value?: number) {
  if (value == null || !Number.isFinite(value)) return VOXEL_METER;
  return Math.min(1, Math.max(0.01, Math.round(value * 1000) / 1000));
}

export function sameColor(hex: number, target: number) {
  return (
    Math.abs(((hex >> 16) & 255) - ((target >> 16) & 255)) <= 1 &&
    Math.abs(((hex >> 8) & 255) - ((target >> 8) & 255)) <= 1 &&
    Math.abs((hex & 255) - (target & 255)) <= 1
  );
}

/** Preview only. The exported tint sheet stays white. */
export function recolorRaster(raster: Raster, from: number | null, to: number): Raster {
  if (from == null) return raster;
  const team: RGB = [(to >> 16) & 255, (to >> 8) & 255, to & 255];
  let changed = false;
  const pix = raster.pix.map((color) => {
    if (!color) return null;
    const hex = (color[0] << 16) | (color[1] << 8) | color[2];
    if (!sameColor(hex, from)) return color;
    changed = true;
    return team;
  });
  return changed ? { w: raster.w, h: raster.h, pix } : raster;
}

/** Slice indexes that contain a pixel. The sheet still reserves the empty ones. */
export function solidSlices(built: BuiltModel): number[] {
  const hits: number[] = [];
  built.slices.forEach((layer, index) => {
    if (layer?.pix.some(Boolean)) hits.push(index);
  });
  return hits;
}

export function sliceRects(built: BuiltModel) {
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  return built.slices.map((_, index) => ({ index, x: index * w, y: 0, w, h }));
}

/** Top-down footprint. Rear is the top row. White is a solid column. */
export function walkMap(built: BuiltModel): Raster {
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const pix: (RGB | null)[] = new Array(w * h).fill(null);
  const occ = occupancy(built);
  if (!occ) return { w, h, pix };
  for (let z = 0; z < built.d; z++) {
    for (let x = 0; x < built.w; x++) {
      for (let y = 0; y < built.h; y++) {
        if (!occ[(y * built.d + z) * built.w + x]) continue;
        pix[(built.d - 1 - z) * w + x] = [255, 255, 255];
        break;
      }
    }
  }
  return { w, h, pix };
}

/** Contact blob for each orthographic yaw frame. Same cells as the yaw sheet. */
export function yawShadow(built: BuiltModel, count: 8 | 16, outline = false) {
  const layout = yawLayout(built, count, outline);
  const { pad, cellW, cellH, pivotX, pivotY } = layout;
  const voxels = built.shell ? built.voxels.filter((voxel) => voxel.mask) : built.voxels;
  const alpha = new Uint8Array(cellW * count * cellH);
  for (let index = 0; index < count; index++) {
    const yaw = (index / count) * Math.PI * 2;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const solid = new Uint8Array(cellW * cellH);
    for (const voxel of voxels) {
      const rx = (voxel.x + 0.5 - built.w / 2) * cos + (voxel.z + 0.5 - built.d / 2) * sin;
      const x = pivotX + Math.round(rx);
      const y = pad + (cellH - pad * 2 - 1 - voxel.y);
      if (x < pad || y < pad || x >= cellW - pad || y >= cellH - pad) continue;
      solid[y * cellW + x] = 1;
    }
    const origin = index * cellW;
    for (let y = 0; y < cellH; y++) {
      for (let x = 0; x < cellW; x++) {
        let best = 99;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= cellW || ny >= cellH || !solid[ny * cellW + nx]) continue;
            best = Math.min(best, Math.max(Math.abs(dx), Math.abs(dy)));
          }
        }
        const i = y * (cellW * count) + origin + x;
        if (best === 0) alpha[i] = 210;
        else if (best === 1) alpha[i] = 110;
        else if (best === 2) alpha[i] = 48;
      }
    }
  }
  return { w: cellW * count, h: cellH, alpha, cellW, cellH, pivotX, pivotY };
}

/** Copy each socket to the other side of X. A center socket stays put. */
export function mirrorSockets(list: readonly Socket[], width: number): Socket[] {
  const next = list.map((socket) => ({ ...socket }));
  const occupied = new Set(list.map((socket) => `${socket.x},${socket.y},${socket.z}`));
  for (const socket of list) {
    const x = width - 1 - socket.x;
    if (x === socket.x) continue;
    const key = `${x},${socket.y},${socket.z}`;
    if (occupied.has(key)) continue;
    let name = `${socket.name}-m`;
    let n = 2;
    while (next.some((item) => item.name === name)) name = `${socket.name}-m${n++}`;
    next.push({ name, x, y: socket.y, z: socket.z });
    occupied.add(key);
  }
  return next;
}

export function engineReadme() {
  return [
    "Stackform engine pack.",
    "One pixel on a sheet is one voxel. model.glb, collision.json, sockets, and bevel.obj use the meter value in engine.json. Origin is the bottom center. Ground is Y = 0.",
    "",
    "slices.png — layers left to right, bottom to top. Layer i is layers[i] in engine.json. Row 0 is the front, low Z. Draw solidSlices and skip the rest. stackGap is one voxel of air between layers when you stack them. The sheet has no gap pixels.",
    "slices-shade.png — the same sheet with shade 0.2. Lower layers are cooler and darker. A glowing pixel stays full bright. slices.png is the flat color.",
    "",
    "yaw-8.png and yaw-16.png — orthographic side views. Frame 0 faces the front, toward -Z. Later frames step counterclockwise. yawCell.w and yawCell.h are one frame. Put image pixel (pivot[0], pivot[1]) on the ground at the origin. pivot[1] is the bottom edge.",
    "Godot: Sprite2D, centered off, offset = Vector2(-pivot[0], -pivot[1]). AnimatedSprite2D hframes is 8 or 16.",
    "Unity: the sprite pivot is (pivot[0] / yawCell.w, 0), measured from the bottom.",
    "",
    "yaw-8-shadow.png and yaw-16-shadow.png — same cells as the yaw sheets. Draw the matching frame on the ground under the sprite. They are not in the mesh.",
    "",
    "shadow.png, walk.png, and height.png — top-down, rear at the top, same as top.png. shadow is the contact blob. walk is white where a column is solid. height is white at full height.",
    "",
    "tint.png — white is the recolor slot. Multiply the team color in the game. The pack does not bake that color.",
    "emissive.png — same layout as slices. White stays unlit.",
    "normal-slices.png — same layout as slices. RGB is the exposed-face normal. 128 is zero. normal.png is the top-down height normal.",
    "model.vox — glow voxels are MagicaVoxel emit materials.",
    "collision.json — solid boxes in meters. Not the recast mesh.",
  ].join("\n");
}

