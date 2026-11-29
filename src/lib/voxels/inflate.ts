import { fitHeight, padTo, scaleTo } from "./raster";
import type { AutoHeight, InflateMode, Raster, RGB } from "./types";

export type ShapeOpts = {
  inflate: InflateMode;
  pillow: number;
  dome: number;
  bodyBias: boolean;
  autoHeight: AutoHeight;
  colorCarve: boolean;
  front: Raster | null;
  back: Raster | null;
  heightFront: Raster | null;
  heightBack: Raster | null;
  pushes: readonly string[];
};

/** Fit a relief image onto the volume. White stays out. Black sinks in. */
export function fitRelief(raster: Raster | null, W: number, H: number): Raster | null {
  if (!raster || W < 1 || H < 1) return null;
  let next = raster.h === H ? raster : fitHeight(raster, H);
  if (next.w === W) return next;
  return next.w > W ? scaleTo(next, W, H) : padTo(next, W, H, "center", "bottom");
}

/** A grayscale relief. White is the near surface. Black sinks in. */
export function reliefRaster(src: Raster, mode: "bright" | "grass"): Raster {
  if (mode === "bright") {
    return {
      w: src.w,
      h: src.h,
      pix: src.pix.map((pixel) => (pixel ? gray(luma(pixel)) : null)),
    };
  }
  const solid = new Uint8Array(src.w * src.h);
  for (let i = 0; i < solid.length; i++) if (src.pix[i]) solid[i] = 1;
  const dist = grassMask(solid, src.w, src.h);
  let max = 1;
  for (let i = 0; i < dist.length; i++) if (solid[i] && dist[i]! > max) max = dist[i]!;
  return {
    w: src.w,
    h: src.h,
    pix: src.pix.map((pixel, i) => (pixel ? gray((dist[i]! / max) * 255) : null)),
  };
}

/**
 * Reshape a finished hull. Does nothing when every option is off, so an
 * untouched car stays the silhouette intersection.
 */
