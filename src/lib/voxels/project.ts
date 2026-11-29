import type { BuiltModel, Raster, RGB } from "./types";

export type Projection = {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  atlas: Raster;
  faces: number;
};

type Sheet = { raster: Raster; x: number; y: number };

/**
 * Greedy planar mesh. Coplanar exposed faces become one quad, and that quad's
 * UVs land on the orthographic sprite that faces it. Nearest filtering keeps
 * the pixels square. A missing view uses the charcoal swatch, never #000000.
 */
export function buildProjection(built: BuiltModel): Projection | null {
  const views = built.project;
  if (!views) return null;
  const maskAt = new Map<number, number>();
  const key = (x: number, y: number, z: number) => (y * built.d + z) * built.w + x;
  for (const voxel of built.voxels) {
    if (!voxel.mask) continue;
    maskAt.set(key(voxel.x, voxel.y, voxel.z), voxel.mask);
  }
  if (!maskAt.size) return null;

  const sheets: Sheet[] = [];
  let cursor = 0;
  let atlasH = 1;
  const place = (raster: Raster | null): Sheet | null => {
    if (!raster || raster.w < 1 || raster.h < 1) return null;
    const sheet = { raster, x: cursor, y: 0 };
    cursor += raster.w;
    atlasH = Math.max(atlasH, raster.h);
    sheets.push(sheet);
    return sheet;
  };
  const front = place(views.front);
  const back = place(views.back);
  const side = place(views.side);
  const sideRight = place(views.sideRight ?? views.side);
  const top = place(views.top);
  const bottom = place(views.bottom);
  const swatchX = cursor;
  cursor += 1;
  const atlasW = Math.max(cursor, 1);
  const pix: (RGB | null)[] = new Array(atlasW * atlasH).fill(null);
  for (const sheet of sheets) {
    for (let y = 0; y < sheet.raster.h; y++) {
      for (let x = 0; x < sheet.raster.w; x++) {
        pix[(sheet.y + y) * atlasW + sheet.x + x] = sheet.raster.pix[y * sheet.raster.w + x] ?? null;
      }
    }
  }
  pix[swatchX] = [36, 38, 46];
  const swatch: [number, number] = [(swatchX + 0.5) / atlasW, 0.5 / atlasH];

  const uv = (sheet: Sheet | null, ix: number, iy: number): [number, number] => {
    if (!sheet) return swatch;
    return [(sheet.x + ix) / atlasW, (sheet.y + iy) / atlasH];
  };

  const pos: number[] = [];
  const nrm: number[] = [];
  const uvs: number[] = [];
  const pushTri = (
    corners: [number, number, number][],
    tex: [number, number][],
    normal: [number, number, number],
  ) => {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const corner = corners[i]!;
      const st = tex[i]!;
      pos.push(corner[0], corner[1], corner[2]);
      nrm.push(normal[0], normal[1], normal[2]);
      uvs.push(st[0], st[1]);
    }
  };

  const exposed = (x: number, y: number, z: number, bit: number) => ((maskAt.get(key(x, y, z)) ?? 0) & bit) !== 0;

  const sweep = (
    U: number,
    V: number,
    sample: (u: number, v: number) => boolean,
    emit: (u0: number, v0: number, u1: number, v1: number) => void,
  ) => {
    const used = new Uint8Array(U * V);
    for (let v = 0; v < V; v++) {
      for (let u = 0; u < U; u++) {
        if (used[v * U + u]) continue;
        if (!sample(u, v)) {
          used[v * U + u] = 1;
          continue;
        }
        let w = 1;
        while (u + w < U && !used[v * U + u + w] && sample(u + w, v)) w++;
        let h = 1;
        outer: while (v + h < V) {
          for (let k = 0; k < w; k++) {
            if (used[(v + h) * U + u + k] || !sample(u + k, v + h)) break outer;
          }
          h++;
        }
        for (let dv = 0; dv < h; dv++) for (let du = 0; du < w; du++) used[(v + dv) * U + u + du] = 1;
        emit(u, v, u + w, v + h);
      }
    }
  };

  const { w: W, h: H, d: D } = built;
  for (let y = 0; y < H; y++) {
    sweep(
      W,
      D,
      (x, z) => exposed(x, y, z, 8),
      (x0, z0, x1, z1) => {
        pushTri(
          [
            [x0, y + 1, z0],
            [x0, y + 1, z1],
            [x1, y + 1, z1],
            [x1, y + 1, z0],
          ],
          [uv(top, x0, D - z0), uv(top, x0, D - z1), uv(top, x1, D - z1), uv(top, x1, D - z0)],
          [0, 1, 0],
        );
      },
    );
    sweep(
      W,
      D,
      (x, z) => exposed(x, y, z, 4),
      (x0, z0, x1, z1) => {
        pushTri(
          [
            [x0, y, z0],
            [x1, y, z0],
            [x1, y, z1],
            [x0, y, z1],
          ],
          [uv(bottom, x0, D - z0), uv(bottom, x1, D - z0), uv(bottom, x1, D - z1), uv(bottom, x0, D - z1)],
          [0, -1, 0],
        );
      },
    );
  }
  for (let z = 0; z < D; z++) {
    sweep(
      W,
      H,
      (x, y) => exposed(x, y, z, 16),
      (x0, y0, x1, y1) => {
        pushTri(
          [
            [x0, y0, z],
            [x0, y1, z],
            [x1, y1, z],
            [x1, y0, z],
          ],
          [uv(front, x0, H - y0), uv(front, x0, H - y1), uv(front, x1, H - y1), uv(front, x1, H - y0)],
          [0, 0, -1],
        );
      },
    );
    sweep(
      W,
      H,
      (x, y) => exposed(x, y, z, 32),
      (x0, y0, x1, y1) => {
        pushTri(
          [
            [x0, y0, z + 1],
            [x1, y0, z + 1],
            [x1, y1, z + 1],
            [x0, y1, z + 1],
          ],
          [uv(back, x0, H - y0), uv(back, x1, H - y0), uv(back, x1, H - y1), uv(back, x0, H - y1)],
          [0, 0, 1],
        );
      },
    );
  }
  for (let x = 0; x < W; x++) {
    sweep(
      D,
      H,
      (z, y) => exposed(x, y, z, 1),
      (z0, y0, z1, y1) => {
        pushTri(
          [
            [x, y0, z0],
            [x, y0, z1],
            [x, y1, z1],
            [x, y1, z0],
          ],
          [uv(side, z0, H - y0), uv(side, z1, H - y0), uv(side, z1, H - y1), uv(side, z0, H - y1)],
          [-1, 0, 0],
        );
      },
    );
    sweep(
      D,
      H,
      (z, y) => exposed(x, y, z, 2),
      (z0, y0, z1, y1) => {
        pushTri(
          [
            [x + 1, y0, z0],
            [x + 1, y1, z0],
            [x + 1, y1, z1],
            [x + 1, y0, z1],
          ],
          [
            uv(sideRight, z0, H - y0),
            uv(sideRight, z0, H - y1),
            uv(sideRight, z1, H - y1),
            uv(sideRight, z1, H - y0),
          ],
          [1, 0, 0],
        );
      },
    );
  }

  if (!pos.length) return null;
  return {
    positions: Float32Array.from(pos),
    normals: Float32Array.from(nrm),
    uvs: Float32Array.from(uvs),
    atlas: { w: atlasW, h: atlasH, pix },
    faces: pos.length / 18,
  };
}
