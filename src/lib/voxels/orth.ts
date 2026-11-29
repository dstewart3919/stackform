import { crop } from "./raster";
import type { Raster, RGB } from "./types";

function copy(color: RGB): RGB {
  return [color[0], color[1], color[2]];
}

function same(a: RGB, b: RGB) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function luma(color: RGB) {
  return color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114;
}

function pale(color: RGB) {
  return luma(color) > 185 && color[1] > 150 && color[2] > 150;
}

function skinTone(color: RGB) {
  return (
    color[0] > 170 &&
    color[1] > 120 &&
    color[2] > 90 &&
    color[2] < 240 &&
    color[0] + 15 >= color[1] &&
    color[1] > color[2]
  );
}

function mode(colors: RGB[]): RGB | null {
  const tally = new Map<string, { n: number; color: RGB }>();
  for (const color of colors) {
    const key = `${color[0]},${color[1]},${color[2]}`;
    const hit = tally.get(key);
    if (hit) hit.n++;
    else tally.set(key, { n: 1, color });
  }
  let best: RGB | null = null;
  let count = 0;
  for (const item of tally.values()) {
    if (item.n > count) {
      count = item.n;
      best = item.color;
    }
  }
  return best;
}

function doubled(side: Raster) {
  if (side.w % 2 || side.h % 2) return false;
  for (let y = 0; y < side.h; y += 2) {
    for (let x = 0; x < side.w; x += 2) {
      const a = side.pix[y * side.w + x];
      const b = side.pix[y * side.w + x + 1];
      const c = side.pix[(y + 1) * side.w + x];
      if (!a && !b && !c) continue;
      if (!a || !b || !c || !same(a, b) || !same(a, c)) return false;
    }
  }
  return true;
}

/** People read taller than they are long. Everything else is a vehicle or prop. */
export function classifySide(side: Raster): "vehicle" | "figure" {
  return side.h > side.w * 0.9 ? "figure" : "vehicle";
}

function columnRuns(side: Raster, y: number) {
  const runs: { start: number; end: number }[] = [];
  let start = -1;
  for (let x = 0; x <= side.w; x++) {
    const on = x < side.w && !!side.pix[y * side.w + x];
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      runs.push({ start, end: x - 1 });
      start = -1;
    }
  }
  return runs;
}

/**
 * Front, back, top, and bottom from one side sprite.
 * Nose is left. Top and bottom put the rear on the first row.
 * Bottom uses the same footprint as top, so it recolors the belly without carving it.
 */
