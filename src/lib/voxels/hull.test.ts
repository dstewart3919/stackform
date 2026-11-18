import assert from "node:assert/strict";
import { buildModel, carveBuilt } from "./build";
import { encodeVox } from "./encode";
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

console.log("hull ok", built.w, built.h, built.d, "nose", nose, "tail", tail);
