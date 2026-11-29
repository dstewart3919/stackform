import assert from "node:assert/strict";
import { buildModel, carveBuilt } from "./build";
import { encodeObj, encodeVox } from "./encode";
import { equalFrames } from "./raster";
import { parseVox } from "./vox";
import type { Fit, Raster, RGB } from "./types";
import { DEFAULT_FIT } from "./types";

const rgb: RGB = [40, 120, 200];

function fill(w: number, h: number, paint: (x: number, y: number) => boolean): Raster {
  const pix: (RGB | null)[] = new Array(w * h).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) if (paint(x, y)) pix[y * w + x] = rgb;
  }
  return { w, h, pix };
}

const fit: Fit = { ...DEFAULT_FIT, carveBelly: false, shell: true, skin: 1 };

const front = fill(6, 4, (x, y) => y < 3 || x < 2 || x > 3);
const back = fill(6, 4, (x, y) => y < 2 && x > 1 && x < 4);
const side = fill(10, 4, (_x, y) => y < 3);
const top = fill(6, 10, () => true);

const built = buildModel(
  {
    id: "box",
    name: "Box",
    folder: "box",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front, back, side, top },
  },
  fit,
);

assert.ok(built.solid > 0, "hull is not empty");
const nose = built.voxels.filter((v) => v.z === 0).length;
const tail = built.voxels.filter((v) => v.z === built.d - 1).length;
assert.ok(nose > tail, `nose ${nose} should be wider than tail ${tail}`);

const cut = carveBuilt(built, [`${built.voxels[0]?.x},${built.voxels[0]?.y},${built.voxels[0]?.z}`]);
assert.equal(cut.surface, built.surface - 1);

const height = fill(6, 10, (x) => x > 2);
for (let i = 0; i < height.pix.length; i++) {
  if (height.pix[i]) height.pix[i] = [0, 0, 0];
}
const lowered = buildModel(
  {
    id: "low",
    name: "Low",
    folder: "low",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front, back, side, top, height },
  },
  fit,
);
assert.ok(lowered.solid < built.solid, "black height map drops columns");

const bytes = encodeVox(built);
const parsed = parseVox(bytes);
assert.equal(parsed.length, built.surface);
assert.equal(parsed[0]?.color[2], (built.voxels.find((v) => v.mask)?.color ?? 0) & 255);

const frames = equalFrames(fill(8, 4, (x) => x % 4 !== 3));
assert.equal(frames?.length, 2);

const thinner = buildModel(
  {
    id: "thin",
    name: "Thin",
    folder: "thin",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front, back, side, top },
  },
  { ...fit, depthScale: 0.5, biasTop: 0.3, biasMid: 1, biasBot: 1 },
);
assert.ok(thinner.d < built.d, "depth scale shortens the hull");
assert.ok(thinner.solid < built.solid, "top bias removes cubes");

const mesh = encodeObj(built);
assert.ok(mesh.obj.includes("usemtl"));
assert.ok(mesh.mtl.includes("Kd"));
assert.ok(mesh.atlas, "projected export includes the sprite atlas");
assert.ok(mesh.obj.split("\nf ").length - 1 < built.surface * 6, "greedy mesh merges coplanar faces");

const red: RGB = [210, 24, 24];
const green: RGB = [20, 170, 40];
const paint = (color: RGB, raster: Raster) => {
  raster.pix = raster.pix.map((pixel) => (pixel ? color : null));
};
const frontRed = fill(6, 4, (x, y) => y < 3 || x < 2 || x > 3);
const topGreen = fill(6, 10, () => true);
paint(red, frontRed);
paint(green, topGreen);
const tinted = buildModel(
  {
    id: "tint",
    name: "Tint",
    folder: "tint",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front: frontRed, back, side, top: topGreen },
  },
  fit,
);
const noseFace = tinted.voxels.find((voxel) => voxel.z === 0 && voxel.mask & 16);
assert.ok(noseFace, "front face exists");
assert.equal((noseFace!.face[4] ?? 0) >> 16, 210, "front face keeps the front sprite, not the roof");
const underside = tinted.voxels.find((voxel) => voxel.mask & 4);
assert.ok(underside, "bottom face exists");
assert.equal(underside!.face[2], (20 << 16) | (170 << 8) | 40, "underside uses the top sprite");
const blackBottom = buildModel(
  {
    id: "black",
    name: "Black",
    folder: "black",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front: frontRed, back, side, top: topGreen },
  },
  { ...fit, bottomSolid: true, bottomColor: 0 },
);
const blackFace = blackBottom.voxels.find((voxel) => voxel.mask & 4);
assert.equal(blackFace?.face[2], 0, "solid bottom can be black");

console.log("hull ok", built.w, built.h, built.d, "nose", nose, "tail", tail);

const forward: Raster = { w: 4, h: 4, pix: new Array(16).fill([200, 10, 10] as RGB) };
const flank: Raster = { w: 6, h: 4, pix: new Array(24).fill([10, 10, 200] as RGB) };
const cap: Raster = { w: 4, h: 6, pix: new Array(24).fill([10, 200, 10] as RGB) };
const repeated = buildModel(
  {
    id: "post",
    name: "Post",
    folder: "post",
    kind: "views",
    topTurns: 0,
    notes: [],
    views: { front: forward, back: flank, side: flank, top: cap },
  },
  { ...fit, repeatSides: true, project: true },
);
const painted = (raster: Raster | null | undefined) => raster?.pix.find((pixel) => pixel);
assert.deepEqual(painted(repeated.project?.front), [200, 10, 10]);
assert.deepEqual(painted(repeated.project?.side), [200, 10, 10]);
assert.deepEqual(painted(repeated.project?.back), [200, 10, 10]);
assert.ok(!repeated.project?.side?.pix.some((pixel) => pixel && pixel[2] > 100), "side texture must not override the forward sprite");