export function viewsFromSide(
  side: Raster,
  kind: "vehicle" | "figure" = classifySide(side),
  widthOverride = 0,
) {
  const H = side.h;
  const D = side.w;
  const chunk = doubled(side);
  const rowCount = new Array<number>(H).fill(0);
  const colCount = new Array<number>(D).fill(0);
  const roof: (RGB | null)[] = new Array(D).fill(null);
  const belly: (RGB | null)[] = new Array(D).fill(null);
  let minX = D;
  let maxX = -1;
  let maxRow = 1;
  const seen: RGB[] = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < D; x++) {
      const pixel = side.pix[y * D + x];
      if (!pixel) continue;
      rowCount[y]++;
      colCount[x]++;
      if (!roof[x]) roof[x] = pixel;
      belly[x] = pixel;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      seen.push(pixel);
    }
    if (rowCount[y] > maxRow) maxRow = rowCount[y];
  }
  const length = Math.max(1, maxX - minX + 1);
  const body = mode(seen) ?? [80, 80, 80];
  const upper: RGB[] = [];
  for (let y = 0; y < Math.floor(H * 0.62); y++) {
    for (let x = 0; x < D; x++) {
      const pixel = side.pix[y * D + x];
      if (pixel && !same(pixel, body) && luma(pixel) > luma(body) + 18) upper.push(pixel);
    }
  }
  const glass = mode(upper);
  let light: RGB | null = null;
  let lamp: RGB | null = null;
  for (const color of seen) {
    if (luma(color) > 190 && (!light || luma(color) > luma(light))) light = color;
    if (color[0] > 140 && color[0] > color[1] + 28 && color[0] > color[2] + 20) {
      if (!lamp || color[0] > lamp[0]) lamp = color;
    }
  }
  if (light && same(light, body)) light = null;
  const low: RGB[] = [];
  for (let y = Math.floor(H * 0.7); y < H; y++) {
    for (let x = 0; x < D; x++) {
      const pixel = side.pix[y * D + x];
      if (pixel) low.push(pixel);
    }
  }
  let wheel: RGB | null = null;
  let wheelScore = Infinity;
  const lowMode = mode(low);
  for (const color of low) {
    const score = luma(color);
    if (score < wheelScore - 8 && (!lowMode || !same(color, lowMode) || score < luma(body) - 25)) {
      wheelScore = score;
      wheel = color;
    }
  }
  if (wheel && luma(wheel) > luma(body) - 10) wheel = null;

  let skin: RGB | null = null;
  let skinScore = 0;
  if (kind === "figure") {
    const tally = new Map<string, { n: number; color: RGB }>();
    for (let y = 0; y < Math.floor(H * 0.45); y++) {
      for (let x = 0; x < D; x++) {
        const pixel = side.pix[y * D + x];
        if (!pixel || !skinTone(pixel)) continue;
        const key = `${pixel[0]},${pixel[1]},${pixel[2]}`;
        const hit = tally.get(key);
        if (hit) hit.n++;
        else tally.set(key, { n: 1, color: pixel });
      }
    }
    for (const item of tally.values()) {
      if (item.n > skinScore) {
        skinScore = item.n;
        skin = item.color;
      }
    }
  }

  let width: number;
  const opaqueRows = rowCount.filter((count) => count > 0).length || H;
  if (widthOverride > 0) {
    width = widthOverride;
  } else {
    width = kind === "figure" ? Math.round(H * 0.4) : Math.round(Math.min(length * 0.42, opaqueRows * 0.95));
    width = Math.max(kind === "figure" ? 8 : 10, Math.min(48, width));
    if (chunk && width % 2) width++;
  }

  const endColors = (y: number, end: "front" | "back") => {
    const reach = Math.max(chunk ? 4 : 2, Math.round(length * 0.16));
    const from = end === "front" ? minX : Math.max(minX, maxX - reach);
    const to = end === "front" ? Math.min(maxX, minX + reach) : maxX;
    const colors: RGB[] = [];
    for (let x = from; x <= to; x++) {
      const pixel = side.pix[y * D + x];
      if (pixel) colors.push(pixel);
    }
    return colors;
  };

  const elevation = (end: "front" | "back"): Raster => {
    const pix: (RGB | null)[] = new Array(width * H).fill(null);
    const paint = (x: number, y: number, color: RGB) => {
      if (x < 0 || x >= width || y < 0 || y >= H) return;
      pix[y * width + x] = copy(color);
    };
    for (let y = 0; y < H; y++) {
      if (!rowCount[y]) continue;
      const runs = columnRuns(side, y);
      const split =
        kind === "vehicle" &&
        y > H * 0.62 &&
        runs.length >= 2 &&
        rowCount[y] < maxRow * 0.55;
      const colors = endColors(y, end);
      const rowColors = rowPixels(side, y);
      const paintColors = rowColors.filter((item) => {
        if (glass && same(item, glass)) return false;
        if (light && same(item, light)) return false;
        return true;
      });
      const color = mode(paintColors) ?? mode(rowColors) ?? mode(colors) ?? body;
      if (split && wheel) {
        const block = Math.max(chunk ? 4 : 3, Math.round(width * 0.22));
        for (let x = 0; x < block; x++) paint(x, y, wheel);
        for (let x = width - block; x < width; x++) paint(x, y, wheel);
        continue;
      }
      if (kind === "figure" && runs.length >= 2 && y > H * 0.58) {
        const block = Math.max(chunk ? 4 : 3, Math.round(width * 0.22));
        const leg = (run: { start: number; end: number }) => {
          const cols: RGB[] = [];
          for (let x = run.start; x <= run.end; x++) {
            const pixel = side.pix[y * D + x];
            if (pixel) cols.push(pixel);
          }
          return mode(cols) ?? color;
        };
        const left = leg(runs[0]!);
        const right = leg(runs[runs.length - 1]!);
        for (let x = 0; x < block; x++) paint(x, y, left);
        for (let x = width - block; x < width; x++) paint(x, y, right);
        continue;
      }
      const frac = Math.sqrt(rowCount[y] / maxRow);
      let span = Math.round(width * (kind === "figure" ? 0.5 + 0.5 * frac : 0.7 + 0.3 * frac));
      span = Math.max(chunk ? 4 : 3, Math.min(width, span));
      if (chunk && span % 2) span++;
      const x0 = Math.floor((width - span) / 2);
      for (let x = x0; x < x0 + span; x++) paint(x, y, color);
      const noseGlass = (() => {
        if (!glass) return false;
        let seen = 0;
        let hit = 0;
        for (let x = 0; x < D && seen < (chunk ? 12 : 8); x++) {
          const pixel = side.pix[y * D + x];
          if (!pixel) continue;
          seen++;
          if (same(pixel, glass)) hit++;
        }
        return hit >= (chunk ? 4 : 3);
      })();
      if (kind === "vehicle" && glass && rowColors.some((item) => same(item, glass)) && (y < H * 0.36 || noseGlass)) {
        const pad = Math.max(chunk ? 2 : 1, Math.round(span * 0.16));
        for (let x = x0 + pad; x < x0 + span - pad; x++) paint(x, y, glass);
      }
      if (kind === "figure" && skin && y < H * 0.4 && rowColors.some((item) => same(item, skin)) && !same(color, skin)) {
        const pad = Math.max(chunk ? 2 : 1, Math.round(span * 0.22));
        for (let x = x0 + pad; x < x0 + span - pad; x++) paint(x, y, skin);
      }
      if (kind === "vehicle" && y > H * 0.42 && y < H * 0.78) {
        const lampColor = end === "back" ? lamp ?? light : light;
        if (lampColor && colors.some((item) => same(item, lampColor))) {
          const block = Math.max(chunk ? 2 : 1, Math.round(span * 0.14));
          const inset = Math.max(block, Math.round(span * 0.22));
          for (let x = x0 + inset; x < x0 + inset + block; x++) paint(x, y, lampColor);
          for (let x = x0 + span - inset - block; x < x0 + span - inset; x++) paint(x, y, lampColor);
        }
      }
    }
    return { w: width, h: H, pix };
  };

  const top = blank(width, D);
  const bottom = blank(width, D);
  let maxCol = 1;
  for (const count of colCount) if (count > maxCol) maxCol = count;
  const wheelCol = new Array<boolean>(D).fill(false);
  if (kind === "vehicle" && wheel) {
    for (let y = Math.floor(H * 0.62); y < H; y++) {
      if (!rowCount[y] || rowCount[y] >= maxRow * 0.55) continue;
      const runs = columnRuns(side, y);
      if (runs.length < 2) continue;
      for (const run of runs) {
        for (let x = run.start; x <= run.end; x++) wheelCol[x] = true;
      }
    }
  }
  for (let x = 0; x < D; x++) {
    if (!colCount[x] || !roof[x]) continue;
    const row = D - 1 - x;
    const frac = colCount[x] / maxCol;
    const fromNose = Math.min(x - minX, maxX - x) / Math.max(1, length);
    const endTaper = fromNose < 0.14 ? 0.58 + (fromNose / 0.14) * 0.42 : 1;
    let span = Math.round(width * endTaper * (kind === "figure" ? 0.42 + 0.58 * frac : 0.78 + 0.22 * frac));
    span = Math.max(chunk ? 4 : 2, Math.min(width, span));
    if (chunk && span % 2) span--;
    const x0 = Math.floor((width - span) / 2);
    let edge = roof[x];
    const glassCol = !!(glass && edge && same(edge, glass));
    if (glassCol && glass) {
      for (let y = 0; y < H; y++) {
        const pixel = side.pix[y * D + x];
        if (pixel && !same(pixel, glass)) {
          edge = pixel;
          break;
        }
      }
    }
    for (let ix = x0; ix < x0 + span; ix++) {
      let color = roof[x]!;
      if (glassCol && edge) {
        const pad = Math.max(chunk ? 2 : 1, Math.round(span * 0.16));
        const local = ix - x0;
        if (local < pad || local >= span - pad) color = edge;
      }
      top.pix[row * width + ix] = copy(color);
      const bellyColor = belly[x] ?? roof[x];
      if (bellyColor) bottom.pix[row * width + ix] = copy(bellyColor);
    }
  }
  if (kind === "vehicle" && wheel) {
    const block = Math.max(chunk ? 4 : 3, Math.round(width * 0.2));
    for (let x = 0; x < D; x++) {
      if (!wheelCol[x]) continue;
      const row = D - 1 - x;
      for (let ix = 0; ix < block; ix++) {
        top.pix[row * width + ix] = copy(wheel);
        top.pix[row * width + (width - 1 - ix)] = copy(wheel);
      }
    }
  }
  // Belly keeps the top's footprint exactly, so it cannot carve the hull.
  for (let i = 0; i < top.pix.length; i++) {
    if (!top.pix[i]) bottom.pix[i] = null;
    else if (!bottom.pix[i]) bottom.pix[i] = copy(top.pix[i]!);
  }
  return { front: elevation("front"), back: elevation("back"), top, bottom };
}

