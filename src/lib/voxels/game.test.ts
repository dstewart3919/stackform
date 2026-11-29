import assert from "node:assert/strict";
import { buildModel } from "./build";
import { encodeVox } from "./encode";
import { bevelObj, collisionOf, emissiveRaster, engineReadme, heightRaster, indexSheet, lodSheet, mirrorSockets, normalSlices, plantGrid, recolorRaster, repairMask, shadeColor, shadeLayer, shadeSlices, shadowMap, solidSlices, stairShift, tintSheet, walkMap, yawLayout, yawShadow, yawSheet } from "./game";
import { DEFAULT_FIT, type BuiltModel, type Raster, type RGB, type SurfaceVoxel } from "./types";

assert.equal(stairShift(1), null, "a single cube corner stays");
assert.equal(stairShift(1 | 2), null, "a 90° edge stays");
assert.equal(stairShift(1 | (1 << 7)), null, "a space diagonal stays");
assert.equal(stairShift(1 | 4 | 16 | 64), null, "a flat face stays");

const diagonal = stairShift(1 | (1 << 5));
assert.ok(diagonal, "a diagonal stair moves");
assert.equal(diagonal[1], -0.425);
assert.ok(diagonal.every((axis) => axis >= -0.5 && axis <= 0.5));

const ell = stairShift(1 | 2 | (1 << 5));
assert.ok(ell, "a 3-cell L moves");
assert.ok(ell.every((axis) => axis >= -0.5 && axis <= 0.5));

const paint: RGB = [30, 40, 50];
function slab(w: number, h: number, color: RGB = paint): Raster {
  return { w, h, pix: Array.from({ length: w * h }, () => color) };
}

const box = buildModel(
  { id: "box", name: "Box", folder: "box", kind: "slices", slices: [slab(2, 3), slab(2, 3)], topTurns: 0, notes: [] },
  { ...DEFAULT_FIT, shell: true, carveBelly: false, project: false },
);
const hit = collisionOf(box);
assert.equal(hit.pivot, "bottom-center");
assert.equal(hit.meter, 0.1);
assert.deepEqual(hit.aabb.min, [-0.1, 0, -0.15]);
assert.deepEqual(hit.aabb.max, [0.1, 0.2, 0.15]);
assert.equal(hit.boxes.length, 1);
const scaled = collisionOf(box, 0.2);
assert.equal(scaled.meter, 0.2);
assert.deepEqual(scaled.aabb.min, [-0.2, 0, -0.3]);
assert.deepEqual(scaled.aabb.max, [0.2, 0.4, 0.3]);

const red: RGB = [200, 20, 20];
const blue: RGB = [20, 40, 180];
function column(w: number, d: number, cells: [number, number, RGB][]): Raster {
  const pix: (RGB | null)[] = new Array(w * d).fill(null);
  for (const [x, z, color] of cells) pix[z * w + x] = color;
  return { w, h: d, pix };
}
const hill = buildModel(
  {
    id: "hill",
    name: "Hill",
    folder: "hill",
    kind: "slices",
    slices: [column(2, 2, [[0, 0, red], [1, 0, blue]]), column(2, 2, [[0, 0, red]])],
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: true, carveBelly: false, project: false },
);
const height = heightRaster(hill);
assert.equal(height.w, 2);
assert.equal(height.h, 2);
assert.equal(height.pix[0], null, "rear row stays empty");
assert.equal(height.pix[2]?.[0], 255, "the tall column is the peak");
assert.equal(height.pix[3]?.[0], 128, "the short column is half height");

const dark = 0x222426;
const lamp = 0xfff1c2;
const voxels: SurfaceVoxel[] = [];
for (let i = 0; i < 20; i++) {
  voxels.push({
    x: i % 5,
    y: 0,
    z: Math.floor(i / 5),
    mask: 63,
    face: [dark, dark, dark, dark, dark, dark],
    color: dark,
  });
}
voxels.push({ x: 0, y: 1, z: 0, mask: 63, face: [lamp, lamp, lamp, lamp, lamp, lamp], color: lamp });
const empty: Raster = { w: 5, h: 4, pix: Array.from({ length: 20 }, () => null) };
const glow: BuiltModel = {
  name: "Lamp",
  w: 5,
  h: 2,
  d: 4,
  kind: "slices",
  shell: true,
  solid: voxels.length,
  surface: voxels.length,
  skipped: 0,
  warnings: [],
  voxels,
  slices: [empty, empty],
};
const mask = emissiveRaster(glow);
assert.equal(mask.pix[0], null);
assert.deepEqual(mask.pix[5], [255, 255, 255]);

const stair = buildModel(
  {
    id: "stair",
    name: "Stair",
    folder: "stair",
    kind: "slices",
    slices: [column(2, 2, [[0, 0, paint], [1, 1, paint]])],
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: true, carveBelly: false, project: false },
);
const obj = bevelObj(stair);
assert.match(obj, /-0\.1000 0\.0000 -0\.1000/);
assert.match(obj, /0\.0575/);