export function shapeVolume(
  occ: Uint8Array,
  rgb: Uint8Array,
  W: number,
  H: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
  opts: ShapeOpts,
): string[] {
  const notes: string[] = [];
  const idle =
    opts.inflate === "off" &&
    opts.pillow <= 0 &&
    opts.dome <= 0 &&
    !opts.bodyBias &&
    opts.autoHeight === "off" &&
    !opts.colorCarve &&
    opts.pushes.length === 0 &&
    !opts.heightFront &&
    !opts.heightBack;
  if (idle || W < 1 || H < 1 || D < 1) return notes;

  const needGrass = opts.inflate === "puffy" || opts.pillow > 0 || opts.dome > 0;
  const grass = needGrass ? columnGrass(occ, W, H, D, index) : null;
  let maxG = 1;
  if (grass) for (let i = 0; i < grass.length; i++) if (grass[i]! > maxG) maxG = grass[i]!;

  if (opts.inflate !== "off" || opts.pillow > 0 || opts.dome > 0 || opts.bodyBias) {
    let changed = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const zs = occupied(occ, x, y, D, index);
        if (!zs.length) continue;
        const g = grass ? grass[y * W + x]! : 1;
        const len = zs[zs.length - 1]! - zs[0]! + 1;
        const want = wanted(len, g, maxG, y, H, D, W, opts);
        const mid = (zs[0]! + zs[zs.length - 1]!) / 2;
        let a2 = Math.round(mid - (want - 1) / 2);
        let b2 = a2 + want - 1;
        if (a2 < 0) {
          b2 -= a2;
          a2 = 0;
        }
        if (b2 >= D) {
          a2 -= b2 - (D - 1);
          b2 = D - 1;
        }
        if (a2 < 0) a2 = 0;
        changed += paintSpan(occ, rgb, x, y, zs, a2, b2, D, index);
      }
    }
    if (changed > 0) {
      if (opts.inflate === "flat") notes.push("Flat inflate gave every column the same depth.");
      if (opts.inflate === "puffy") notes.push("Puffy inflate set thickness from the distance to the silhouette.");
      if (opts.pillow > 0) notes.push("Pillow thinned the edge of the silhouette.");
      if (opts.dome > 0) notes.push("Dome kept the middle thicker.");
      if (opts.bodyBias) notes.push("Body regions thinned the head and the feet.");
    }
  }

  const mode = opts.autoHeight === "grass" ? "grass" : "bright";
  const frontRelief = opts.heightFront ?? (opts.autoHeight !== "off" && opts.front ? reliefRaster(opts.front, mode) : null);
  const mirrorBack = !opts.heightBack && !opts.back && !!frontRelief;
  const backRelief = opts.heightBack ?? (opts.back && opts.autoHeight !== "off" ? reliefRaster(opts.back, mode) : null);
  if (frontRelief || backRelief) {
    let cut = 0;
    for (let y = 0; y < H; y++) {
      const iy = H - 1 - y;
      for (let x = 0; x < W; x++) {
        const frontN = insetOf(frontRelief, x, iy, D);
        const backN = mirrorBack ? frontN : insetOf(backRelief, x, iy, D);
        if (!frontN && !backN) continue;
        cut += cutEnds(occ, x, y, frontN, backN, D, index);
      }
    }
    if (cut > 0) notes.push("Front and back height cut the nose and the tail. White stays out. Black sinks in.");
  }

  if (opts.pushes.length) {
    const tally = new Map<string, number>();
    for (const key of opts.pushes) tally.set(key, (tally.get(key) ?? 0) + 1);
    let moved = 0;
    for (const [key, n] of tally) {
      const parts = key.split(",");
      const end = parts[0] === "b" ? "back" : "front";
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      moved += cutEnds(occ, x, y, end === "front" ? n : 0, end === "back" ? n : 0, D, index);
    }
    if (moved > 0) notes.push("Push and pull moved the end of a column.");
  }

  if (opts.colorCarve) {
    let carved = 0;
    for (let y = 0; y < H; y++) {
      const iy = H - 1 - y;
      for (let x = 0; x < W; x++) {
        const zs = occupied(occ, x, y, D, index);
        if (zs.length < 2) continue;
        const nose = zs[0]!;
        if (far(rgbAt(rgb, index(x, y, nose)), sample(opts.front, x, iy))) {
          occ[index(x, y, nose)] = 0;
          carved++;
        }
        const rest = occupied(occ, x, y, D, index);
        const tail = rest[rest.length - 1];
        if (rest.length >= 2 && tail !== undefined && far(rgbAt(rgb, index(x, y, tail)), sample(opts.back, x, iy))) {
          occ[index(x, y, tail)] = 0;
          carved++;
        }
      }
    }
    if (carved > 0) notes.push("A surface cube whose color matched neither face was cut.");
  }

  return notes;
}

function wanted(len: number, grass: number, maxG: number, y: number, H: number, D: number, W: number, opts: ShapeOpts) {
  let want = len;
  if (opts.inflate === "flat") want = Math.max(1, Math.min(D, Math.round(Math.min(W, H) * 0.22)));
  else if (opts.inflate === "puffy") want = Math.max(1, Math.min(D, Math.round(Math.max(1, grass))));
  if (opts.dome > 0 && maxG > 0) want = Math.round(want + (D - want) * opts.dome * (grass / maxG));
  if (opts.pillow > 0) {
    const band = Math.max(1, opts.pillow * 4);
    if (grass < band) want = Math.max(1, Math.round(want * (0.34 + 0.66 * (grass / band))));
  }
  if (opts.bodyBias) {
    const t = H <= 1 ? 0.5 : y / (H - 1);
    want = Math.max(1, Math.round(want * (0.62 + 0.38 * Math.sin(Math.PI * t))));
  }
  return Math.max(1, Math.min(D, want));
}

function occupied(occ: Uint8Array, x: number, y: number, D: number, index: (x: number, y: number, z: number) => number) {
  const zs: number[] = [];
  for (let z = 0; z < D; z++) if (occ[index(x, y, z)]) zs.push(z);
  return zs;
}

