import { zipSync } from "fflate";
import { clampPixels, paletteFromBuilt, yawSheet } from "./game";
import { emissiveHexes } from "./mesh";
import { buildProjection } from "./project";
import { rasterToCanvas } from "./raster";
import type { BuiltModel, Raster } from "./types";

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
  const glow = emissiveHexes(source);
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
  const mats: Uint8Array[] = [];
  for (let i = 0; i < palette.length; i++) {
    if (!glow.has(palette[i] ?? 0)) continue;
    mats.push(matl(i + 1));
  }
  const children = concat([
    chunk("SIZE", concat([u32(sizeX), u32(sizeY), u32(sizeZ)])),
    chunk("XYZI", xyzi),
    chunk("RGBA", rgba),
    ...mats,
  ]);
  return concat([new TextEncoder().encode("VOX "), u32(150), chunk("MAIN", new Uint8Array(), children)]);
}

function cstr(value: string) {
  const bytes = new TextEncoder().encode(value);
  return concat([u32(bytes.length), bytes]);
}

function matl(id: number) {
  const pairs: [string, string][] = [
    ["_type", "_emit"],
    ["_emit", "1"],
    ["_flux", "1"],
  ];
  const body = concat([u32(id), u32(pairs.length), ...pairs.flatMap(([key, value]) => [cstr(key), cstr(value)])]);
  return chunk("MATL", body);
}

export function sliceSheetCanvas(built: BuiltModel) {
  const layers = built.slices.length ? built.slices : [];
  const w = Math.max(1, built.w);
  const h = Math.max(1, built.d);
  const canvas = document.createElement("canvas");
  canvas.width = w * Math.max(1, layers.length);
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  layers.forEach((layer, index) => {
    const tile = document.createElement("canvas");
    rasterToCanvas(layer, 1, tile);
    ctx.drawImage(tile, index * w, 0);
  });
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  clampPixels(image.data, paletteFromBuilt(built));
  ctx.putImageData(image, 0, 0);
  return canvas;
}

