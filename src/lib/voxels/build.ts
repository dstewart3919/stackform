import { crop, fitHeight, flipX, padTo, placePlan, rotateTurns, scaleTo, stripOutline } from "./raster";
import type { BuiltModel, Fit, ModelSource, RGB, Raster, SurfaceVoxel, ViewName } from "./types";
import { DEFAULT_FIT } from "./types";

const MAX_AXIS = 96;

const FACE_NX = 1;
const FACE_PX = 2;
const FACE_NY = 4;
const FACE_PY = 8;
const FACE_NZ = 16;
const FACE_PZ = 32;

function prep(r: Raster | undefined, fit: Fit): Raster | null {
  if (!r) return null;
  let out = r;
  if (fit.stripOutline) out = stripOutline(out);
  out = crop(out);
  if (!out.pix.some(Boolean)) return null;
  return out;
}

function suggestNote(warnings: string[], message: string) {
  if (!warnings.includes(message)) warnings.push(message);
}

export function buildModel(source: ModelSource, fitIn: Fit): BuiltModel {
  const fit: Fit = { ...DEFAULT_FIT, ...fitIn };
  if (source.kind === "slices" && source.slices && source.slices.length) {
    return buildFromSlices(source.name, source.slices, fit);
  }
  return buildFromViews(source.name, source.views ?? {}, fit, source.notes);
}

function buildFromSlices(name: string, slices: Raster[], fit: Fit): BuiltModel {
  const warnings: string[] = [];
  let layers = trimLayers(slices.map((slice) => (fit.stripOutline ? stripOutline(slice) : slice)));
  if (!layers.length) {
    return blank(name, "slices", fit.shell, ["No opaque pixels in the slice layers."]);
  }
  let W = Math.max(...layers.map((slice) => slice.w));
  let D = Math.max(...layers.map((slice) => slice.h));
  let H = layers.length;
  if (layers.some((slice) => slice.w !== W || slice.h !== D)) {
    suggestNote(warnings, "Layer sizes differed, so each one was centered on the largest slice.");
  }
  const limit = Math.max(W, H, D);
  if (limit > MAX_AXIS) {
    const scale = MAX_AXIS / limit;
    W = Math.max(1, Math.round(W * scale));
    D = Math.max(1, Math.round(D * scale));
    const nextH = Math.max(1, Math.round(H * scale));
    layers = scaleLayerCount(layers, nextH).map((layer) => scaleTo(layer, W, D));
    H = layers.length;
    suggestNote(warnings, `Scaled to ${W}×${H}×${D} so the mesh stays light.`);
  } else {
    layers = layers.map((layer) => (layer.w === W && layer.h === D ? layer : padTo(layer, W, D, "center", "center")));
  }
  const occ = new Uint8Array(W * H * D);
  const rgb = new Uint8Array(W * H * D * 3);
  let solid = 0;
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;
  for (let y = 0; y < H; y++) {
    const layer = layers[y] as Raster;
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const p = layer.pix[z * W + x];
        if (!p) continue;
        const i = index(x, y, z);
        occ[i] = 1;
        rgb[i * 3] = p[0];
        rgb[i * 3 + 1] = p[1];
        rgb[i * 3 + 2] = p[2];
        solid++;
      }
    }
  }
  const { voxels, surface } = surfaceFromOcc(occ, rgb, W, H, D, fit.shell, (x, y, z, face) => {
    const i = index(x, y, z);
    const c: RGB = [rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0];
    if (face === "py") return c;
    return shadeRgb(c, face);
  });
  if (!solid) warnings.push("No opaque pixels in the slice layers.");
  else if (layers.length > 1) warnings.push("Split layers stay. Only cubes buried on all six sides are dropped.");
  return {
    name,
    w: W,
    h: H,
    d: D,
    kind: "slices",
    shell: fit.shell,
    solid,
    surface,
    skipped: fit.shell ? solid - surface : 0,
    warnings,
    voxels: fit.shell ? voxels : voxels,
    slices: sliceSheets(occ, rgb, W, H, D),
  };
}

function scaleLayerCount(layers: Raster[], nextH: number): Raster[] {
  const out: Raster[] = [];
  for (let y = 0; y < nextH; y++) {
    const sy = Math.min(layers.length - 1, Math.floor(((y + 0.5) * layers.length) / nextH));
    out.push(layers[sy] as Raster);
  }
  return out;
}

