import assert from "node:assert/strict";
import { kenneyLibrary } from "./kenney";
import { viewsFromFront } from "./orth";
import { racingLibrary } from "./racing";
import type { Raster, RGB } from "./types";

function count(raster: Raster, y0: number, y1: number, match: (color: RGB) => boolean) {
  let solid = 0;
  let hit = 0;
  let holes = 0;
  const yStart = Math.max(0, y0);
  const yEnd = Math.min(raster.h, y1);
  for (let y = yStart; y < yEnd; y++) {
    let run = false;
    let gap = false;
    for (let x = 0; x < raster.w; x++) {
      const pixel = raster.pix[y * raster.w + x];
      if (!pixel) {
        if (run) gap = true;
        continue;
      }
      if (gap) holes++;
      run = true;
      gap = false;
      solid++;
      if (match(pixel)) hit++;
    }
  }
  return { solid, hit, holes };
}

const glass = (color: RGB) => color[0] === 200 && color[1] === 224 && color[2] === 255;
const sedan = kenneyLibrary().find((model) => model.id === "sample-k-sedan");
const sedanViews = sedan?.views;
assert.ok(sedanViews?.front && sedanViews.top);
const front = sedanViews.front;
const cabin = count(front, 3, 12, glass);
const belt = count(front, 15, 22, glass);
assert.ok(cabin.hit / cabin.solid > 0.25, `windshield glass ${cabin.hit}/${cabin.solid}`);
assert.ok(belt.hit / Math.max(1, belt.solid) < 0.12, `hood glass ${belt.hit}/${belt.solid}`);

const man = kenneyLibrary().find((model) => model.id === "sample-k-man");
const manFront = man?.views?.front;
assert.ok(manFront);
const legs = count(manFront, 48, 56, () => true);
assert.ok(legs.holes > 0, "street man legs should be split");

const skin = (color: RGB) => color[0] === 255 && color[1] === 224 && color[2] === 187;
const face = count(manFront, 8, 16, skin);
assert.ok(face.hit > 0, "street man face should show skin");

for (const model of racingLibrary()) {
  const views = model.views;
  assert.ok(views);
  const top = views.top;
  const bottom = views.bottom;
  const side = views.side;
  const nose = views.front;
  assert.ok(top && bottom && side && nose, model.name);
  assert.equal(bottom.w, top.w, model.name);
  assert.equal(bottom.h, top.h, model.name);
  assert.equal(side.w, top.h, `${model.name} side length`);
  assert.equal(nose.w, top.w, `${model.name} front width`);
  for (let i = 0; i < top.pix.length; i++) assert.equal(!!bottom.pix[i], !!top.pix[i], model.name);
  assert.ok(side.pix.some(Boolean), model.name);
}

const top = sedanViews.top;
let wide = 0;
let narrow = 0;
for (let y = 0; y < top.h; y++) {
  let n = 0;
  for (let x = 0; x < top.w; x++) if (top.pix[y * top.w + x]) n++;
  if (n > top.w * 0.9) wide++;
  if (n > 0 && n < top.w * 0.75) narrow++;
}
assert.ok(narrow > 4, `sedan plan should taper, narrow rows ${narrow}`);

const creature: Raster = { w: 12, h: 16, pix: new Array(12 * 16).fill(null) };
for (let y = 2; y < 14; y++) {
  for (let x = 2; x < 10; x++) {
    const eye = y === 4 && (x === 4 || x === 7);
    const pupil = y === 6 && x === 5;
    creature.pix[y * 12 + x] = eye ? [255, 255, 255] : pupil ? [8, 8, 12] : [40, 140, 60];
  }
}
const made = viewsFromFront(creature);
assert.equal(made.side.h, made.front.h);
assert.ok(made.side.w >= 6 && made.side.w <= 36);
assert.equal(made.back.w, made.front.w);
assert.equal(made.back.h, made.front.h);
assert.equal(made.top.w, made.front.w);
assert.equal(made.bottom.w, made.top.w);
assert.equal(made.bottom.h, made.top.h);
for (let i = 0; i < made.front.pix.length; i++) assert.equal(!!made.back.pix[i], !!made.front.pix[i]);
for (let i = 0; i < made.top.pix.length; i++) assert.equal(!!made.bottom.pix[i], !!made.top.pix[i]);
const eyes = made.back.pix.filter((pixel) => pixel && pixel[0] > 200 && pixel[1] > 200).length;
assert.equal(eyes, 0, "bright eyes should not survive on the back");
const pupil = made.back.pix.filter((pixel) => pixel && pixel[0] + pixel[1] + pixel[2] < 40).length;
assert.equal(pupil, 0, "a dark pupil should not survive on the back");

console.log("orth ok", `windshield ${cabin.hit}/${cabin.solid}`, `hood ${belt.hit}/${belt.solid}`, `legs holes ${legs.holes}`);
