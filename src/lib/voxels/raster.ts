import type { Raster, RGB, ViewName } from "./types";

export function empty(w: number, h: number): Raster {
  return { w: Math.max(1, w), h: Math.max(1, h), pix: new Array(Math.max(1, w) * Math.max(1, h)).fill(null) };
}

export function at(r: Raster, x: number, y: number): RGB | null {
  if (x < 0 || y < 0 || x >= r.w || y >= r.h) return null;
  return r.pix[y * r.w + x] ?? null;
}

export function crop(r: Raster): Raster {
  let minX = r.w;
  let minY = r.h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      if (!r.pix[y * r.w + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return empty(1, 1);
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const out = empty(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) out.pix[y * w + x] = r.pix[(y + minY) * r.w + (x + minX)] ?? null;
  }
  return out;
}

export function flipX(r: Raster): Raster {
  const out = empty(r.w, r.h);
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) out.pix[y * r.w + (r.w - 1 - x)] = r.pix[y * r.w + x] ?? null;
  }
  return out;
}

export function rotateCW(r: Raster): Raster {
  const out = empty(r.h, r.w);
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const nx = r.h - 1 - y;
      const ny = x;
      out.pix[ny * out.w + nx] = r.pix[y * r.w + x] ?? null;
    }
  }
  return out;
}

export function rotateTurns(r: Raster, turns: number): Raster {
  let out = r;
  for (let i = 0; i < ((turns % 4) + 4) % 4; i++) out = rotateCW(out);
  return out;
}

export function scaleTo(r: Raster, w: number, h: number): Raster {
  w = Math.max(1, w);
  h = Math.max(1, h);
  if (r.w === w && r.h === h) return r;
  const out = empty(w, h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(r.h - 1, Math.floor(((y + 0.5) * r.h) / h));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(r.w - 1, Math.floor(((x + 0.5) * r.w) / w));
      out.pix[y * w + x] = r.pix[sy * r.w + sx] ?? null;
    }
  }
  return out;
}

export function padTo(
  r: Raster,
  w: number,
  h: number,
  ax: "center" | "left",
  ay: "top" | "bottom" | "center",
): Raster {
  const out = empty(w, h);
  const ox = ax === "center" ? Math.floor((w - r.w) / 2) : 0;
  const oy = ay === "bottom" ? h - r.h : ay === "center" ? Math.floor((h - r.h) / 2) : 0;
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const dx = x + ox;
      const dy = y + oy;
      if (dx >= 0 && dy >= 0 && dx < w && dy < h) out.pix[dy * w + dx] = r.pix[y * r.w + x] ?? null;
    }
  }
  return out;
}

export function fitHeight(r: Raster, H: number): Raster {
  if (r.h === H) return r;
  const ratio = r.h / H;
  if (ratio > 0.82 && ratio < 1.18) return padTo(r, r.w, H, "left", "bottom");
  return scaleTo(r, Math.max(1, Math.round((r.w * H) / r.h)), H);
}

export function shiftY(r: Raster, dy: number): Raster {
  if (!dy) return r;
  const out = empty(r.w, r.h);
  for (let y = 0; y < r.h; y++) {
    const sy = y - dy;
    if (sy < 0 || sy >= r.h) continue;
    for (let x = 0; x < r.w; x++) out.pix[y * r.w + x] = r.pix[sy * r.w + x] ?? null;
  }
  return out;
}

/** Fit a top or height image into w×h. A real aspect mismatch is scaled evenly and padded, nose pinned to the bottom. */
export function placePlan(r: Raster, w: number, h: number): { raster: Raster; padded: boolean } {
  if (r.w === w && r.h === h) return { raster: r, padded: false };
  const sx = w / r.w;
  const sy = h / r.h;
  const err = Math.abs(Math.log(sx) - Math.log(Math.max(sy, 1e-6)));
  if (err <= 0.04) return { raster: scaleTo(r, w, h), padded: false };
  const s = Math.min(sx, sy);
  const nw = Math.max(1, Math.min(w, Math.round(r.w * s)));
  const nh = Math.max(1, Math.min(h, Math.round(r.h * s)));
  const scaled = nw === r.w && nh === r.h ? r : scaleTo(r, nw, nh);
  return { raster: padTo(scaled, w, h, "center", "bottom"), padded: true };
}