type FaceKey = "nx" | "px" | "ny" | "py" | "nz" | "pz";

function buildFromViews(
  name: string,
  viewsIn: Partial<Record<ViewName, Raster>>,
  fit: Fit,
  notes: string[],
): BuiltModel {
  const warnings = [...notes];
  let front = prep(viewsIn.front, fit);
  let back = prep(viewsIn.back, fit);
  let side = prep(viewsIn.side, fit);
  let sideRight = prep(viewsIn.sideRight, fit);
  let top = prep(viewsIn.top, fit);

  if (fit.noseRight && side) side = flipX(side);
  if (fit.noseRight && sideRight) sideRight = flipX(sideRight);
  if (fit.flipFrontX && front) front = flipX(front);
  if (fit.flipBackX && back) back = flipX(back);
  const turns = (((fit.topTurns % 4) + 4) % 4) as 0 | 1 | 2 | 3;
  if (top && turns) top = rotateTurns(top, turns);

  const heightSources = [front, back, side, sideRight].filter((v): v is Raster => !!v);
  if (!front && !back && !side && !sideRight && !top) {
    return blank(name, "views", fit.shell, ["Add a front, side, or top view."]);
  }
  if (heightSources.length === 0 && top) {
    const built = buildFromSlices(name, [top], fit);
    built.warnings.unshift("Only a top view — extruded one cube tall.");
    return built;
  }

  let H = Math.max(...heightSources.map((r) => r.h), 1);
  if (front) front = fitHeight(front, H);
  if (back) back = fitHeight(back, H);
  if (side) side = fitHeight(side, H);
  if (sideRight) sideRight = fitHeight(sideRight, H);
  H = Math.max(front?.h ?? 0, back?.h ?? 0, side?.h ?? 0, sideRight?.h ?? 0, 1);

  let W = Math.max(front?.w ?? 0, back?.w ?? 0);
  let D = Math.max(side?.w ?? 0, sideRight?.w ?? 0);
  if (!W && top) W = turns % 2 === 1 ? top.h : top.w;
  if (!D && top) D = turns % 2 === 1 ? top.w : top.h;
  if (!W || !D) {
    if (!D && W) {
      D = W;
      suggestNote(warnings, "No side view — depth follows the front width.");
    } else if (!W && D) {
      W = Math.max(8, Math.round(D * 0.42));
      suggestNote(warnings, "No front view — width is estimated from the side.");
    } else {
      return blank(name, "views", fit.shell, ["Need at least two of front, side, and top."]);
    }
  }

  if (front && front.w !== W) front = padTo(front, W, H, "center", "bottom");
  if (back && back.w !== W) back = padTo(back, W, H, "center", "bottom");
  if (side && side.w !== D) side = side.w > D ? scaleTo(side, D, H) : padTo(side, D, H, "center", "bottom");
  if (sideRight && sideRight.w !== D) {
    sideRight = sideRight.w > D ? scaleTo(sideRight, D, H) : padTo(sideRight, D, H, "center", "bottom");
  }

  let height: Raster | null = prep(viewsIn.height, fit);
  if (height && turns) height = rotateTurns(height, turns);

  if (top) {
    const placed = placePlan(top, W, D);
    top = placed.raster;
    if (placed.padded) {
      suggestNote(
        warnings,
        "Top view was fit evenly and padded, not stretched. Red pixels on Kept were drawn but clipped.",
      );
    }
  } else {
    suggestNote(warnings, "No top view — the side and front are extruded through each other.");
  }
  if (height) {
    const placed = placePlan(height, W, D);
    height = placed.raster;
    suggestNote(warnings, "Height map: white is full height, black drops the column, empty pixels are ignored.");
  }

  const limit = Math.max(W, H, D);
  if (limit > MAX_AXIS) {
    const s = MAX_AXIS / limit;
    const nW = Math.max(1, Math.round(W * s));
    const nH = Math.max(1, Math.round(H * s));
    const nD = Math.max(1, Math.round(D * s));
    if (front) front = scaleTo(front, nW, nH);
    if (back) back = scaleTo(back, nW, nH);
    if (side) side = scaleTo(side, nD, nH);
    if (sideRight) sideRight = scaleTo(sideRight, nD, nH);
    if (top) top = scaleTo(top, nW, nD);
    if (height) height = scaleTo(height, nW, nD);
    W = nW;
    H = nH;
    D = nD;
    suggestNote(warnings, `Scaled to ${W}×${H}×${D} so the mesh stays light.`);
  }

  const zy = side ?? sideRight;
  const xz = top;

  const occ = new Uint8Array(W * H * D);
  const rgb = new Uint8Array(W * H * D * 3);
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;

  const sample = (r: Raster | null, x: number, y: number): RGB | null => {
    if (!r || x < 0 || y < 0 || x >= r.w || y >= r.h) return null;
    return r.pix[y * r.w + x] ?? null;
  };

  const rowMask = (r: Raster | null, iy: number): Uint8Array | null => {
    if (!r) return null;
    const mask = new Uint8Array(Math.max(r.w, W));
    if (iy < 0 || iy >= r.h) return mask;
    for (let x = 0; x < r.w; x++) mask[x] = r.pix[iy * r.w + x] ? 1 : 0;
    return mask;
  };

  for (let y = 0; y < H; y++) {
    const iy = H - 1 - y;
    const frontRow = rowMask(front, iy);
    const backRow = rowMask(back, iy);
    const frontSdf = frontRow ? sdf1(frontRow, W) : null;
    const backSdf = backRow ? sdf1(backRow, W) : null;
    for (let z = 0; z < D; z++) {
      const sp = sample(zy, z, iy);
      const rp = side && sideRight ? sample(sideRight, z, iy) : sp;
      if (zy && !sp) continue;
      if (side && sideRight && !rp) continue;
      const t = D <= 1 ? 0 : z / (D - 1);
      for (let x = 0; x < W; x++) {
        if (!crossSection(frontSdf, backSdf, x, t, !!front, !!back)) continue;
        const tp = xz ? sample(xz, x, D - 1 - z) : ([1, 1, 1] as RGB);
        if (xz && !tp) continue;
        if (height && !heightAllows(height, x, z, y, H, D)) continue;
        if (!front && !back && !zy) continue;
        const i = index(x, y, z);
        occ[i] = 1;
        const fp = sample(front ?? back, x, iy);
        const base = tp && xz ? tp : fp ? fp : sp;
        if (base && !(base[0] === 1 && base[1] === 1 && base[2] === 1 && !xz)) {
          rgb[i * 3] = base[0];
          rgb[i * 3 + 1] = base[1];
          rgb[i * 3 + 2] = base[2];
        } else if (fp) {
          rgb[i * 3] = fp[0];
          rgb[i * 3 + 1] = fp[1];
          rgb[i * 3 + 2] = fp[2];
        } else if (sp) {
          rgb[i * 3] = sp[0];
          rgb[i * 3 + 1] = sp[1];
          rgb[i * 3 + 2] = sp[2];
        }
      }
    }
  }

  if (fit.carveBelly) {
    const opened = openBelly(occ, side ?? sideRight, W, H, D, index);
    if (opened > 0) {
      suggestNote(warnings, "Opened the belly between the wheels. Turn it off if this shape should sit on a solid hull.");
    }
  }
  const pared = clampFloatingRuns(occ, side ?? sideRight, front ?? back, top, W, H, D, index);
  if (pared > 0) {
    suggestNote(
      warnings,
      "A thin part in front of a wider body stays the width it has in the top view. The front view cannot separate a barrel from the turret behind it.",
    );
  }
  if (fit.shell && fit.skin > 1) peelToSkin(occ, W, H, D, fit.skin, index);

  let solid = 0;
  for (let i = 0; i < occ.length; i++) if (occ[i]) solid++;

  if (!solid) {
    warnings.push("These views don't intersect. Flip the nose, turn the top, or unmirror the back.");
  }

  const { voxels, surface } = surfaceFromOcc(occ, rgb, W, H, D, fit.shell, (x, y, z, face) => {
    const iy = H - 1 - y;
    if (face === "py") return sample(top, x, D - 1 - z) ?? rgbAt(rgb, index(x, y, z));
    if (face === "ny") return darken(sample(top, x, D - 1 - z) ?? rgbAt(rgb, index(x, y, z)), 0.55);
    if (face === "nz") return sample(front, x, iy) ?? sample(back, x, iy) ?? rgbAt(rgb, index(x, y, z));
    if (face === "pz") return sample(back, x, iy) ?? sample(front, x, iy) ?? rgbAt(rgb, index(x, y, z));
    if (face === "nx") return sample(side, z, iy) ?? sample(sideRight, z, iy) ?? rgbAt(rgb, index(x, y, z));
    return sample(sideRight, z, iy) ?? sample(side, z, iy) ?? rgbAt(rgb, index(x, y, z));
  });

  const kept = zy ? agreement(zy, occ, W, H, D, index) : undefined;
  if (kept && clippedRatio(kept) > 0.08) {
    suggestNote(warnings, "The side and the other views disagree. Red on Kept was drawn but not built.");
  }

  return {
    name,
    w: W,
    h: H,
    d: D,
    kind: "views",
    shell: fit.shell,
    solid,
    surface,
    skipped: fit.shell ? Math.max(0, solid - surface) : 0,
    warnings,
    voxels,
    slices: sliceSheets(occ, rgb, W, H, D),
    kept,
  };
}