function paintSpan(
  occ: Uint8Array,
  rgb: Uint8Array,
  x: number,
  y: number,
  zs: number[],
  a2: number,
  b2: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
) {
  const a = zs[0]!;
  const b = zs[zs.length - 1]!;
  if (a2 === a && b2 === b && zs.length === b - a + 1) return 0;
  const pick = (z: number) => {
    let best = zs[0]!;
    let bestD = Math.abs(z - best);
    for (const item of zs) {
      const dist = Math.abs(z - item);
      if (dist < bestD) {
        best = item;
        bestD = dist;
      }
    }
    return best;
  };
  let changed = 0;
  for (let z = 0; z < D; z++) {
    const i = index(x, y, z);
    const keep = z >= a2 && z <= b2;
    if (!keep) {
      if (occ[i]) {
        occ[i] = 0;
        changed++;
      }
      continue;
    }
    if (!occ[i]) {
      const src = index(x, y, pick(z));
      occ[i] = 1;
      rgb[i * 3] = rgb[src * 3] ?? 0;
      rgb[i * 3 + 1] = rgb[src * 3 + 1] ?? 0;
      rgb[i * 3 + 2] = rgb[src * 3 + 2] ?? 0;
      changed++;
    }
  }
  return changed;
}

function cutEnds(
  occ: Uint8Array,
  x: number,
  y: number,
  frontN: number,
  backN: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
) {
  const zs = occupied(occ, x, y, D, index);
  if (zs.length < 2 || (frontN <= 0 && backN <= 0)) return 0;
  const frontCut = Math.min(Math.max(0, frontN), zs.length - 1);
  const backCut = Math.min(Math.max(0, backN), zs.length - 1 - frontCut);
  let cut = 0;
  for (const z of zs.slice(0, frontCut)) {
    occ[index(x, y, z)] = 0;
    cut++;
  }
  for (const z of zs.slice(zs.length - backCut)) {
    occ[index(x, y, z)] = 0;
    cut++;
  }
  return cut;
}

function insetOf(raster: Raster | null, x: number, iy: number, D: number) {
  if (!raster || iy < 0 || iy >= raster.h || x < 0 || x >= raster.w) return 0;
  const pixel = raster.pix[iy * raster.w + x];
  if (!pixel) return 0;
  const light = luma(pixel) / 255;
  return Math.round((1 - light) * (D - 1) * 0.5);
}

function sample(raster: Raster | null, x: number, iy: number): RGB | null {
  if (!raster || iy < 0 || iy >= raster.h || x < 0 || x >= raster.w) return null;
  return raster.pix[iy * raster.w + x] ?? null;
}

function far(voxel: RGB, face: RGB | null) {
  if (!face) return false;
  return Math.abs(voxel[0] - face[0]) + Math.abs(voxel[1] - face[1]) + Math.abs(voxel[2] - face[2]) > 150;
}

function rgbAt(rgb: Uint8Array, i: number): RGB {
  return [rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0];
}

function luma(color: RGB) {
  return color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114;
}

function gray(value: number): RGB {
  const c = Math.max(0, Math.min(255, Math.round(value)));
  return [c, c, c];
}

function columnGrass(
  occ: Uint8Array,
  W: number,
  H: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
) {
  const solid = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      for (let z = 0; z < D; z++) {
        if (occ[index(x, y, z)]) {
          solid[y * W + x] = 1;
          break;
        }
      }
    }
  }
  return grassMask(solid, W, H);
}

function grassMask(solid: Uint8Array, W: number, H: number) {
  const dist = new Float32Array(W * H);
  const queue: number[] = [];
  let anyEmpty = false;
  for (let i = 0; i < solid.length; i++) {
    if (solid[i]) dist[i] = 1e9;
    else {
      dist[i] = 0;
      queue.push(i);
      anyEmpty = true;
    }
  }
  if (!anyEmpty) {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) dist[y * W + x] = Math.min(x, y, W - 1 - x, H - 1 - y) + 1;
    }
    return dist;
  }
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++]!;
    const x = i % W;
    const y = (i - x) / W;
    const next = dist[i]! + 1;
    const step = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) return;
      const j = ny * W + nx;
      if (dist[j]! <= next) return;
      dist[j] = next;
      queue.push(j);
    };
    step(x - 1, y);
    step(x + 1, y);
    step(x, y - 1);
    step(x, y + 1);
  }
  return dist;
}