/** Equal square frames in a horizontal strip: 2, 4, or 6. Null when it is just a wide sprite. */
export function equalFrames(sheet: Raster): Raster[] | null {
  const h = sheet.h;
  const w = sheet.w;
  if (h < 4 || w < h * 2 || w % h !== 0) return null;
  const n = w / h;
  if (n !== 2 && n !== 4 && n !== 6) return null;
  const frames: Raster[] = [];
  let filled = 0;
  for (let i = 0; i < n; i++) {
    const frame = empty(h, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < h; x++) {
        const pix = sheet.pix[y * w + (i * h + x)] ?? null;
        frame.pix[y * h + x] = pix;
        if (pix) filled++;
      }
    }
    frames.push(frame);
  }
  if (filled < h) return null;
  return frames;
}

function dist(a: RGB, b: RGB) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

export function rasterFromPixels(data: Uint8ClampedArray, w: number, h: number): Raster {
  const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
  const bump = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    const a = data[i + 3] ?? 0;
    const key = a < 24 ? "a" : `${(data[i] ?? 0) >> 3},${(data[i + 1] ?? 0) >> 3},${(data[i + 2] ?? 0) >> 3}`;
    const cur = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    cur.n++;
    if (key !== "a") {
      cur.r += data[i] ?? 0;
      cur.g += data[i + 1] ?? 0;
      cur.b += data[i + 2] ?? 0;
    }
    buckets.set(key, cur);
  };
  for (let x = 0; x < w; x++) {
    bump(x, 0);
    if (h > 1) bump(x, h - 1);
  }
  for (let y = 1; y < h - 1; y++) {
    bump(0, y);
    if (w > 1) bump(w - 1, y);
  }
  let bestKey = "a";
  let bestN = -1;
  for (const [k, v] of buckets) {
    if (v.n > bestN) {
      bestN = v.n;
      bestKey = k;
    }
  }
  const bgEntry = buckets.get(bestKey);
  const bg: RGB | null =
    bestKey === "a" || !bgEntry || bgEntry.n === 0
      ? null
      : [Math.round(bgEntry.r / bgEntry.n), Math.round(bgEntry.g / bgEntry.n), Math.round(bgEntry.b / bgEntry.n)];

  const out = empty(w, h);
  let kept = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = data[i + 3] ?? 0;
      if (a < 200) continue;
      const rgb: RGB = [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
      if (bg && dist(rgb, bg) < 28) continue;
      if (!bg && bestKey === "a") {
        /* alpha already handled */
      }
      out.pix[y * w + x] = rgb;
      kept++;
    }
  }
  if (kept < w * h * 0.004 && bg) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const a = data[i + 3] ?? 0;
        if (a < 200) continue;
        out.pix[y * w + x] = [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
      }
    }
  }
  return out;
}

export function stripOutline(r: Raster): Raster {
  const out: Raster = { w: r.w, h: r.h, pix: r.pix.slice() };
  const dark = (c: RGB) => c[0] + c[1] + c[2] < 96 && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) < 30;
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const c = r.pix[y * r.w + x];
      if (!c || !dark(c)) continue;
      const edge =
        !at(r, x - 1, y) || !at(r, x + 1, y) || !at(r, x, y - 1) || !at(r, x, y + 1);
      if (edge) out.pix[y * r.w + x] = null;
    }
  }
  return out;
}

type Comp = { minX: number; minY: number; maxX: number; maxY: number; area: number; mark: number };

export type Island = { raster: Raster; x: number; y: number };