function trimLayers(layers: Raster[]): Raster[] {
  let start = 0;
  let end = layers.length;
  while (start < end && !layers[start]?.pix.some(Boolean)) start++;
  while (end > start && !layers[end - 1]?.pix.some(Boolean)) end--;
  return layers.slice(start, end);
}

function sdf1(mask: Uint8Array, n: number): Float32Array {
  const out = new Float32Array(n);
  const INF = n + 2;
  const emptyL = new Float32Array(n);
  const emptyR = new Float32Array(n);
  const occL = new Float32Array(n);
  const occR = new Float32Array(n);
  let lastE = -INF;
  let lastO = -INF;
  for (let x = 0; x < n; x++) {
    if (!mask[x]) lastE = x;
    if (mask[x]) lastO = x;
    emptyL[x] = x - lastE;
    occL[x] = x - lastO;
  }
  lastE = INF;
  lastO = INF;
  for (let x = n - 1; x >= 0; x--) {
    if (!mask[x]) lastE = x;
    if (mask[x]) lastO = x;
    emptyR[x] = lastE - x;
    occR[x] = lastO - x;
  }
  for (let x = 0; x < n; x++) {
    out[x] = mask[x] ? Math.min(emptyL[x] ?? INF, emptyR[x] ?? INF) : -Math.min(occL[x] ?? INF, occR[x] ?? INF);
  }
  return out;
}

