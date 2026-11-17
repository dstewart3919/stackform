import { crop, fitHeight, flipX, padTo, rotateTurns, scaleTo, stripOutline } from "./raster";
import type { BuiltModel, Fit, ModelSource, RGB, Raster, SurfaceVoxel, ViewName } from "./types";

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

export function buildModel(source: ModelSource, fit: Fit): BuiltModel {
  if (source.kind === "slices" && source.slices && source.slices.length) {
    return buildFromSlices(source.name, source.slices, fit);
  }
  return buildFromViews(source.name, source.views ?? {}, fit, source.notes);
}

function buildFromSlices(name: string, slices: Raster[], fit: Fit): BuiltModel {
  const warnings: string[] = [];
  let layers = slices
    .map((slice) => (fit.stripOutline ? stripOutline(slice) : slice))
    .filter((slice) => slice.pix.some(Boolean));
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

  if (top) {
    const aspect = top.w / Math.max(1, top.h);
    const target = W / Math.max(1, D);
    const err = Math.abs(Math.log(aspect) - Math.log(target));
    if (err > 0.22) {
      suggestNote(warnings, "Top view was stretched to the side and front. Turn it if the nose points sideways.");
    }
    top = scaleTo(top, W, D);
  } else {
    suggestNote(warnings, "No top view — the side and front are extruded through each other.");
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
    W = nW;
    H = nH;
    D = nD;
    suggestNote(warnings, `Scaled to ${W}×${H}×${D} so the mesh stays light.`);
  }

  const xy = front ?? back;
  const zy = side ?? sideRight;
  const xz = top;

  const occ = new Uint8Array(W * H * D);
  const rgb = new Uint8Array(W * H * D * 3);
  let solid = 0;
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;

  const sample = (r: Raster | null, x: number, y: number): RGB | null => {
    if (!r || x < 0 || y < 0 || x >= r.w || y >= r.h) return null;
    return r.pix[y * r.w + x] ?? null;
  };

  for (let y = 0; y < H; y++) {
    const iy = H - 1 - y;
    for (let z = 0; z < D; z++) {
      for (let x = 0; x < W; x++) {
        const fp = sample(xy, x, iy);
        const sp = sample(zy, z, iy);
        const tp = xz ? sample(xz, x, D - 1 - z) : ([1, 1, 1] as RGB);
        if (xy && !fp) continue;
        if (zy && !sp) continue;
        if (xz && !tp) continue;
        if (!xy && !zy) continue;
        const i = index(x, y, z);
        occ[i] = 1;
        const base = tp && xz ? tp : fp && xy ? fp : sp;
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
        solid++;
      }
    }
  }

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

  return {
    name,
    w: W,
    h: H,
    d: D,
    kind: "views",
    shell: fit.shell,
    solid,
    surface,
    skipped: fit.shell ? solid - surface : 0,
    warnings,
    voxels,
    slices: sliceSheets(occ, rgb, W, H, D),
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