export function splitSheet(src: Raster): Island[] {
  const r = crop(src);
  const seen = new Uint32Array(r.w * r.h);
  const comps: Comp[] = [];
  let mark = 0;
  const stack: number[] = [];
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const start = y * r.w + x;
      if (!r.pix[start] || seen[start]) continue;
      mark++;
      const comp: Comp = { minX: x, minY: y, maxX: x, maxY: y, area: 0, mark };
      stack.push(start);
      seen[start] = mark;
      while (stack.length) {
        const i = stack.pop() as number;
        const cx = i % r.w;
        const cy = (i - cx) / r.w;
        comp.area++;
        if (cx < comp.minX) comp.minX = cx;
        if (cy < comp.minY) comp.minY = cy;
        if (cx > comp.maxX) comp.maxX = cx;
        if (cy > comp.maxY) comp.maxY = cy;
        const nbs = [i - 1, i + 1, i - r.w, i + r.w];
        for (const n of nbs) {
          if (n < 0 || n >= seen.length || seen[n] || !r.pix[n]) continue;
          const nx = n % r.w;
          const ny = (n - nx) / r.w;
          if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
          seen[n] = mark;
          stack.push(n);
        }
      }
      comps.push(comp);
    }
  }
  if (!comps.length) return [];
  const largest = comps.reduce((m, c) => Math.max(m, c.area), 0);
  const kept = comps.filter((c) => c.area >= Math.max(24, largest * 0.045));
  const parent = kept.map((_, i) => i);
  const find = (i: number): number => {
    let p = i;
    while (parent[p] !== p) p = parent[p] as number;
    return p;
  };
  const box = (c: Comp) => ({ x0: c.minX, y0: c.minY, x1: c.maxX, y1: c.maxY, w: c.maxX - c.minX + 1, h: c.maxY - c.minY + 1 });
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      const a = box(kept[i] as Comp);
      const b = box(kept[j] as Comp);
      const hGap = Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1) - 1);
      const vGap = Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) - 1);
      const vOverlap = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + 1;
      const hOverlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
      const touch =
        (hGap <= 3 && vOverlap > 0.35 * Math.min(a.h, b.h)) ||
        (vGap <= 2 && hOverlap > 0.35 * Math.min(a.w, b.w));
      if (touch) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, Comp[]>();
  kept.forEach((c, i) => {
    const p = find(i);
    const list = groups.get(p) ?? [];
    list.push(c);
    groups.set(p, list);
  });
  const islands: Island[] = [];
  for (const group of groups.values()) {
    let minX = r.w;
    let minY = r.h;
    let maxX = 0;
    let maxY = 0;
    const marks = new Set(group.map((g) => g.mark));
    for (const g of group) {
      minX = Math.min(minX, g.minX);
      minY = Math.min(minY, g.minY);
      maxX = Math.max(maxX, g.maxX);
      maxY = Math.max(maxY, g.maxY);
    }
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const out = empty(w, h);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (!marks.has(seen[y * r.w + x] ?? 0)) continue;
        out.pix[(y - minY) * w + (x - minX)] = r.pix[y * r.w + x] ?? null;
      }
    }
    islands.push({ raster: crop(out), x: minX, y: minY });
  }
  islands.sort((a, b) => b.raster.w * b.raster.h - a.raster.w * a.raster.h);
  return islands;
}

export function rasterToCanvas(r: Raster, scale: number, canvas: HTMLCanvasElement) {
  const s = Math.max(1, scale);
  canvas.width = r.w * s;
  canvas.height = r.h * s;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const img = ctx.createImageData(r.w, r.h);
  for (let i = 0; i < r.pix.length; i++) {
    const p = r.pix[i];
    const o = i * 4;
    if (!p) {
      img.data[o + 3] = 0;
      continue;
    }
    img.data[o] = p[0];
    img.data[o + 1] = p[1];
    img.data[o + 2] = p[2];
    img.data[o + 3] = 255;
  }
  const tmp = document.createElement("canvas");
  tmp.width = r.w;
  tmp.height = r.h;
  tmp.getContext("2d")?.putImageData(img, 0, 0);
  ctx.drawImage(tmp, 0, 0, canvas.width, canvas.height);
}

/** Side, front, back, and top drawn from a horizontal stack. Nose is the low end of each slice. */
export function viewsFromSlices(slices: Raster[]): Partial<Record<ViewName, Raster>> {
  const layers = slices.filter((layer) => layer.w > 0 && layer.h > 0);
  if (!layers.length) return {};
  const H = layers.length;
  const W = Math.max(...layers.map((layer) => layer.w));
  const D = Math.max(...layers.map((layer) => layer.h));
  const side = empty(D, H);
  const front = empty(W, H);
  const back = empty(W, H);
  const top = empty(W, D);
  for (let y = 0; y < H; y++) {
    const layer = layers[y] as Raster;
    const iy = H - 1 - y;
    for (let z = 0; z < D; z++) {
      let sideColor: RGB | null = null;
      for (let x = 0; x < W; x++) {
        const color = z < layer.h && x < layer.w ? layer.pix[z * layer.w + x] : null;
        if (!color) continue;
        if (!sideColor) sideColor = color;
        const above = top.pix[(D - 1 - z) * W + x];
        if (!above) top.pix[(D - 1 - z) * W + x] = color;
        if (!front.pix[iy * W + x]) front.pix[iy * W + x] = color;
        back.pix[iy * W + (W - 1 - x)] = color;
      }
      if (sideColor) side.pix[iy * D + z] = sideColor;
    }
  }
  return { side, front, back, top };
}