function crossSection(
  frontSdf: Float32Array | null,
  backSdf: Float32Array | null,
  x: number,
  t: number,
  hasFront: boolean,
  hasBack: boolean,
): boolean {
  if (hasFront && hasBack && frontSdf && backSdf) {
    return (1 - t) * (frontSdf[x] ?? -1) + t * (backSdf[x] ?? -1) > 0;
  }
  if (hasFront && frontSdf) return (frontSdf[x] ?? -1) > 0;
  if (hasBack && backSdf) return (backSdf[x] ?? -1) > 0;
  return true;
}

function heightAllows(height: Raster, x: number, z: number, y: number, H: number, D: number): boolean {
  const iy = D - 1 - z;
  if (iy < 0 || iy >= height.h || x < 0 || x >= height.w) return true;
  const p = height.pix[iy * height.w + x];
  if (!p) return true;
  const luma = (p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114) / 255;
  return y < Math.round(luma * H);
}

function rowSpan(front: Raster, iy: number): number {
  if (iy < 0 || iy >= front.h) return 0;
  let x0 = front.w;
  let x1 = -1;
  for (let x = 0; x < front.w; x++) {
    if (!front.pix[iy * front.w + x]) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
  }
  return x1 >= x0 ? x1 - x0 + 1 : 0;
}

function sheetInFront(front: Raster | null, y0: number, y1: number): boolean {
  if (!front) return false;
  let inside = 0;
  for (let y = y0; y <= y1; y++) inside = Math.max(inside, rowSpan(front, y));
  if (inside < 8) return false;
  const above = rowSpan(front, y0 - 1);
  const below = rowSpan(front, y1 + 1);
  return above <= inside * 0.45 && below <= inside * 0.45;
}

