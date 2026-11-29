import assert from "node:assert/strict";
import { buildModel } from "./build";
import { shapeVolume } from "./inflate";
import type { Raster, RGB } from "./types";
import { DEFAULT_FIT } from "./types";

const red: RGB = [180, 40, 40];

function sheet(w: number, h: number, color: RGB): Raster {
  return { w, h, pix: new Array(w * h).fill(color) };
}

function column(model: { voxels: { x: number; y: number; z: number }[] }, x: number, y: number) {
  return model.voxels
    .filter((voxel) => voxel.x === x && voxel.y === y)
    .map((voxel) => voxel.z)
    .sort((a, b) => a - b);
}

const fit = { ...DEFAULT_FIT, carveBelly: false, shell: false, project: false };
const views = {
  front: sheet(11, 9, red),
  back: sheet(11, 9, red),
  side: sheet(11, 9, red),
  top: sheet(11, 11, red),
};
const source = {
  id: "box",
  name: "Box",
  folder: "box",
  kind: "views" as const,
  topTurns: 0 as const,
  notes: [] as string[],
  views,
};

const off = buildModel(source, { ...fit, inflate: "off" });
assert.equal(column(off, 5, 4).length, off.d, "inflate off keeps the full depth");
assert.equal(column(off, 0, 4).length, off.d, "an edge column stays full when inflate is off");

const puffy = buildModel(source, { ...fit, inflate: "puffy" });
const mid = column(puffy, 5, 4);
const edge = column(puffy, 0, 4);
assert.ok(mid.length > edge.length, `puffy center ${mid.length} should beat edge ${edge.length}`);

const sunk = buildModel({ ...source, views: { ...views, heightFront: sheet(11, 9, [0, 0, 0]) } }, fit);
const stay = buildModel({ ...source, views: { ...views, heightFront: sheet(11, 9, [255, 255, 255]) } }, fit);
assert.ok(!column(sunk, 5, 4).includes(0), "black height cuts the nose");
assert.ok(column(sunk, 5, 4).length >= 1, "black height leaves a voxel");
assert.ok(column(stay, 5, 4).includes(0), "white height stays out");

function grid(W: number, H: number, D: number) {
  const occ = new Uint8Array(W * H * D);
  const rgb = new Uint8Array(W * H * D * 3);
  occ.fill(1);
  const index = (x: number, y: number, z: number) => (y * D + z) * W + x;
  return { occ, rgb, index };
}

const idle = {
  inflate: "off" as const,
  pillow: 0,
  dome: 0,
  bodyBias: false,
  autoHeight: "off" as const,
  colorCarve: false,
  front: null,
  back: null,
  heightFront: null,
  heightBack: null,
  pushes: [] as string[],
};

{
  const { occ, rgb, index } = grid(3, 1, 5);
  const heightFront: Raster = { w: 3, h: 1, pix: [[0, 0, 0], [255, 255, 255], [255, 255, 255]] };
  shapeVolume(occ, rgb, 3, 1, 5, index, { ...idle, heightFront });
  assert.equal(occ[index(0, 0, 0)], 0, "black relief removes the nose");
  assert.equal(occ[index(0, 0, 1)], 0, "black relief removes a second nose voxel");
  assert.equal(occ[index(0, 0, 2)], 1, "black relief leaves the rest");
  assert.equal(occ[index(1, 0, 0)], 1, "white relief does not cut");
}

{
  const { occ, rgb, index } = grid(1, 1, 4);
  const nose = index(0, 0, 0);
  const next = index(0, 0, 1);
  rgb[nose * 3 + 1] = 180;
  rgb[next * 3 + 1] = 180;
  shapeVolume(occ, rgb, 1, 1, 4, index, {
    ...idle,
    colorCarve: true,
    front: { w: 1, h: 1, pix: [[200, 0, 0]] },
  });
  assert.equal(occ[nose], 0, "a green surface cube facing red is cut");
  assert.equal(occ[next], 1, "the cube behind the carved face stays");
}

{
  const { occ, rgb, index } = grid(1, 1, 4);
  shapeVolume(occ, rgb, 1, 1, 4, index, { ...idle, pushes: ["f,0,0", "f,0,0"] });
  assert.equal(occ[index(0, 0, 0)], 0);
  assert.equal(occ[index(0, 0, 1)], 0);
  assert.equal(occ[index(0, 0, 2)], 1);
  assert.equal(occ[index(0, 0, 3)], 1);
}

{
  const { occ, rgb, index } = grid(1, 1, 2);
  shapeVolume(occ, rgb, 1, 1, 2, index, { ...idle, pushes: ["f,0,0", "f,0,0", "f,0,0", "f,0,0"] });
  assert.equal(occ[index(0, 0, 0)] + occ[index(0, 0, 1)], 1, "push leaves at least one voxel");
}

console.log("inflate ok", "depth", off.d, "puffy", mid.length, edge.length);
