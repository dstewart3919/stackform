import type { BuiltModel, MeshArrays } from "./types";

const SHADE = [0.84, 0.84, 0.62, 1, 0.94, 0.9];

function lin(c: number) {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

/**
 * Exposed faces only. A cube with all six neighbors filled is never emitted.
 * A gap (split layer) leaves those faces open, so both sides of the split stay.
 */
export function meshArrays(built: BuiltModel, exploded = false): MeshArrays {
  const voxels = exploded ? built.voxels : built.voxels.filter((voxel) => voxel.mask !== 0);
  const quads = voxels.reduce((n, voxel) => n + (exploded ? 6 : bitCount(voxel.mask)), 0);
  const positions = new Float32Array(quads * 18);
  const normals = new Float32Array(quads * 18);
  const colors = new Float32Array(quads * 18);
  let p = 0;
  let n = 0;
  let c = 0;
  const place = (px: number, py: number, pz: number, vx: number, vy: number, vz: number) => {
    if (!exploded) return [px, py, pz];
    const inset = 0.22;
    const ix = vx + inset + (px - vx) * (1 - inset * 2);
    const iy = vy + inset + (py - vy) * (1 - inset * 2);
    const iz = vz + inset + (pz - vz) * (1 - inset * 2);
    const spread = 1.72;
    const cx = built.w / 2;
    const cy = built.h / 2;
    const cz = built.d / 2;
    return [cx + (ix - cx) * spread, cy + (iy - cy) * spread, cz + (iz - cz) * spread];
  };
  const push = (xyz: number[], normal: number[], shade: number, hex: number) => {
    positions[p++] = xyz[0] ?? 0;
    positions[p++] = xyz[1] ?? 0;
    positions[p++] = xyz[2] ?? 0;
    normals[n++] = normal[0] ?? 0;
    normals[n++] = normal[1] ?? 0;
    normals[n++] = normal[2] ?? 0;
    colors[c++] = lin((hex >> 16) & 255) * shade;
    colors[c++] = lin((hex >> 8) & 255) * shade;
    colors[c++] = lin(hex & 255) * shade;
  };
  const faces = [
    { bit: 1, n: [-1, 0, 0], shade: SHADE[0], q: (x: number, y: number, z: number) => [[x, y, z], [x, y, z + 1], [x, y + 1, z + 1], [x, y + 1, z]] },
    { bit: 2, n: [1, 0, 0], shade: SHADE[1], q: (x: number, y: number, z: number) => [[x + 1, y, z], [x + 1, y + 1, z], [x + 1, y + 1, z + 1], [x + 1, y, z + 1]] },
    { bit: 4, n: [0, -1, 0], shade: SHADE[2], q: (x: number, y: number, z: number) => [[x, y, z], [x + 1, y, z], [x + 1, y, z + 1], [x, y, z + 1]] },
    { bit: 8, n: [0, 1, 0], shade: SHADE[3], q: (x: number, y: number, z: number) => [[x, y + 1, z], [x, y + 1, z + 1], [x + 1, y + 1, z + 1], [x + 1, y + 1, z]] },
    { bit: 16, n: [0, 0, -1], shade: SHADE[4], q: (x: number, y: number, z: number) => [[x, y, z], [x, y + 1, z], [x + 1, y + 1, z], [x + 1, y, z]] },
    { bit: 32, n: [0, 0, 1], shade: SHADE[5], q: (x: number, y: number, z: number) => [[x, y, z + 1], [x + 1, y, z + 1], [x + 1, y + 1, z + 1], [x, y + 1, z + 1]] },
  ] as const;

  for (const voxel of voxels) {
    for (let f = 0; f < faces.length; f++) {
      const face = faces[f];
      if (!face) continue;
      if (!exploded && (voxel.mask & face.bit) === 0) continue;
      const painted = voxel.face[f] ?? -1;
      const hex = painted >= 0 ? painted : voxel.color;
      const corners = face.q(voxel.x, voxel.y, voxel.z);
      const mapped = corners.map((corner) => place(corner[0] ?? 0, corner[1] ?? 0, corner[2] ?? 0, voxel.x, voxel.y, voxel.z));
      const shade = face.shade ?? 1;
      const [v0, v1, v2, v3] = mapped;
      push(v0 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
      push(v1 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
      push(v2 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
      push(v0 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
      push(v2 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
      push(v3 ?? [0, 0, 0], face.n as unknown as number[], shade, hex);
    }
  }
  return { positions, normals, colors, faces: quads };
}

function bitCount(mask: number) {
  let n = 0;
  for (let b = mask; b; b >>= 1) n += b & 1;
  return n;
}
