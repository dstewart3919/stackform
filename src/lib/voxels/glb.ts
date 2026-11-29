import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { meshArrays } from "./mesh";
import { buildProjection } from "./project";
import { rasterToCanvas } from "./raster";
import type { BuiltModel } from "./types";

export async function encodeGlb(built: BuiltModel, meter = 1): Promise<Uint8Array> {
  const projected = built.project ? buildProjection(built) : null;
  const geometry = new THREE.BufferGeometry();
  let material: THREE.Material;
  let texture: THREE.Texture | null = null;
  if (projected && projected.faces > 0) {
    geometry.setAttribute("position", new THREE.BufferAttribute(projected.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(projected.normals, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(projected.uvs, 2));
    const canvas = document.createElement("canvas");
    rasterToCanvas(projected.atlas, 1, canvas);
    texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.flipY = false;
    texture.needsUpdate = true;
    material = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 1,
      metalness: 0,
      side: THREE.DoubleSide,
    });
  } else {
    const arrays = meshArrays(built);
    geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
    material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    });
  }
  geometry.translate(-built.w / 2, 0, -built.d / 2);
  if (meter !== 1) geometry.scale(meter, meter, meter);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = built.name;
  const scene = new THREE.Scene();
  scene.add(mesh);
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true });
  geometry.dispose();
  material.dispose();
  texture?.dispose();
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  return new TextEncoder().encode(typeof result === "string" ? result : JSON.stringify(result));
}