function clampFloatingRuns(
  occ: Uint8Array,
  side: Raster | null,
  front: Raster | null,
  top: Raster | null,
  W: number,
  H: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
): number {
  if (!side || !top || side.w < D || side.h < H || top.w < W) return 0;
  const columns: { y0: number; y1: number }[][] = [];
  for (let z = 0; z < D; z++) {
    const col: { y0: number; y1: number }[] = [];
    let y = 0;
    while (y < side.h) {
      while (y < side.h && !side.pix[y * side.w + z]) y++;
      if (y >= side.h) break;
      const y0 = y;
      while (y < side.h && side.pix[y * side.w + z]) y++;
      col.push({ y0, y1: y - 1 });
    }
    columns.push(col);
  }
  const spanW = new Int16Array(D);
  const span0 = new Int16Array(D);
  const span1 = new Int16Array(D);
  for (let z = 0; z < D; z++) {
    const iy = D - 1 - z;
    if (iy < 0 || iy >= top.h) continue;
    let x0 = W;
    let x1 = -1;
    for (let x = 0; x < W; x++) {
      if (!top.pix[iy * top.w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
    }
    if (x1 < x0) continue;
    span0[z] = x0;
    span1[z] = x1;
    spanW[z] = x1 - x0 + 1;
  }
  const seen = columns.map((col) => col.map(() => false));
  let removed = 0;
  for (let z0 = 0; z0 < D; z0++) {
    const origin = columns[z0] ?? [];
    for (let r = 0; r < origin.length; r++) {
      if (seen[z0]?.[r]) continue;
      const start = origin[r];
      const below0 = origin[r + 1];
      if (!start || !below0 || below0.y0 - start.y1 - 1 < 2) continue;
      const runH = start.y1 - start.y0 + 1;
      if (runH > 6) continue;
      const span: { z: number; y0: number; y1: number }[] = [];
      let z = z0;
      let run = start;
      let idx = r;
      while (z < D) {
        const flags = seen[z];
        if (flags) flags[idx] = true;
        span.push({ z, y0: run.y0, y1: run.y1 });
        const nextZ = z + 1;
        const col = columns[nextZ];
        if (!col) break;
        let found = -1;
        for (let i = 0; i < col.length; i++) {
          if (seen[nextZ]?.[i]) continue;
          const q = col[i];
          const under = col[i + 1];
          if (!q || !under) continue;
          const gap = under.y0 - q.y1 - 1;
          const qh = q.y1 - q.y0 + 1;
          if (gap < 1 || qh > runH + 2) continue;
          if (Math.min(run.y1, q.y1) - Math.max(run.y0, q.y0) < 0) continue;
          found = i;
          break;
        }
        if (found < 0) break;
        z = nextZ;
        idx = found;
        run = col[found] ?? run;
      }
      let bodyH = 0;
      for (const s of span) {
        const col = columns[s.z] ?? [];
        for (const q of col) {
          if (q.y0 <= s.y1) continue;
          bodyH = Math.max(bodyH, q.y1 - q.y0 + 1);
          break;
        }
      }
      if (bodyH < Math.max(8, runH * 2)) continue;
      if (sheetInFront(front, start.y0, start.y1)) continue;
      const narrowCap = Math.max(runH * 3, 8);
      const narrow = span.filter((s) => (spanW[s.z] ?? 0) > 0 && (spanW[s.z] ?? 0) <= narrowCap);
      if (narrow.length < 3) continue;
      let minW = W;
      for (const s of narrow) minW = Math.min(minW, spanW[s.z] ?? W);
      const tight = narrow.filter((s) => (spanW[s.z] ?? 0) <= minW + 1);
      if (tight.length < 3 || minW > narrowCap) continue;
      let x0 = 0;
      let x1 = W - 1;
      for (const s of tight) {
        x0 = Math.max(x0, span0[s.z] ?? 0);
        x1 = Math.min(x1, span1[s.z] ?? W - 1);
      }
      if (x1 < x0) continue;
      const foot = x1 - x0 + 1;
      for (const s of span) {
        const wide = (spanW[s.z] ?? 0) > foot * 2;
        if (!wide && (spanW[s.z] ?? 0) > 0 && (spanW[s.z] ?? 0) <= foot * 2) {
          for (let iy = s.y1 + 1; iy < H; iy++) {
            const y = H - 1 - iy;
            if (y < 0) continue;
            for (let x = 0; x < W; x++) {
              const at = index(x, y, s.z);
              if (!occ[at]) continue;
              occ[at] = 0;
              removed++;
            }
          }
        }
        if (wide) {
          for (let iy = s.y0; iy <= s.y1; iy++) {
            const y = H - 1 - iy;
            if (y < 0 || y >= H) continue;
            for (let x = 0; x < W; x++) {
              if (x >= x0 && x <= x1) continue;
              const at = index(x, y, s.z);
              if (!occ[at]) continue;
              occ[at] = 0;
              removed++;
            }
          }
        }
        if (foot >= 3 && runH >= 3 && foot <= 8 && runH <= 8) {
          let minX = W;
          let maxX = -1;
          let minY = H;
          let maxY = -1;
          const cells: number[] = [];
          for (let iy = s.y0; iy <= s.y1; iy++) {
            const y = H - 1 - iy;
            if (y < 0 || y >= H) continue;
            for (let x = 0; x < W; x++) {
              const at = index(x, y, s.z);
              if (!occ[at]) continue;
              cells.push(at);
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
          if (maxX - minX >= 2 && maxY - minY >= 2) {
            for (let iy = s.y0; iy <= s.y1; iy++) {
              const y = H - 1 - iy;
              for (let x = 0; x < W; x++) {
                const corner = (x === minX || x === maxX) && (y === minY || y === maxY);
                if (!corner) continue;
                const at = index(x, y, s.z);
                if (!occ[at]) continue;
                occ[at] = 0;
                removed++;
              }
            }
          }
        }
      }
    }
  }
  return removed;
}

function openBelly(
  occ: Uint8Array,
  side: Raster | null,
  W: number,
  H: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
): number {
  if (!side || side.w < 6 || side.h < 6) return 0;
  const feet = new Int16Array(Math.min(D, side.w));
  const cols = feet.length;
  for (let z = 0; z < cols; z++) {
    let h = 0;
    for (let y = side.h - 1; y >= 0; y--) {
      if (!side.pix[y * side.w + z]) break;
      h++;
    }
    feet[z] = h;
  }
  const positive = [...feet].filter((h) => h > 0).sort((a, b) => a - b);
  if (positive.length < cols * 0.4) return 0;
  const median = positive[Math.floor(positive.length / 2)] ?? 0;
  if (median <= 0 || median > H * 0.35) return 0;
  const wheelMin = Math.max(median + 2, Math.ceil(median * 1.7));
  const isWheel = [...feet].map((h) => h >= wheelMin);
  const clusters: { lo: number; hi: number }[] = [];
  let i = 0;
  while (i < cols) {
    if (!isWheel[i]) {
      i++;
      continue;
    }
    const lo = i;
    while (i < cols && isWheel[i]) i++;
    clusters.push({ lo, hi: i - 1 });
  }
  const real = clusters.filter((c) => {
    const w = c.hi - c.lo + 1;
    return w >= 2 && w <= Math.max(4, Math.round(cols * 0.28));
  });
  if (real.length < 2) return 0;
  const z0 = (real[0]?.hi ?? 0) + 1;
  const z1 = (real[real.length - 1]?.lo ?? 0) - 1;
  if (z1 < z0) return 0;
  const hits: number[] = [];
  for (let y = 0; y < median && y < H; y++) {
    for (let z = z0; z <= z1 && z < D; z++) {
      if (isWheel[z]) continue;
      for (let x = 0; x < W; x++) {
        const at = index(x, y, z);
        if (occ[at]) hits.push(at);
      }
    }
  }
  let occupied = 0;
  for (let i = 0; i < occ.length; i++) if (occ[i]) occupied++;
  if (!hits.length || (occupied > 0 && hits.length > occupied * 0.18)) return 0;
  for (const at of hits) occ[at] = 0;
  return hits.length;
}

function peelToSkin(
  occ: Uint8Array,
  W: number,
  H: number,
  D: number,
  skin: number,
  index: (x: number, y: number, z: number) => number,
) {
  const dist = new Uint8Array(occ.length);
  const q: number[] = [];
  const on = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < D && occ[index(x, y, z)] ? 1 : 0;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        if (!on(x, y, z)) continue;
        if (on(x - 1, y, z) && on(x + 1, y, z) && on(x, y - 1, z) && on(x, y + 1, z) && on(x, y, z - 1) && on(x, y, z + 1)) {
          continue;
        }
        const i = index(x, y, z);
        dist[i] = 1;
        q.push(i);
      }
    }
  }
  for (let qi = 0; qi < q.length; qi++) {
    const i = q[qi] ?? 0;
    const d = dist[i] ?? 0;
    if (d >= skin) continue;
    const x = i % W;
    const rest = (i - x) / W;
    const z = rest % D;
    const y = (rest - z) / D;
    const nbs: [number, number, number][] = [
      [x - 1, y, z],
      [x + 1, y, z],
      [x, y - 1, z],
      [x, y + 1, z],
      [x, y, z - 1],
      [x, y, z + 1],
    ];
    for (const [nx, ny, nz] of nbs) {
      if (!on(nx, ny, nz)) continue;
      const ni = index(nx, ny, nz);
      if (dist[ni]) continue;
      dist[ni] = d + 1;
      q.push(ni);
    }
  }
  for (let i = 0; i < occ.length; i++) {
    if (occ[i] && ((dist[i] ?? 0) === 0 || (dist[i] ?? 0) > skin)) occ[i] = 0;
  }
}

function agreement(
  side: Raster,
  occ: Uint8Array,
  W: number,
  H: number,
  D: number,
  index: (x: number, y: number, z: number) => number,
): Raster {
  const pix: (RGB | null)[] = new Array(side.w * side.h).fill(null);
  for (let z = 0; z < side.w; z++) {
    for (let iy = 0; iy < side.h; iy++) {
      const drawn = side.pix[iy * side.w + z];
      if (!drawn) continue;
      const y = H - 1 - iy;
      let hit = false;
      if (y >= 0 && y < H && z < D) {
        for (let x = 0; x < W; x++) {
          if (occ[index(x, y, z)]) {
            hit = true;
            break;
          }
        }
      }
      pix[iy * side.w + z] = hit ? drawn : [196, 92, 74];
    }
  }
  return { w: side.w, h: side.h, pix };
}

function clippedRatio(r: Raster): number {
  let drawn = 0;
  let red = 0;
  for (const p of r.pix) {
    if (!p) continue;
    drawn++;
    if (p[0] === 196 && p[1] === 92 && p[2] === 74) red++;
  }
  return drawn ? red / drawn : 0;
}

export function carveBuilt(built: BuiltModel, removed: readonly string[]): BuiltModel {
  if (!removed.length) return built;
  const gone = new Set(removed);
  const W = built.w;
  const H = built.h;
  const D = built.d;
  const occ = new Uint8Array(W * H * D);
  const rgb = new Uint8Array(W * H * D * 3);
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;
  for (const voxel of built.voxels) {
    if (gone.has(`${voxel.x},${voxel.y},${voxel.z}`)) continue;
    const i = index(voxel.x, voxel.y, voxel.z);
    if (i < 0 || i >= occ.length) continue;
    occ[i] = 1;
    rgb[i * 3] = (voxel.color >> 16) & 255;
    rgb[i * 3 + 1] = (voxel.color >> 8) & 255;
    rgb[i * 3 + 2] = voxel.color & 255;
  }
  let solid = 0;
  for (let i = 0; i < occ.length; i++) if (occ[i]) solid++;
  const { voxels, surface } = surfaceFromOcc(occ, rgb, W, H, D, true, (_x, _y, _z) => rgbAt(rgb, index(_x, _y, _z)));
  return {
    ...built,
    shell: true,
    solid,
    surface,
    skipped: Math.max(0, built.solid - solid),
    voxels,
    slices: sliceSheets(occ, rgb, W, H, D),
  };
}

export function bakeSlices(built: BuiltModel, folder: string): ModelSource {
  return {
    id: crypto.randomUUID(),
    name: `${built.name} slices`,
    folder: `${folder}-slices`,
    kind: "slices",
    slices: built.slices.map((slice) => ({
      w: slice.w,
      h: slice.h,
      pix: slice.pix.map((p) => (p ? ([p[0], p[1], p[2]] as RGB) : null)),
    })),
    topTurns: 0,
    notes: ["Baked slices. This is the hull you see, one layer per height. The flat views no longer drive it."],
  };
}

function rgbAt(rgb: Uint8Array, i: number): RGB {
  return [rgb[i * 3] ?? 180, rgb[i * 3 + 1] ?? 180, rgb[i * 3 + 2] ?? 180];
}

function darken(c: RGB, n: number): RGB {
  return [Math.round(c[0] * n), Math.round(c[1] * n), Math.round(c[2] * n)];
}

function shadeRgb(c: RGB, face: FaceKey): RGB {
  const k = face === "py" ? 1 : face === "ny" ? 0.62 : face === "nz" || face === "pz" ? 0.9 : 0.8;
  return darken(c, k);
}

function surfaceFromOcc(
  occ: Uint8Array,
  rgb: Uint8Array,
  W: number,
  H: number,
  D: number,
  shell: boolean,
  colorOf: (x: number, y: number, z: number, face: FaceKey) => RGB,
): { voxels: SurfaceVoxel[]; surface: number } {
  const voxels: SurfaceVoxel[] = [];
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;
  const on = (x: number, y: number, z: number) => {
    if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return 0;
    return occ[index(x, y, z)] ?? 0;
  };
  let surface = 0;
  for (let y = 0; y < H; y++) {
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        if (!on(x, y, z)) continue;
        let mask = 0;
        if (!on(x - 1, y, z)) mask |= FACE_NX;
        if (!on(x + 1, y, z)) mask |= FACE_PX;
        if (!on(x, y - 1, z)) mask |= FACE_NY;
        if (!on(x, y + 1, z)) mask |= FACE_PY;
        if (!on(x, y, z - 1)) mask |= FACE_NZ;
        if (!on(x, y, z + 1)) mask |= FACE_PZ;
        if (!mask) {
          if (!shell) {
            const i = index(x, y, z);
            const color =
              ((rgb[i * 3] ?? 0) << 16) | ((rgb[i * 3 + 1] ?? 0) << 8) | (rgb[i * 3 + 2] ?? 0);
            voxels.push({ x, y, z, mask: 0, face: [-1, -1, -1, -1, -1, -1], color });
          }
          continue;
        }
        surface++;
        const keys: FaceKey[] = ["nx", "px", "ny", "py", "nz", "pz"];
        const bits = [FACE_NX, FACE_PX, FACE_NY, FACE_PY, FACE_NZ, FACE_PZ];
        const face = [-1, -1, -1, -1, -1, -1];
        let color = 0;
        for (let f = 0; f < 6; f++) {
          if ((mask & (bits[f] as number)) === 0) continue;
          const rgbFace = colorOf(x, y, z, keys[f] as FaceKey);
          const hex = ((rgbFace[0] & 255) << 16) | ((rgbFace[1] & 255) << 8) | (rgbFace[2] & 255);
          face[f] = hex;
          if (keys[f] === "py" || color === 0) color = hex || 1;
        }
        voxels.push({ x, y, z, mask, face, color: color || 0x8a8a8a });
      }
    }
  }
  return { voxels, surface };
}

function sliceSheets(occ: Uint8Array, rgb: Uint8Array, W: number, H: number, D: number): Raster[] {
  const slices: Raster[] = [];
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;
  for (let y = 0; y < H; y++) {
    const pix: (RGB | null)[] = new Array(W * D).fill(null);
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const i = index(x, y, z);
        if (!occ[i]) continue;
        pix[z * W + x] = [rgb[i * 3] ?? 0, rgb[i * 3 + 1] ?? 0, rgb[i * 3 + 2] ?? 0];
      }
    }
    slices.push({ w: W, h: D, pix });
  }
  return slices;
}

function blank(name: string, kind: "views" | "slices", shell: boolean, warnings: string[]): BuiltModel {
  return {
    name,
    w: 1,
    h: 1,
    d: 1,
    kind,
    shell,
    solid: 0,
    surface: 0,
    skipped: 0,
    warnings,
    voxels: [],
    slices: [],
  };
}