function blank(w: number, h: number): Raster {
  return { w, h, pix: new Array(w * h).fill(null) };
}

function rowPixels(side: Raster, y: number) {
  const colors: RGB[] = [];
  for (let x = 0; x < side.w; x++) {
    const pixel = side.pix[y * side.w + x];
    if (pixel) colors.push(pixel);
  }
  return colors;
}

/** Underside for a model that already has a top. The mask stays the top's mask. */
export function undersideFromTop(side: Raster, top: Raster): Raster {
  const pix: (RGB | null)[] = new Array(top.w * top.h).fill(null);
  const belly: (RGB | null)[] = new Array(side.w).fill(null);
  for (let x = 0; x < side.w; x++) {
    for (let y = 0; y < side.h; y++) {
      const pixel = side.pix[y * side.w + x];
      if (pixel) belly[x] = pixel;
    }
  }
  for (let row = 0; row < top.h; row++) {
    const column = Math.min(side.w - 1, Math.max(0, top.h - 1 - row));
    const color = belly[column];
    for (let x = 0; x < top.w; x++) {
      const pixel = top.pix[row * top.w + x];
      if (!pixel) continue;
      pix[row * top.w + x] = color ? copy(color) : copy(pixel);
    }
  }
  return { w: top.w, h: top.h, pix };
}

