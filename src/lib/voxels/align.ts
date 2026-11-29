import { crop, shiftY } from "./raster";
import type { Raster, ViewName } from "./types";

type Cleaned = { raster: Raster; notes: string[]; rejected: boolean };

const VIEWS: ViewName[] = ["front", "back", "side", "sideRight", "top", "bottom", "height", "heightFront", "heightBack"];

/** Import-only cleanup. Library models are already aligned and skip this. */
export function finalizeViews(viewsIn: Partial<Record<ViewName, Raster>>): {
  views: Partial<Record<ViewName, Raster>>;
  topTurns: 0 | 1 | 2 | 3;
  noseRight: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  const views: Partial<Record<ViewName, Raster>> = {};
  for (const name of VIEWS) {
    const src = viewsIn[name];
    if (!src) continue;
    if (name === "heightFront" || name === "heightBack") {
      const next = crop(src);
      if (next.pix.some(Boolean)) views[name] = next;
      continue;
    }
    const cleaned = cleanSprite(src, name === "top" || name === "bottom" || name === "height" ? "plan" : "elevation");
    notes.push(...cleaned.notes);
    if (cleaned.rejected) continue;
    const next = crop(cleaned.raster);
    if (next.pix.some(Boolean)) views[name] = next;
  }

  let shifted = false;
  const side = views.side ?? views.sideRight;
  if (side && views.front) {
    const moved = alignWheels(views.front, side);
    if (moved) {
      views.front = moved;
      shifted = true;
    }
  }
  if (side && views.back) {
    const moved = alignWheels(views.back, side);
    if (moved) {
      views.back = moved;
      shifted = true;
    }
  }
  if (shifted) notes.push("Lined the dark wheels up with the side view.");

  let noseRight = false;
  if (views.side) {
    const guess = noseOnRight(views.side);
    if (guess) {
      noseRight = true;
      notes.push("Guessed the nose is on the right because that end is the low taper. Toggle it if the hood ends up at the back.");
    }
  }

  let topTurns: 0 | 1 | 2 | 3 = 0;
  const frontW = views.front?.w ?? views.back?.w ?? 0;
  const sideD = views.side?.w ?? views.sideRight?.w ?? 0;
  if (views.top && frontW && sideD) {
    const aspect = views.top.w / Math.max(1, views.top.h);
    const target = frontW / Math.max(1, sideD);
    const err0 = Math.abs(Math.log(aspect) - Math.log(target));
    const err1 = Math.abs(Math.log(1 / Math.max(aspect, 0.001)) - Math.log(target));
    if (err1 + 0.06 < err0) {
      topTurns = 1;
      notes.push("Turned the top 90° so the long side matches the side view.");
    }
  }
  if (views.top && narrowEnd(views.top, topTurns) === "rear") {
    topTurns = (((topTurns + 2) % 4) as 0 | 1 | 2 | 3);
    notes.push("Turned the top 180° so the narrow end, the nose, sits at the bottom.");
  }

  return { views, topTurns, noseRight, notes };
}

function cleanSprite(r: Raster, kind: "elevation" | "plan"): Cleaned {
  const notes: string[] = [];
  let cur = crop(r);
  const specks = dropLoose(cur);
  if (specks.dropped) notes.push("Dropped specks and caption pixels that were not part of the sprite.");
  cur = specks.raster;
  if (kind === "elevation") {
    const shadow = dropShadow(cur);
    if (shadow.dropped) notes.push("Dropped a ground shadow so it does not become cubes.");
    cur = crop(shadow.raster);
  }
  const rejected = looksThreeQuarter(cur);
  if (rejected) {
    notes.push("A view looks three-quarter, so it was left out. Draw it flat, square to the camera.");
  }
  return { raster: cur, notes, rejected };
}

function looksThreeQuarter(r: Raster): boolean {
  if (r.w < 8 || r.h < 8) return false;
  const left: number[] = [];
  const right: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < r.h; y++) {
    let min = -1;
    let max = -1;
    for (let x = 0; x < r.w; x++) {
      if (!r.pix[y * r.w + x]) continue;
      if (min < 0) min = x;
      max = x;
    }
    if (min < 0) continue;
    left.push(min);
    right.push(max);
    ys.push(y);
  }
  if (left.length < 8) return false;
  const drift = (edge: number[]) => Math.max(...edge) - Math.min(...edge);
  const slope = (edge: number[]) => {
    const n = edge.length;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      const x = ys[i] ?? i;
      const y = edge[i] ?? 0;
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const den = n * sxx - sx * sx;
    if (Math.abs(den) < 1e-6) return 0;
    return (n * sxy - sx * sy) / den;
  };
  const driftL = drift(left);
  const driftR = drift(right);
  const slopeL = slope(left);
  const slopeR = slope(right);
  return (
    driftL > r.w * 0.18 &&
    driftR > r.w * 0.18 &&
    Math.sign(slopeL) === Math.sign(slopeR) &&
    Math.abs(slopeL) > 0.15 &&
    Math.abs(slopeR) > 0.15
  );
}