const gapPix = (w: number, d: number, solidZ: number[]): Raster => {
  const pix: (RGB | null)[] = new Array(w * d).fill(null);
  for (const z of solidZ) for (let x = 0; x < w; x++) pix[z * w + x] = paint;
  return { w, h: d, pix };
};
const gap = buildModel(
  {
    id: "gap",
    name: "Gap",
    folder: "gap",
    kind: "slices",
    slices: [gapPix(3, 8, [0, 1, 2, 5, 6, 7]), gapPix(3, 8, [0, 1, 2, 5, 6, 7]), gapPix(3, 8, [0, 1, 2, 5, 6, 7])],
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: false, carveBelly: false, project: false },
);
assert.equal(collisionOf(gap).boxes.length, 2, "a gap stays two boxes");

const nub = buildModel(
  {
    id: "nub",
    name: "Nub",
    folder: "nub",
    kind: "slices",
    slices: Array.from({ length: 3 }, (_, y) => {
      const pix: (RGB | null)[] = new Array(12).fill(null);
      for (let z = 0; z < 3; z++) for (let x = 0; x < 3; x++) pix[z * 4 + x] = paint;
      if (y === 1) pix[1 * 4 + 3] = paint;
      return { w: 4, h: 3, pix };
    }),
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: false, carveBelly: false, project: false },
);
assert.equal(collisionOf(nub).boxes.length, 1, "a one-voxel sliver merges into the body");

const floating = new Uint8Array(2 * 3 * 2);
const floatingRgb = new Uint8Array(floating.length * 3);
floating[1 * 2 * 2] = 1;
const planted = plantGrid(floating, floatingRgb, 2, 3, 2);
assert.equal(planted.dropped, 1);
assert.equal(planted.h, 2);
assert.equal(planted.occ[0], 1);

function sprite(n: number, paintAt: (x: number, y: number) => boolean): Raster {
  const pix: (RGB | null)[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) pix.push(paintAt(x, y) ? [40, 80, 120] : null);
  return { w: n, h: n, pix };
}
const closed = repairMask(sprite(5, (x, y) => !(x === 2 && y === 2)));
assert.ok(closed.color.pix[2 * 5 + 2], "a 1px hole closes");
const holed = repairMask(sprite(7, (x, y) => x < 2 || x > 4 || y < 2 || y > 4));
assert.equal(holed.color.pix[3 * 7 + 3], null, "a 3px hole stays in the color mask");
assert.ok(holed.solid.pix[3 * 7 + 3], "the solid mask fills that hole");
const speck = sprite(6, (x, y) => (x < 4 && y < 4) || (x === 5 && y === 5));
const cleaned = repairMask(speck);
assert.equal(cleaned.color.pix[5 * 6 + 5], null, "a speck under 3 pixels is dropped");

const block = (hole: boolean) =>
  sprite(7, (x, y) => !(hole && x >= 2 && x <= 4 && y >= 2 && y <= 4));
const fit = { ...DEFAULT_FIT, carveBelly: false, project: false, repairMasks: true, shell: true };
const sealed = buildModel(
  { id: "sealed", name: "Sealed", folder: "sealed", kind: "views", topTurns: 0, notes: [], views: { side: block(false), front: block(false), top: block(false) } },
  fit,
);
const oneHole = buildModel(
  { id: "one", name: "One", folder: "one", kind: "views", topTurns: 0, notes: [], views: { side: block(true), front: block(false), top: block(false) } },
  fit,
);
const twoHole = buildModel(
  { id: "two", name: "Two", folder: "two", kind: "views", topTurns: 0, notes: [], views: { side: block(true), front: block(true), top: block(false) } },
  fit,
);
assert.equal(oneHole.solid, sealed.solid, "one view does not punch a hole");
assert.ok(twoHole.solid < sealed.solid, "two views punch the hole");

const dot = buildModel(
  { id: "dot", name: "Dot", folder: "dot", kind: "slices", slices: [slab(1, 1, [51, 102, 153])], topTurns: 0, notes: [] },
  { ...DEFAULT_FIT, shell: true, carveBelly: false, project: false },
);
const yaw = yawSheet(dot, 8, false);
assert.equal(yaw.h, 1);
assert.equal(yaw.w % 8, 0);
const pivot = Math.floor(yaw.w / 8 / 2);
assert.deepEqual(yaw.pix[pivot], [51, 102, 153]);
const outlined = yawSheet(dot, 8, true);
assert.ok(outlined.w > yaw.w, "outline adds a pixel of padding");
assert.ok(outlined.pix.some((pixel) => pixel?.[0] === 12), "outline ink is drawn");