function flipY(raster: Raster): Raster {
  const pix: (RGB | null)[] = new Array(raster.w * raster.h);
  for (let y = 0; y < raster.h; y++) {
    for (let x = 0; x < raster.w; x++) pix[(raster.h - 1 - y) * raster.w + x] = raster.pix[y * raster.w + x] ?? null;
  }
  return { w: raster.w, h: raster.h, pix };
}

function meanSpan(raster: Raster, y0: number, y1: number) {
  let n = 0;
  let sum = 0;
  for (let y = y0; y < y1; y++) {
    let a = -1;
    let b = -1;
    for (let x = 0; x < raster.w; x++) {
      if (!raster.pix[y * raster.w + x]) continue;
      if (a < 0) a = x;
      b = x;
    }
    if (a >= 0) {
      n++;
      sum += b - a + 1;
    }
  }
  return n ? sum / n : 0;
}

/** Narrow end is the nose. The plan we keep has that nose on the bottom row. */
function noseAtBottom(raster: Raster) {
  const band = Math.max(2, Math.round(raster.h * 0.12));
  const head = meanSpan(raster, 0, band);
  const tail = meanSpan(raster, raster.h - band, raster.h);
  if (head > 0 && head < tail * 0.92) return flipY(raster);
  return raster;
}

function darken(raster: Raster): Raster {
  const pix = raster.pix.map((pixel) => {
    if (!pixel) return null;
    return [
      Math.max(8, Math.round(pixel[0] * 0.28)),
      Math.max(8, Math.round(pixel[1] * 0.28)),
      Math.max(8, Math.round(pixel[2] * 0.28)),
    ] as RGB;
  });
  return { w: raster.w, h: raster.h, pix };
}

/**
 * A top-down sprite becomes a side, a front, a back, and a dark underside.
 * The sprite itself stays the top. Nose is the narrow end, parked at the bottom of the plan.
 */
export function viewsFromPlan(plan: Raster, kind: "car" | "bike" = "car") {
  const top = noseAtBottom(crop(plan));
  const side = sideFromPlan(top, kind);
  const made = viewsFromSide(side, "vehicle", top.w);
  return { side, front: made.front, back: made.back, top, bottom: darken(top) };
}

