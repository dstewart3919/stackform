// File writers that don't need three.js: OBJ + MTL, MagicaVoxel .vox.
const toSRGB = (x) => Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
const hex6 = (c) => c.toString(16).padStart(6, '0');

/**
 * OBJ with per-material colour groups when the palette is small (voxel art), otherwise vertex colours
 * (the widely supported "v x y z r g b" extension read by Blender, MeshLab, ZBrush).
 */
export function writeOBJ(mesh, name) {
  if (mesh.uv) return writeTexturedOBJ(mesh, name);
  const { position: P, index: I } = mesh, C = mesh.baseColor || mesh.color, nV = P.length / 3; // palette groups ignore AO shading
  const rgb = new Uint32Array(nV);
  for (let i = 0; i < nV; i++) rgb[i] = (toSRGB(C[i * 3]) << 16) | (toSRGB(C[i * 3 + 1]) << 8) | toSRGB(C[i * 3 + 2]);
  const groups = new Map();
  for (let t = 0; t < I.length; t += 3) { const k = rgb[I[t]]; let g = groups.get(k); if (!g) groups.set(k, g = []); g.push(t); }
  const usePalette = mesh.flat && groups.size <= 256;
  const L = [`# Pixel Sculpt`, `mtllib ${name}.mtl`, `o ${name}`];
  for (let i = 0; i < nV; i++) {
    const v = `v ${P[i * 3].toFixed(5)} ${P[i * 3 + 1].toFixed(5)} ${P[i * 3 + 2].toFixed(5)}`;
    const V = mesh.color; // vertex colours keep the AO shading
    L.push(usePalette ? v : `${v} ${(V[i * 3] ** (1 / 2.2)).toFixed(4)} ${(V[i * 3 + 1] ** (1 / 2.2)).toFixed(4)} ${(V[i * 3 + 2] ** (1 / 2.2)).toFixed(4)}`);
  }
  const mtl = ['# Pixel Sculpt'];
  if (usePalette) {
    for (const [k, tris] of groups) {
      L.push(`usemtl c_${hex6(k)}`);
      for (const t of tris) L.push(`f ${I[t] + 1} ${I[t + 1] + 1} ${I[t + 2] + 1}`);
      mtl.push(`newmtl c_${hex6(k)}`, `Kd ${(((k >> 16) & 255) / 255).toFixed(4)} ${(((k >> 8) & 255) / 255).toFixed(4)} ${((k & 255) / 255).toFixed(4)}`, 'Ka 0 0 0', 'Ks 0 0 0', 'd 1', 'illum 1', '');
    }
  } else {
    L.push('usemtl vertex_colour');
    for (let t = 0; t < I.length; t += 3) L.push(`f ${I[t] + 1} ${I[t + 1] + 1} ${I[t + 2] + 1}`);
    mtl.push('newmtl vertex_colour', 'Kd 1 1 1', 'Ka 0 0 0', 'Ks 0 0 0', 'd 1', 'illum 1');
  }
  return { obj: L.join('\n') + '\n', mtl: mtl.join('\n') + '\n', palette: usePalette };
}

function writeTexturedOBJ(mesh, name) {
  const { position: P, index: I, uv: T, normal: N } = mesh, nV = P.length / 3;
  const L = ['# Pixel Sculpt', `mtllib ${name}.mtl`, `o ${name}`];
  for (let i = 0; i < nV; i++) L.push(`v ${P[i * 3].toFixed(5)} ${P[i * 3 + 1].toFixed(5)} ${P[i * 3 + 2].toFixed(5)}`);
  for (let i = 0; i < nV; i++) L.push(`vt ${T[i * 2].toFixed(5)} ${T[i * 2 + 1].toFixed(5)}`);
  if (N) for (let i = 0; i < nV; i++) L.push(`vn ${N[i * 3].toFixed(4)} ${N[i * 3 + 1].toFixed(4)} ${N[i * 3 + 2].toFixed(4)}`);
  L.push(`usemtl ${name}`);
  const f = (v) => (N ? `${v}/${v}/${v}` : `${v}/${v}`);
  for (let t = 0; t < I.length; t += 3) L.push(`f ${f(I[t] + 1)} ${f(I[t + 1] + 1)} ${f(I[t + 2] + 1)}`);
  const mtl = ['# Pixel Sculpt', `newmtl ${name}`, 'Kd 1 1 1', 'Ka 0 0 0', 'Ks 0 0 0', 'd 1', 'illum 1', `map_Kd ${name}.png`, ''];
  return { obj: L.join('\n') + '\n', mtl: mtl.join('\n'), palette: false };
}

/** Reduce a list of 0xRRGGBB colours to at most `max` by dropping low bits until they fit. Returns a mapper. */
function paletteFor(colors, max = 255) {
  for (let bits = 8; bits >= 1; bits--) {
    const sh = 8 - bits, q = (c) => (((c >> 16 & 255) >> sh << sh) << 16) | (((c >> 8 & 255) >> sh << sh) << 8) | ((c & 255) >> sh << sh);
    const set = new Map(); for (const c of colors) { const k = q(c); if (!set.has(k)) set.set(k, set.size); if (set.size > max) break; }
    if (set.size <= max) return { list: [...set.keys()], index: (c) => set.get(q(c)) + 1 };
  }
}

/** MagicaVoxel .vox (version 150). Z is up in MagicaVoxel; our front (+Z) maps to -Y. */
export function writeVOX(vox) {
  const [nx, ny, nz] = vox.dims, items = [], used = new Set();
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const q = i + nx * (j + ny * k); if (vox.occ[q]) { items.push([i, nz - 1 - k, j, vox.col[q]]); used.add(vox.col[q]); } }
  if (Math.max(nx, ny, nz) > 256) throw new Error('MagicaVoxel models are limited to 256 voxels per side');
  const pal = paletteFor(used);
  const size = chunk('SIZE', u32s([nx, nz, ny]));
  const xyzi = new Uint8Array(4 + items.length * 4), dv = new DataView(xyzi.buffer);
  dv.setUint32(0, items.length, true);
  items.forEach(([x, y, z, c], n) => { xyzi[4 + n * 4] = x; xyzi[5 + n * 4] = y; xyzi[6 + n * 4] = z; xyzi[7 + n * 4] = pal.index(c); });
  const rgba = new Uint8Array(1024);
  pal.list.forEach((c, n) => { rgba[n * 4] = c >> 16 & 255; rgba[n * 4 + 1] = c >> 8 & 255; rgba[n * 4 + 2] = c & 255; rgba[n * 4 + 3] = 255; });
  const children = concat([size, chunk('XYZI', xyzi), chunk('RGBA', rgba)]);
  const main = concat([ascii('MAIN'), u32s([0, children.length]), children]);
  return { data: concat([ascii('VOX '), u32s([150]), main]), colors: pal.list.length, reduced: pal.list.length < used.size };
}
const ascii = (s) => new TextEncoder().encode(s);
const u32s = (a) => { const b = new Uint8Array(a.length * 4), d = new DataView(b.buffer); a.forEach((v, i) => d.setUint32(i * 4, v, true)); return b; };
const concat = (arrs) => { const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0)); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; };
const chunk = (id, content) => concat([ascii(id), u32s([content.length, 0]), content]);
