import type { ModelSource, RGB, Raster } from "./types";

type VoxVoxel = { x: number; y: number; z: number; color: RGB };

/** MagicaVoxel .vox. File Y is our depth, file Z is up. */
export function modelFromVox(name: string, data: Uint8Array): ModelSource {
  const voxels = parseVox(data);
  return voxelsToSource(name, voxels, "Read from a MagicaVoxel .vox file. Y is up.");
}

export function voxelsToSource(name: string, voxels: VoxVoxel[], note: string): ModelSource {
  if (!voxels.length) throw new Error("That file has no voxels.");
  let maxX = 0;
  let maxY = 0;
  let maxZ = 0;
  for (const v of voxels) {
    maxX = Math.max(maxX, v.x);
    maxY = Math.max(maxY, v.y);
    maxZ = Math.max(maxZ, v.z);
  }
  const W = maxX + 1;
  const H = maxY + 1;
  const D = maxZ + 1;
  if (Math.max(W, H, D) > 128) throw new Error("That voxel model is over 128 on a side.");
  const slices: Raster[] = [];
  for (let y = 0; y < H; y++) slices.push({ w: W, h: D, pix: new Array(W * D).fill(null) });
  for (const v of voxels) {
    const layer = slices[v.y];
    if (!layer) continue;
    layer.pix[v.z * W + v.x] = v.color;
  }
  const folder = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "model";
  return {
    id: crypto.randomUUID(),
    name: titleFrom(name),
    folder,
    kind: "slices",
    slices,
    topTurns: 0,
    notes: [note],
  };
}

function titleFrom(name: string) {
  const clean = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
  if (!clean) return "Imported model";
  return clean.slice(0, 1).toUpperCase() + clean.slice(1);
}

export function parseVox(data: Uint8Array): VoxVoxel[] {
  if (data.length < 20) throw new Error("That .vox file is too small.");
  const magic = String.fromCharCode(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0);
  if (magic !== "VOX ") throw new Error("That file is not a .vox.");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const raw: { x: number; y: number; z: number; ci: number }[] = [];
  let palette: RGB[] | null = null;
  let sizeX = 256;
  let sizeY = 256;
  let sizeZ = 256;
  const walk = (offset: number, end: number) => {
    let cursor = offset;
    while (cursor + 12 <= end) {
      const id = String.fromCharCode(data[cursor] ?? 0, data[cursor + 1] ?? 0, data[cursor + 2] ?? 0, data[cursor + 3] ?? 0);
      const content = view.getInt32(cursor + 4, true);
      const children = view.getInt32(cursor + 8, true);
      const contentAt = cursor + 12;
      const childAt = contentAt + content;
      const next = childAt + children;
      if (content < 0 || children < 0 || next > end + 1) break;
      if (id === "SIZE" && content >= 12) {
        sizeX = view.getInt32(contentAt, true);
        sizeY = view.getInt32(contentAt + 4, true);
        sizeZ = view.getInt32(contentAt + 8, true);
      } else if (id === "RGBA" && content >= 256 * 4) {
        palette = [];
        for (let i = 0; i < 256; i++) {
          const o = contentAt + i * 4;
          palette.push([data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0]);
        }
      } else if (id === "XYZI" && content >= 4) {
        const n = view.getInt32(contentAt, true);
        const limitX = sizeX;
        const limitY = sizeY;
        const limitZ = sizeZ;
        for (let i = 0; i < n; i++) {
          const o = contentAt + 4 + i * 4;
          if (o + 3 >= data.length) break;
          const x = data[o] ?? 0;
          const y = data[o + 1] ?? 0;
          const z = data[o + 2] ?? 0;
          if (x >= limitX || y >= limitY || z >= limitZ) continue;
          raw.push({ x, y: z, z: y, ci: data[o + 3] ?? 1 });
        }
      }
      if (children > 0) walk(childAt, next);
      cursor = next;
    }
  };
  walk(8, data.length);
  return raw.map((voxel) => ({
    x: voxel.x,
    y: voxel.y,
    z: voxel.z,
    color: palette?.[Math.max(0, voxel.ci - 1)] ?? [180, 180, 180],
  }));
}