function sideFromPlan(top: Raster, kind: "car" | "bike"): Raster {
  const D = top.h;
  const W = top.w;
  const H =
    kind === "bike"
      ? Math.max(16, Math.min(40, Math.round(W * 0.9)))
      : Math.max(14, Math.min(36, Math.round(W * 0.5)));
  const pix: (RGB | null)[] = new Array(D * H).fill(null);
  const paint = (x: number, y: number, color: RGB) => {
    if (x < 0 || x >= D || y < 0 || y >= H) return;
    pix[y * D + x] = copy(color);
  };
  type Station = { body: RGB; glass: RGB | null; wheel: boolean };
  const stations: (Station | null)[] = new Array(D).fill(null);
  let darkest: RGB | null = null;
  for (let y = 0; y < D; y++) {
    const colors: RGB[] = [];
    for (let x = 0; x < W; x++) {
      const pixel = top.pix[y * W + x];
      if (pixel) colors.push(pixel);
    }
    if (!colors.length) continue;
    let dark: RGB | null = null;
    for (const color of colors) {
      if (!dark || luma(color) < luma(dark)) dark = color;
    }
    if (dark && (!darkest || luma(dark) < luma(darkest))) darkest = dark;
    const bodyColors = colors.filter((color) => !dark || luma(color) > luma(dark) + 18);
    const body = mode(bodyColors.length ? bodyColors : colors) ?? colors[0]!;
    const center: RGB[] = [];
    for (let x = Math.floor(W * 0.3); x < Math.ceil(W * 0.7); x++) {
      const pixel = top.pix[y * W + x];
      if (pixel) center.push(pixel);
    }
    const mid = mode(center);
    const glass = mid && pale(mid) && !same(mid, body) ? mid : null;
    const darkCount = colors.filter((color) => luma(color) < 100).length;
    const wheel = darkCount > colors.length * 0.28 && darkCount > W * 0.12;
    stations[D - 1 - y] = { body, glass, wheel };
  }

  let cab0 = D;
  let cab1 = -1;
  for (let x = 0; x < D; x++) {
    if (!stations[x]?.glass) continue;
    if (x < cab0) cab0 = x;
    if (x > cab1) cab1 = x;
  }
  const wheelTop = Math.round(H * (kind === "bike" ? 0.62 : 0.68));
  const wheelColor = darkest ?? ([30, 30, 32] as RGB);

  for (let x = 0; x < D; x++) {
    const station = stations[x];
    if (!station) continue;
    const t = x / Math.max(1, D - 1);
    const inCab = cab1 > cab0 && x >= cab0 && x <= cab1;
    const before = cab1 > cab0 && x < cab0;
    let roof = kind === "bike" ? (t > 0.32 && t < 0.72 ? 0.74 : 0.46) : 0.46;
    if (kind === "car") {
      if (inCab) roof = 0.9;
      else if (before) roof = t < 0.06 ? 0.4 : 0.5;
      else if (cab1 > cab0) roof = t > 0.94 ? 0.4 : 0.52;
      else if (t < 0.06) roof = 0.4;
      else if (t < 0.3) roof = 0.5;
      else if (t < 0.42) roof = 0.5 + ((t - 0.3) / 0.12) * 0.4;
      else if (t < 0.68) roof = 0.9;
      else if (t < 0.8) roof = 0.9 - ((t - 0.68) / 0.12) * 0.38;
      else if (t < 0.94) roof = 0.52;
      else roof = 0.4;
    }
    const y0 = Math.round(H * (1 - roof));
    for (let y = y0; y < wheelTop; y++) {
      const local = (y - y0) / Math.max(1, wheelTop - y0);
      let color = station.body;
      const into = inCab ? (x - cab0) / Math.max(1, cab1 - cab0) : 0;
      if (inCab && station.glass && local > 0.14 && local < 0.62) color = station.glass;
      if (inCab && station.glass && local >= 0.62 && local < 0.88 && into > 0.18 && into < 0.82) color = station.glass;
      paint(x, y, color);
    }
    if (t < 0.07 || t > 0.93) {
      for (let y = wheelTop; y < Math.round(H * 0.86); y++) paint(x, y, station.body);
    }
  }

  const marks: { start: number; end: number }[] = [];
  let start = -1;
  for (let x = 0; x <= D; x++) {
    const on = x < D && !!stations[x]?.wheel;
    if (on && start < 0) start = x;
    if (!on && start >= 0) {
      marks.push({ start, end: x - 1 });
      start = -1;
    }
  }
  const short = marks.filter((run) => run.end - run.start < D * 0.35 && run.start > D * 0.12 && run.end < D * 0.88);
  short.sort((a, b) => b.end - b.start - (a.end - a.start));
  let chosen = short.slice(0, 2);
  if (kind === "car" || chosen.length < 2) {
    const span = Math.max(3, Math.round(D * (kind === "bike" ? 0.08 : 0.12)));
    const a = Math.round(D * (kind === "bike" ? 0.18 : 0.16));
    const b = Math.round(D * (kind === "bike" ? 0.68 : 0.7));
    chosen = [
      { start: a, end: Math.min(D - 1, a + span) },
      { start: b, end: Math.min(D - 1, b + span) },
    ];
  }
  for (const run of chosen) {
    for (let x = run.start; x <= run.end; x++) {
      for (let y = wheelTop; y < H; y++) paint(x, y, wheelColor);
    }
  }
  return { w: D, h: H, pix };
}

