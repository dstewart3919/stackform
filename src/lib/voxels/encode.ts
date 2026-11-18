import { zipSync } from "fflate";
import { rasterToCanvas } from "./raster";
import type { BuiltModel } from "./types";

export function slug(name: string) {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "model"
  );
}

export function downloadBytes(data: Uint8Array | ArrayBuffer, filename: string, type: string) {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const blob = new Blob([bytes.buffer], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function u32(n: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setInt32(0, n, true);
  return bytes;
}

function concat(parts: Uint8Array[]) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function chunk(id: string, content: Uint8Array, children = new Uint8Array()) {
  return concat([new TextEncoder().encode(id), u32(content.length), u32(children.length), content, children]);
}

export function encodeVox(built: BuiltModel): Uint8Array {
  const source = built.shell ? built.voxels.filter((voxel) => voxel.mask) : built.voxels;
  const palette: number[] = [];
  const index = new Map<number, number>();
  const colorIndex = (hex: number) => {
    const key = hex & 0xffffff;
    const hit = index.get(key);
    if (hit) return hit;
    if (palette.length >= 255) {
      const bucket = (key & 0xf8f8f8) >>> 0;
      const binned = index.get(bucket);
      if (binned) return binned;
      if (palette.length >= 255) return 1;
      palette.push(bucket);
      const id = palette.length;
      index.set(bucket, id);
      index.set(key, id);
      return id;
    }
    palette.push(key);
    const id = palette.length;
    index.set(key, id);
    return id;
  };

  const body: number[] = [];
  let sizeX = 1;
  let sizeY = 1;
  let sizeZ = 1;
  const list = source.length ? source : [{ x: 0, y: 0, z: 0, color: 0x6faf62, mask: 1, face: [] }];
  for (const voxel of list) {
    const x = Math.min(255, voxel.x);
    const y = Math.min(255, voxel.z);
    const z = Math.min(255, voxel.y);
    sizeX = Math.max(sizeX, x + 1);
    sizeY = Math.max(sizeY, y + 1);
    sizeZ = Math.max(sizeZ, z + 1);
    body.push(x, y, z, colorIndex(voxel.color));
  }
  const count = body.length / 4;
  const xyzi = new Uint8Array(4 + body.length);
  new DataView(xyzi.buffer).setInt32(0, count, true);
  xyzi.set(body, 4);
  const rgba = new Uint8Array(256 * 4);
  for (let i = 0; i < palette.length; i++) {
    const hex = palette[i] ?? 0;
    const o = i * 4;
    rgba[o] = (hex >> 16) & 255;
    rgba[o + 1] = (hex >> 8) & 255;
    rgba[o + 2] = hex & 255;
    rgba[o + 3] = 255;
  }
  const children = concat([
    chunk("SIZE", concat([u32(sizeX), u32(sizeY), u32(sizeZ)])),
    chunk("XYZI", xyzi),
    chunk("RGBA", rgba),
  ]);
  return concat([new TextEncoder().encode("VOX "), u32(150), chunk("MAIN", new Uint8Array(), children)]);
}

export function encodeJson(built: BuiltModel) {
  const voxels = (built.shell ? built.voxels.filter((voxel) => voxel.mask) : built.voxels).map((voxel) => [
    voxel.x,
    voxel.y,
    voxel.z,
    voxel.mask,
    voxel.color,
    ...voxel.face,
  ]);
  return JSON.stringify({
    generator: "stackform",
    name: built.name,
    size: [built.w, built.h, built.d],
    axis: { x: "right", y: "up", z: "back" },
    shell: built.shell,
    solid: built.solid,
    surface: built.surface,
    skippedInterior: built.skipped,
    faceOrder: ["nx", "px", "ny", "py", "nz", "pz"],
    voxel: "[x, y, z, mask, color, nx, px, ny, py, nz, pz] — missing faces are -1",
    voxels,
  });
}

export function sliceSheetCanvas(built: BuiltModel) {
  const layers = built.slices.length ? built.slices : [];
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const canvas = document.createElement("canvas");
  canvas.width = w * Math.max(1, layers.length);
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  layers.forEach((layer, index) => {
    const tile = document.createElement("canvas");
    rasterToCanvas(layer, 1, tile);
    ctx.drawImage(tile, index * w, 0);
  });
  return canvas;
}

export function blankSheetCanvas() {
  const cellW = 96;
  const cellH = 80;
  const labels = ["SIDE  nose left", "FRONT", "BACK  from behind", "TOP  rear up", "HEIGHT  white=tall"];
  const canvas = document.createElement("canvas");
  canvas.width = labels.length * cellW;
  canvas.height = cellH + 18;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = "#141614";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "10px ui-monospace, monospace";
  labels.forEach((label, i) => {
    const x = i * cellW;
    ctx.fillStyle = "#1c221c";
    ctx.fillRect(x + 4, 4, cellW - 8, cellH - 8);
    ctx.strokeStyle = "#2a342a";
    ctx.strokeRect(x + 10, 16, cellW - 20, cellH - 32);
    ctx.fillStyle = "#6faf62";
    ctx.fillRect(x + 10, cellH - 18, cellW - 20, 1);
    ctx.fillStyle = "#c5d0c2";
    ctx.fillText(label, x + 8, cellH + 12);
  });
  return canvas;
}

export function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error("Could not encode the slice sheet."));
        return;
      }
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}

export function zipFiles(files: Record<string, Uint8Array>) {
  return zipSync(files, { level: 6 });
}
