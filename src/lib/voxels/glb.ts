import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { meshArrays } from "./mesh";
import type { BuiltModel } from "./types";

export async function encodeGlb(built: BuiltModel): Promise<Uint8Array> {
  const arrays = meshArrays(built);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
  geometry.translate(-built.w / 2, 0, -built.d / 2);
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = built.name;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true });
  geometry.dispose();
  material.dispose();
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  return new TextEncoder().encode(typeof result === "string" ? result : JSON.stringify(result));
}