/**
 * A front-facing creature. The sprite stays the front.
 * Side, back, top, and bottom are the other orthographic directions.
 */
export function viewsFromFront(src: Raster) {
  const front = crop(src);
  const depth = Math.max(6, Math.min(36, Math.round(front.w * (front.h > front.w * 1.35 ? 0.46 : 0.7))));
  return {
    front,
    back: backFromFront(front),
    side: sideFromFront(front, depth),
    top: planFromFront(front, depth),
    bottom: darken(planFromFront(front, depth)),
  };
}

function bodyColor(colors: RGB[]): RGB {
  const vivid = colors.filter((color) => luma(color) > 36);
  const pool = vivid.length >= 2 ? vivid : colors;
  return mode(pool) ?? colors[0]!;
}

function sideFromFront(front: Raster, depth: number): Raster {
  const pix: (RGB | null)[] = new Array(depth * front.h).fill(null);
  let maxRow = 1;
  const counts: number[] = [];
  for (let y = 0; y < front.h; y++) {
    let n = 0;
    for (let x = 0; x < front.w; x++) if (front.pix[y * front.w + x]) n++;
    counts.push(n);
    if (n > maxRow) maxRow = n;
  }
  for (let y = 0; y < front.h; y++) {
    if (!counts[y]) continue;
    const colors: RGB[] = [];
    for (let x = 0; x < front.w; x++) {
      const pixel = front.pix[y * front.w + x];
      if (pixel) colors.push(pixel);
    }
    const color = bodyColor(colors);
    const frac = Math.sqrt((counts[y] ?? 0) / maxRow);
    let span = Math.round(depth * (0.5 + 0.5 * frac));
    span = Math.max(3, Math.min(depth, span));
    if ((depth - span) % 2 === 1 && span > 3) span -= 1;
    const x0 = (depth - span) / 2;
    for (let x = x0; x < x0 + span; x++) pix[y * depth + x] = copy(color);
  }
  return { w: depth, h: front.h, pix };
}

function backFromFront(front: Raster): Raster {
  const pix: (RGB | null)[] = new Array(front.w * front.h).fill(null);
  for (let y = 0; y < front.h; y++) {
    const colors: RGB[] = [];
    for (let x = 0; x < front.w; x++) {
      const pixel = front.pix[y * front.w + x];
      if (pixel) colors.push(pixel);
    }
    if (!colors.length) continue;
    const body = bodyColor(colors);
    const tally = new Map<string, number>();
    for (const color of colors) {
      const key = `${color[0]},${color[1]},${color[2]}`;
      tally.set(key, (tally.get(key) ?? 0) + 1);
    }
    for (let x = 0; x < front.w; x++) {
      const pixel = front.pix[y * front.w + x];
      if (!pixel) continue;
      const key = `${pixel[0]},${pixel[1]},${pixel[2]}`;
      const uncommon = (tally.get(key) ?? 0) < Math.max(2, colors.length * 0.36);
      const apart =
        Math.abs(pixel[0] - body[0]) + Math.abs(pixel[1] - body[1]) + Math.abs(pixel[2] - body[2]) > 72;
      const base = uncommon && apart ? body : pixel;
      pix[y * front.w + x] = [
        Math.max(0, Math.round(base[0] * 0.72)),
        Math.max(0, Math.round(base[1] * 0.7)),
        Math.max(0, Math.round(base[2] * 0.78)),
      ];
    }
  }
  return { w: front.w, h: front.h, pix };
}

function planFromFront(front: Raster, depth: number): Raster {
  const pix: (RGB | null)[] = new Array(front.w * depth).fill(null);
  for (let x = 0; x < front.w; x++) {
    const colors: RGB[] = [];
    for (let y = 0; y < front.h; y++) {
      const pixel = front.pix[y * front.w + x];
      if (pixel) colors.push(pixel);
    }
    if (!colors.length) continue;
    const color = bodyColor(colors);
    for (let row = 0; row < depth; row++) pix[row * front.w + x] = copy(color);
  }
  return { w: front.w, h: depth, pix };
}