function dropShadow(r: Raster): { raster: Raster; dropped: boolean } {
  const pix = r.pix.slice();
  const dark = (c: readonly [number, number, number]) => {
    const l = c[0] + c[1] + c[2];
    const s = Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
    return l < 180 && s < 36;
  };
  const rowWidth = (y: number) => {
    let n = 0;
    for (let x = 0; x < r.w; x++) if (pix[y * r.w + x]) n++;
    return n;
  };
  let dropped = false;
  let band = 0;
  const maxBand = Math.max(2, Math.round(r.h * 0.08));
  for (let y = r.h - 1; y >= 0 && band < maxBand; y--) {
    const w = rowWidth(y);
    if (!w) {
      band++;
      continue;
    }
    let darkN = 0;
    for (let x = 0; x < r.w; x++) {
      const p = pix[y * r.w + x];
      if (p && dark(p)) darkN++;
    }
    const above = rowWidth(Math.max(0, y - 2));
    if (darkN > w * 0.7 && w > above * 1.25 && w > r.w * 0.35) {
      for (let x = 0; x < r.w; x++) pix[y * r.w + x] = null;
      dropped = true;
      band++;
      continue;
    }
    break;
  }
  return { raster: { w: r.w, h: r.h, pix }, dropped };
}

type Comp = { area: number; minX: number; minY: number; maxX: number; maxY: number; mark: number };

function dropLoose(r: Raster): { raster: Raster; dropped: boolean } {
  const seen = new Int32Array(r.w * r.h);
  const comps: Comp[] = [];
  const stack: number[] = [];
  let mark = 0;
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const start = y * r.w + x;
      if (!r.pix[start] || seen[start]) continue;
      mark++;
      const comp: Comp = { area: 0, minX: x, minY: y, maxX: x, maxY: y, mark };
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
  if (comps.length < 2) return { raster: r, dropped: false };
  const main = comps.reduce((a, b) => (a.area >= b.area ? a : b));
  const drop = new Set<number>();
  for (const comp of comps) {
    if (comp.mark === main.mark) continue;
    const above = comp.maxY < main.minY - 1;
    const tiny = comp.area < Math.max(10, main.area * 0.02);
    const caption = above && comp.area < main.area * 0.35;
    if (tiny || caption) drop.add(comp.mark);
  }
  if (!drop.size) return { raster: r, dropped: false };
  const pix = r.pix.slice();
  for (let i = 0; i < pix.length; i++) {
    if (drop.has(seen[i] ?? 0)) pix[i] = null;
  }
  return { raster: { w: r.w, h: r.h, pix }, dropped: true };
}

function darkFoot(r: Raster): number | null {
  let n = 0;
  let sy = 0;
  const y0 = Math.floor(r.h * 0.45);
  for (let y = y0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const p = r.pix[y * r.w + x];
      if (!p) continue;
      const sat = Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2]);
      if (p[0] + p[1] + p[2] < 200 && sat < 48) {
        n++;
        sy += y;
      }
    }
  }
  if (n < 8) return null;
  return sy / n;
}

function alignWheels(view: Raster, side: Raster): Raster | null {
  const viewFoot = darkFoot(view);
  const sideFoot = darkFoot(side);
  if (viewFoot === null || sideFoot === null) return null;
  const dy = Math.round((sideFoot / side.h - viewFoot / view.h) * view.h);
  if (!dy || Math.abs(dy) > view.h * 0.2) return null;
  return shiftY(view, dy);
}

function meanEndHeight(r: Raster, end: "left" | "right"): number {
  const n = Math.max(1, Math.round(r.w * 0.18));
  const x0 = end === "left" ? 0 : r.w - n;
  let sum = 0;
  let cols = 0;
  for (let x = x0; x < x0 + n; x++) {
    let h = 0;
    for (let y = 0; y < r.h; y++) if (r.pix[y * r.w + x]) h++;
    if (h) {
      sum += h;
      cols++;
    }
  }
  return cols ? sum / cols : 0;
}

function tapersOutward(r: Raster, end: "left" | "right"): boolean {
  const n = Math.max(2, Math.round(r.w * 0.22));
  const outer = end === "left" ? 0 : r.w - 1;
  const inner = end === "left" ? n - 1 : r.w - n;
  const height = (x: number) => {
    let h = 0;
    for (let y = 0; y < r.h; y++) if (r.pix[y * r.w + x]) h++;
    return h;
  };
  const hOuter = height(outer);
  const hInner = height(inner);
  return hOuter > 0 && hInner > hOuter * 1.25;
}

function noseOnRight(side: Raster): boolean {
  const left = meanEndHeight(side, "left");
  const right = meanEndHeight(side, "right");
  if (!left || !right) return false;
  return right < left * 0.75 && tapersOutward(side, "right") && !tapersOutward(side, "left");
}

/** After the planned quarter-turns, is the narrow end at the nose (bottom) or the rear (top)? */
function narrowEnd(top: Raster, turns: 0 | 1 | 2 | 3): "nose" | "rear" | "even" {
  let r = top;
  for (let i = 0; i < turns; i++) r = rotateImported(r);
  const band = Math.max(1, Math.round(r.h * 0.2));
  const width = (y0: number) => {
    let max = 0;
    for (let y = y0; y < y0 + band && y < r.h; y++) {
      let n = 0;
      for (let x = 0; x < r.w; x++) if (r.pix[y * r.w + x]) n++;
      if (n > max) max = n;
    }
    return max;
  };
  const rear = width(0);
  const nose = width(r.h - band);
  if (!rear || !nose) return "even";
  if (rear < nose * 0.8) return "rear";
  return "even";
}

function rotateImported(r: Raster): Raster {
  const out: Raster = { w: r.h, h: r.w, pix: new Array(r.w * r.h).fill(null) };
  for (let y = 0; y < r.h; y++) {
    for (let x = 0; x < r.w; x++) {
      const nx = r.h - 1 - y;
      const ny = x;
      out.pix[ny * out.w + nx] = r.pix[y * r.w + x] ?? null;
    }
  }
  return out;
}