const indexed = indexSheet(dot);
assert.deepEqual(indexed.colors[0], [51, 102, 153]);
assert.deepEqual(indexed.sheet.pix[0], [1, 0, 0]);
const tinted = tintSheet(dot, 0x336699);
assert.deepEqual(tinted.pix[0], [255, 255, 255]);
assert.equal(tintSheet(dot, 0x000000).pix[0], null);

const coarse = lodSheet(
  buildModel(
    { id: "lod", name: "Lod", folder: "lod", kind: "slices", slices: [slab(2, 2), slab(2, 2)], topTurns: 0, notes: [] },
    { ...DEFAULT_FIT, shell: false, carveBelly: false, project: false },
  ),
  1,
);
assert.equal(coarse.w, 1);
assert.equal(coarse.h, 1);
assert.ok(coarse.pix[0]);

const shadow = shadowMap(dot);
assert.ok((shadow.alpha[0] ?? 0) >= 200);

const layout = yawLayout(dot, 8, false);
assert.equal(layout.pivotY, layout.cellH);
assert.deepEqual(yaw.pix[layout.pivotX], [51, 102, 153]);
const yawBlob = yawShadow(dot, 8, false);
assert.equal(yawBlob.w, yaw.w);
assert.ok((yawBlob.alpha[layout.pivotX] ?? 0) >= 200);

const walked = walkMap(dot);
assert.deepEqual(walked.pix[0], [255, 255, 255]);
const gappy = {
  ...dot,
  slices: [dot.slices[0]!, { w: 1, h: 1, pix: [null] }, dot.slices[0]!],
};
assert.deepEqual(solidSlices(gappy), [0, 2]);

const painted = recolorRaster(dot.slices[0]!, 0x336699, 0xd24a3a);
assert.deepEqual(painted.pix[0], [0xd2, 0x4a, 0x3a]);
assert.equal(recolorRaster(dot.slices[0]!, null, 0xd24a3a), dot.slices[0]);

const mirrored = mirrorSockets([{ name: "exhaust", x: 0, y: 1, z: 2 }], 4);
assert.equal(mirrored.length, 2);
assert.equal(mirrored[1]?.name, "exhaust-m");
assert.equal(mirrored[1]?.x, 3);
assert.equal(mirrorSockets([{ name: "seat", x: 1, y: 0, z: 0 }], 3).length, 1);

assert.match(engineReadme(), /yaw-8\.png/);
assert.match(engineReadme(), /tint\.png/);
assert.match(engineReadme(), /slices-shade\.png/);
assert.match(engineReadme(), /normal-slices\.png/);
const vox = encodeVox(glow);
assert.ok(new TextDecoder().decode(vox).includes("MATL"), "a rare bright voxel is an emit material");
assert.equal(new TextDecoder().decode(encodeVox(dot)).includes("MATL"), false);

const ground = shadeColor([200, 40, 40], 0, 4);
const roof = shadeColor([200, 40, 40], 3, 4);
assert.ok(ground[0] + ground[1] + ground[2] < roof[0] + roof[1] + roof[2], "the ground slice is darker");
assert.ok(ground[2] / Math.max(1, ground[0]) > roof[2] / Math.max(1, roof[0]), "the ground slice is cooler");
const kept = shadeLayer(slab(1, 1, [255, 241, 194]), 0, 4, new Set([0xfff1c2]));
assert.deepEqual(kept.pix[0], [255, 241, 194], "a headlight is not shaded");

const stack = buildModel(
  {
    id: "stack",
    name: "Stack",
    folder: "stack",
    kind: "slices",
    slices: [slab(1, 1, [80, 80, 80]), slab(1, 1, [80, 80, 80])],
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: true, carveBelly: false, project: false },
);
const normals = normalSlices(stack);
assert.equal(normals.w, 2);
assert.ok((normals.pix[0]?.[1] ?? 255) < 128, "the lower cap faces down");
assert.ok((normals.pix[1]?.[1] ?? 0) > 128, "the upper cap faces up");
const ramp = shadeSlices(stack);
assert.equal(ramp.w, 2);
assert.ok((ramp.pix[0]?.[1] ?? 255) < (ramp.pix[1]?.[1] ?? 0), "the shaded strip darkens the ground layer");

const post = buildModel(
  {
    id: "post",
    name: "Post",
    folder: "post",
    kind: "slices",
    slices: Array.from({ length: 4 }, () => {
      const pix: (RGB | null)[] = new Array(9).fill(null);
      pix[4] = [30, 30, 30];
      return { w: 3, h: 3, pix };
    }),
    topTurns: 0,
    notes: [],
  },
  { ...DEFAULT_FIT, shell: false, carveBelly: false, project: false },
);
assert.ok(post.warnings.some((warning) => warning.includes("2 pixels wide")), post.warnings.join(" | "));

