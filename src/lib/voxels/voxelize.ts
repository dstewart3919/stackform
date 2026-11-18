import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { RGB } from "./types";
import { voxelsToSource } from "./vox";

const MAX_AXIS = 64;

export async function modelFromGlb(name: string, data: ArrayBuffer | Uint8Array) {
  const buffer =
    data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer as ArrayBuffer, "");
  const voxels = voxelize(gltf.scene);
  return voxelsToSource(name, voxels, "Voxelized from glTF. The mesh surface was snapped to the grid, Y up.");
}

function materialColor(material: THREE.Material | THREE.Material[]): RGB {
  const mat = Array.isArray(material) ? material[0] : material;
  const colored = mat as THREE.MeshStandardMaterial;
  if (colored?.color) {
    return [Math.round(colored.color.r * 255), Math.round(colored.color.g * 255), Math.round(colored.color.b * 255)];
  }
  return [154, 168, 148];
}

function voxelize(root: THREE.Object3D): { x: number; y: number; z: number; color: RGB }[] {
  root.updateMatrixWorld(true);
  const triangles: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; color: RGB }[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute("position");
    if (!pos) return;
    const index = mesh.geometry.getIndex();
    const color = materialColor(mesh.material);
    const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    const push = (ia: number, ib: number, ic: number) => {
      triangles.push({ a: corner(ia), b: corner(ib), c: corner(ic), color });
    };
    if (index) {
      for (let i = 0; i < index.count; i += 3) push(index.getX(i), index.getX(i + 1), index.getX(i + 2));
    } else {
      for (let i = 0; i < pos.count; i += 3) push(i, i + 1, i + 2);
    }
  });
  if (!triangles.length) throw new Error("That glTF has no triangles.");
  if (triangles.length > 100000) throw new Error("That mesh is too heavy to voxelize. Export a simpler glTF.");

  const box = new THREE.Box3();
  for (const tri of triangles) box.expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
  const size = box.getSize(new THREE.Vector3());
  const longest = Math.max(size.x, size.y, size.z, 1e-6);
  const scale = (MAX_AXIS - 1) / longest;
  const W = Math.max(1, Math.round(size.x * scale) + 1);
  const H = Math.max(1, Math.round(size.y * scale) + 1);
  const D = Math.max(1, Math.round(size.z * scale) + 1);
  const grid = new Map<string, RGB>();
  const mark = (p: THREE.Vector3, color: RGB) => {
    const x = Math.round((p.x - box.min.x) * scale);
    const y = Math.round((p.y - box.min.y) * scale);
    const z = Math.round((p.z - box.min.z) * scale);
    if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return;
    grid.set(`${x},${y},${z}`, color);
  };
  const stride = triangles.length > 40000 ? 2 : 1;
  for (let t = 0; t < triangles.length; t += stride) {
    const tri = triangles[t];
    if (!tri) continue;
    const ab = tri.b.clone().sub(tri.a);
    const ac = tri.c.clone().sub(tri.a);
    const steps = Math.max(2, Math.ceil(Math.max(ab.length(), ac.length(), tri.b.distanceTo(tri.c)) * scale * 1.6));
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps - i; j++) {
        mark(tri.a.clone().addScaledVector(ab, i / steps).addScaledVector(ac, j / steps), tri.color);
      }
    }
  }
  return [...grid.entries()].map(([key, color]) => {
    const [x, y, z] = key.split(",").map((n) => Number(n));
    return { x: x ?? 0, y: y ?? 0, z: z ?? 0, color };
  });
}
