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
export function meshArrays(built: BuiltModel, exploded = false, opts?: { flat?: boolean; onlyGlow?: boolean; skipGlow?: boolean; swap?: { from: number; to: number } | null }): MeshArrays {
  const voxels = exploded ? built.voxels : built.voxels.filter((voxel) => voxel.mask !== 0);
  const glow = glowColors(voxels, exploded);
  const quads = voxels.reduce((n, voxel) => {
    let add = 0;
    for (let f = 0; f < 6; f++) {
      if (!exploded && (voxel.mask & (1 << f)) === 0) continue;
      const painted = voxel.face[f] ?? -1;
      const hex = painted >= 0 ? painted : voxel.color;
      const lit = glow.has(hex);
      if (opts?.onlyGlow && !lit) continue;
      if (opts?.skipGlow && lit) continue;
      add++;
    }
    return n + add;
  }, 0);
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
      let hex = painted >= 0 ? painted : voxel.color;
      const lit = glow.has(hex);
      if (opts?.onlyGlow && !lit) continue;
      if (opts?.skipGlow && lit) continue;
      if (opts?.swap && nearHex(hex, opts.swap.from)) hex = opts.swap.to;
      const corners = face.q(voxel.x, voxel.y, voxel.z);
      const mapped = corners.map((corner) => place(corner[0] ?? 0, corner[1] ?? 0, corner[2] ?? 0, voxel.x, voxel.y, voxel.z));
      const shade = lit || opts?.flat ? 1 : (face.shade ?? 1);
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

function nearHex(hex: number, target: number) {
  return (
    Math.abs(((hex >> 16) & 255) - ((target >> 16) & 255)) <= 1 &&
    Math.abs(((hex >> 8) & 255) - ((target >> 8) & 255)) <= 1 &&
    Math.abs((hex & 255) - (target & 255)) <= 1
  );
}

export function emissiveHexes(voxels: { mask: number; face: number[]; color: number }[]): Set<number> {
  return glowColors(voxels, false);
}

function glowColors(voxels: { mask: number; face: number[]; color: number }[], exploded: boolean) {
  const counts = new Map<number, number>();
  let surf = 0;
  for (const voxel of voxels) {
    for (let f = 0; f < 6; f++) {
      if (!exploded && (voxel.mask & (1 << f)) === 0) continue;
      const painted = voxel.face[f] ?? -1;
      const hex = painted >= 0 ? painted : voxel.color;
      surf++;
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  }
  const glow = new Set<number>();
  if (!surf) return glow;
  for (const [hex, n] of counts) {
    if (n / surf > 0.14) continue;
    const r = (hex >> 16) & 255;
    const g = (hex >> 8) & 255;
    const b = hex & 255;
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = (maxC - minC) / Math.max(maxC, 1);
    const bright = (luma >= 180 && (sat >= 0.3 || luma >= 232)) || (maxC >= 215 && sat >= 0.62 && luma >= 110);
    if (bright) glow.add(hex);
  }
  return glow;
}
