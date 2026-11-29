import { canvasPng, directionCanvas, encodeVox, sliceSheetCanvas, slug } from "./encode";
import {
  bevelObj,
  collisionOf,
  emissiveRaster,
  engineReadme,
  heightRaster,
  indexSheet,
  lodSheet,
  normalRaster,
  normalSlices,
  packMeter,
  shadeSlices,
  shadowMap,
  sliceRects,
  socketMeters,
  solidSlices,
  tintSheet,
  VOXEL_METER,
  walkMap,
  yawLayout,
  yawShadow,
} from "./game";
import { rasterToCanvas } from "./raster";
import type { BuiltModel, Raster, Socket } from "./types";

function text(value: string) {
  return new TextEncoder().encode(value);
}

function rasterCanvas(raster: Raster) {
  const canvas = document.createElement("canvas");
  rasterToCanvas(raster, 1, canvas);
  return canvas;
}

function alphaCanvas(w: number, h: number, alpha: Uint8Array) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const image = ctx.createImageData(w, h);
  for (let i = 0; i < alpha.length; i++) {
    const value = alpha[i] ?? 0;
    if (!value) continue;
    image.data[i * 4] = 16;
    image.data[i * 4 + 1] = 18;
    image.data[i * 4 + 2] = 14;
    image.data[i * 4 + 3] = value;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function shadowCanvas(built: BuiltModel) {
  const map = shadowMap(built);
  return alphaCanvas(map.w, map.h, map.alpha);
}

export type EngineOptions = {
  fps?: 8 | 12;
  outline?: boolean;
  tint?: number | null;
  sockets?: readonly Socket[];
  meter?: number;
  loop?: true | "pingpong";
};

/** One model folder for a game. Pass an empty folder to write the zip root. */
export async function engineFiles(
  built: BuiltModel,
  frames: BuiltModel[] = [],
  folder = slug(built.name),
  opts: EngineOptions = {},
): Promise<Record<string, Uint8Array>> {
  const { encodeGlb } = await import("./glb");
  const prefix = folder ? `${folder}/` : "";
  const frameNames = frames.length > 1 ? frames.map((_, index) => `frame_${String(index).padStart(2, "0")}`) : [];
  const indexed = indexSheet(built);
  const tint = opts.tint == null ? null : tintSheet(built, opts.tint);
  const hasTint = !!tint?.pix.some(Boolean);
  const meter = packMeter(opts.meter ?? VOXEL_METER);
  const cell = yawLayout(built, 8, !!opts.outline);
  const yaw8Shadow = yawShadow(built, 8, !!opts.outline);
  const yaw16Shadow = yawShadow(built, 16, !!opts.outline);
  const meta = {
    generator: "stackform",
    name: built.name,
    meter,
    pixel: 1,
    pivot: "bottom-center",
    groundY: 0,
    stackGap: 1,
    shade: 0.2,
    sliceCount: Math.max(1, built.slices.length),
    sliceRect: { w: built.w, h: built.d },
    solidSlices: solidSlices(built),
    layers: sliceRects(built),
    size: [built.w, built.h, built.d],
    yaw: "orthographic side view, 1 voxel = 1 pixel, pivot at the bottom center of each frame",
    yawPad: opts.outline ? 1 : 0,
    yawCell: { w: cell.cellW, h: cell.cellH, pivot: [cell.pivotX, cell.pivotY] },
    fps: frameNames.length > 1 ? (opts.fps ?? 8) : undefined,
    loop: frameNames.length > 1 ? (opts.loop === "pingpong" ? "pingpong" : true) : undefined,
    lod: [2, 4],
    collision: "thin boxes merged into a neighbor when the join stays solid; gaps stay open",
    files: {
      mesh: "model.glb",
      vox: "model.vox",
      slices: "slices.png",
      slicesShade: "slices-shade.png",
      slicesIndex: "slices-index.png",
      palette: "palette.json",
      slicesLod1: "slices-lod1.png",
      slicesLod2: "slices-lod2.png",
      yaw8: "yaw-8.png",
      yaw16: "yaw-16.png",
      yaw8Shadow: "yaw-8-shadow.png",
      yaw16Shadow: "yaw-16-shadow.png",
      emissive: "emissive.png",
      normalSlices: "normal-slices.png",
      height: "height.png",
      normal: "normal.png",
      shadow: "shadow.png",
      walk: "walk.png",
      tint: hasTint ? "tint.png" : undefined,
      collision: "collision.json",
      bevel: "bevel.obj",
      readme: "readme.txt",
    },
    slices: "bottom to top, left to right, 1 voxel = 1 pixel",
    slicesShade: "same layout as slices, lower layers cooler and darker, glow stays full",
    normalSlices: "same layout as slices, exposed-face normal, 128 is zero",
    slicesIndex: "same layout, red channel is the palette index, 0 is empty, 1 is colors[0]",
    height: "top-down, rear at the top",
    shadow: "top-down blob, rear at the top, draw under the stack",
    walk: "top-down, rear at the top, white is a solid column",
    yawShadow: "same cells as the yaw sheets, draw the matching frame under the sprite",
    emissive: "same layout as slices, white stays unlit",
    tint: hasTint ? "same layout as slices, white is the recolor slot" : undefined,
    sockets: socketMeters(built, opts.sockets ?? [], meter),
    frames: frameNames,
  };
  const files: Record<string, Uint8Array> = {
    [`${prefix}engine.json`]: text(JSON.stringify(meta, null, 2)),
    [`${prefix}readme.txt`]: text(engineReadme()),
    [`${prefix}model.glb`]: await encodeGlb(built, meter),
    [`${prefix}model.vox`]: encodeVox(built),
    [`${prefix}slices.png`]: await canvasPng(sliceSheetCanvas(built)),
    [`${prefix}slices-shade.png`]: await canvasPng(rasterCanvas(shadeSlices(built))),
    [`${prefix}slices-index.png`]: await canvasPng(rasterCanvas(indexed.sheet)),
    [`${prefix}palette.json`]: text(
      JSON.stringify({ colors: indexed.colors, empty: 0, note: "slices-index.png red channel. 0 is empty. 1 is colors[0]." }, null, 2),
    ),
    [`${prefix}slices-lod1.png`]: await canvasPng(rasterCanvas(lodSheet(built, 1))),
    [`${prefix}slices-lod2.png`]: await canvasPng(rasterCanvas(lodSheet(built, 2))),
    [`${prefix}yaw-8.png`]: await canvasPng(directionCanvas(built, 8, !!opts.outline)),
    [`${prefix}yaw-16.png`]: await canvasPng(directionCanvas(built, 16, !!opts.outline)),
    [`${prefix}yaw-8-shadow.png`]: await canvasPng(alphaCanvas(yaw8Shadow.w, yaw8Shadow.h, yaw8Shadow.alpha)),
    [`${prefix}yaw-16-shadow.png`]: await canvasPng(alphaCanvas(yaw16Shadow.w, yaw16Shadow.h, yaw16Shadow.alpha)),
    [`${prefix}emissive.png`]: await canvasPng(rasterCanvas(emissiveRaster(built))),
    [`${prefix}normal-slices.png`]: await canvasPng(rasterCanvas(normalSlices(built))),
    [`${prefix}height.png`]: await canvasPng(rasterCanvas(heightRaster(built))),
    [`${prefix}normal.png`]: await canvasPng(rasterCanvas(normalRaster(built))),
    [`${prefix}shadow.png`]: await canvasPng(shadowCanvas(built)),
    [`${prefix}walk.png`]: await canvasPng(rasterCanvas(walkMap(built))),
    [`${prefix}collision.json`]: text(JSON.stringify(collisionOf(built, meter), null, 2)),
    [`${prefix}bevel.obj`]: text(bevelObj(built, meter)),
  };
  if (hasTint && tint) files[`${prefix}tint.png`] = await canvasPng(rasterCanvas(tint));
  for (let index = 0; index < frameNames.length; index++) {
    const frame = frames[index];
    const tag = frameNames[index];
    if (!frame || !tag) continue;
    files[`${prefix}${tag}/slices.png`] = await canvasPng(sliceSheetCanvas(frame));
    files[`${prefix}${tag}/emissive.png`] = await canvasPng(rasterCanvas(emissiveRaster(frame)));
  }
  return files;
}