/** Orthographic yaw frames. 1 voxel = 1 pixel. No elevation. Colors stay on the source palette. */
export function directionCanvas(built: BuiltModel, count: 8 | 16, outline = false) {
  const sheet = yawSheet(built, count, outline);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, sheet.w);
  canvas.height = Math.max(1, sheet.h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;
  const tile = document.createElement("canvas");
  rasterToCanvas(sheet, 1, tile);
  ctx.drawImage(tile, 0, 0);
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

/** Greedy mesh, or a planar reprojection when the hull has sprites. 1 voxel = 0.1 m, origin at the bottom center. */
export function encodeObj(built: BuiltModel): { obj: string; mtl: string; atlas: Raster | null } {
  if (built.project) {
    const projected = buildProjection(built);
    if (projected) {
      const name = slug(built.name);
      const scale = 0.1;
      const ox = built.w / 2;
      const oz = built.d / 2;
      const lines = [
        "# planar mesh, sprites reprojected, nearest filter, 1 voxel = 0.1 m, origin at bottom center",
        `mtllib ${name}.mtl`,
        "usemtl atlas",
      ];
      const { positions, uvs } = projected;
      let index = 1;
      for (let i = 0; i < positions.length; i += 18) {
        const ids: number[] = [];
        const uvBase = (i / 3) * 2;
        for (const corner of [0, 1, 2, 5]) {
          const o = i + corner * 3;
          const x = ((positions[o] ?? 0) - ox) * scale;
          const y = (positions[o + 1] ?? 0) * scale;
          const z = ((positions[o + 2] ?? 0) - oz) * scale;
          const u = uvs[uvBase + corner * 2] ?? 0;
          const v = uvs[uvBase + corner * 2 + 1] ?? 0;
          lines.push(`v ${x.toFixed(4)} ${y.toFixed(4)} ${z.toFixed(4)}`);
          lines.push(`vt ${u.toFixed(5)} ${(1 - v).toFixed(5)}`);
          ids.push(index++);
        }
        lines.push(`f ${ids.map((id) => `${id}/${id}`).join(" ")}`);
      }
      const mtl = [
        "# Diffuse atlas. Set the image filter to nearest / closest.",
        "newmtl atlas",
        "Kd 1.0000 1.0000 1.0000",
        `map_Kd ${name}-atlas.png`,
        "illum 1",
        "",
      ].join("\n");
      return { obj: `${lines.join("\n")}\n`, mtl, atlas: projected.atlas };
    }
  }
  const source = built.shell ? built.voxels.filter((voxel) => voxel.mask) : built.voxels;
  const key = (x: number, y: number, z: number) => (y * built.d + z) * built.w + x;
  const colorAt = new Map<number, number>();
  for (const voxel of source) colorAt.set(key(voxel.x, voxel.y, voxel.z), voxel.color);
  const has = (x: number, y: number, z: number) => colorAt.has(key(x, y, z));
  const faces: { verts: [number, number, number][]; color: number }[] = [];
  const pushRect = (
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    color: number,
    at: (u: number, v: number) => [number, number, number],
  ) => {
    faces.push({
      color,
      verts: [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)],
    });
  };
  const sweep = (
    U: number,
    V: number,
    sample: (u: number, v: number) => number | null,
    at: (u: number, v: number) => [number, number, number],
  ) => {
    const used = new Uint8Array(U * V);
    const atCell = (u: number, v: number) => used[v * U + u];
    for (let v = 0; v < V; v++) {
      for (let u = 0; u < U; u++) {
        if (atCell(u, v)) continue;
        const color = sample(u, v);
        if (color === null) {
          used[v * U + u] = 1;
          continue;
        }
        let w = 1;
        while (u + w < U && !atCell(u + w, v) && sample(u + w, v) === color) w++;
        let h = 1;
        while (v + h < V) {
          let row = true;
          for (let k = 0; k < w; k++) {
            if (atCell(u + k, v + h) || sample(u + k, v + h) !== color) row = false;
          }
          if (!row) break;
          h++;
        }
        for (let dv = 0; dv < h; dv++) for (let du = 0; du < w; du++) used[(v + dv) * U + (u + du)] = 1;
        pushRect(u, v, u + w, v + h, color, at);
      }
    }
  };

  const scale = 0.1;
  const ox = built.w / 2;
  const oz = built.d / 2;
  const place = (x: number, y: number, z: number): [number, number, number] => [
    (x - ox) * scale,
    y * scale,
    (z - oz) * scale,
  ];

  for (let y = 0; y < built.h; y++) {
    sweep(
      built.w,
      built.d,
      (x, z) => (has(x, y, z) && !has(x, y + 1, z) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (x, z) => place(x, y + 1, z),
    );
    sweep(
      built.w,
      built.d,
      (x, z) => (has(x, y, z) && !has(x, y - 1, z) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (x, z) => place(x, y, z),
    );
  }
  for (let z = 0; z < built.d; z++) {
    sweep(
      built.w,
      built.h,
      (x, y) => (has(x, y, z) && !has(x, y, z + 1) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (x, y) => place(x, y, z + 1),
    );
    sweep(
      built.w,
      built.h,
      (x, y) => (has(x, y, z) && !has(x, y, z - 1) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (x, y) => place(x, y, z),
    );
  }
  for (let x = 0; x < built.w; x++) {
    sweep(
      built.d,
      built.h,
      (z, y) => (has(x, y, z) && !has(x + 1, y, z) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (z, y) => place(x + 1, y, z),
    );
    sweep(
      built.d,
      built.h,
      (z, y) => (has(x, y, z) && !has(x - 1, y, z) ? (colorAt.get(key(x, y, z)) ?? 0) : null),
      (z, y) => place(x, y, z),
    );
  }

  const colors = [...new Set(faces.map((face) => face.color))];
  const mtlName = (color: number) => `c_${color.toString(16).padStart(6, "0")}`;
  const mtl = [
    "# Kd is the voxel color. If you replace it with a map, set the filter to nearest.",
    ...colors.map((color) => {
      const r = ((color >> 16) & 255) / 255;
      const g = ((color >> 8) & 255) / 255;
      const b = (color & 255) / 255;
      return `newmtl ${mtlName(color)}\nKd ${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}\nillum 0\n`;
    }),
  ].join("\n");

  const lines = [
    "# greedy mesh, 1 voxel = 0.1 m, origin at bottom center",
    `mtllib ${slug(built.name)}.mtl`,
  ];
  let index = 1;
  let current = -1;
  for (const face of faces) {
    if (face.color !== current) {
      lines.push(`usemtl ${mtlName(face.color)}`);
      current = face.color;
    }
    const ids = face.verts.map((vert) => {
      lines.push(`v ${vert[0].toFixed(4)} ${vert[1].toFixed(4)} ${vert[2].toFixed(4)}`);
      return index++;
    });
    lines.push(`f ${ids.join(" ")}`);
  }
  return { obj: `${lines.join("\n")}\n`, mtl, atlas: null };
}
