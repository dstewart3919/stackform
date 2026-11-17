import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { meshArrays } from "@/lib/voxels/mesh";
import { rasterToCanvas } from "@/lib/voxels/raster";
import type { BuiltModel, Raster } from "@/lib/voxels/types";

export type Snap = "orbit" | "front" | "side" | "top";
export type StageMode = "solid" | "vertical" | "horizontal" | "cubes";

type Bounds = { w: number; h: number; d: number };

export function Viewport({
  built,
  mode,
  snap,
  resetKey,
}: {
  built: BuiltModel;
  mode: StageMode;
  snap: Snap;
  resetKey: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const builtRef = useRef(built);
  const modeRef = useRef(mode);
  const snapRef = useRef(snap);
  builtRef.current = built;
  modeRef.current = mode;
  snapRef.current = snap;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x141614, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    renderer.domElement.className = "h-full w-full touch-none";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 4000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.85;
    controls.minDistance = 2;
    controls.maxDistance = 8000;

    const group = new THREE.Group();
    scene.add(group);
    const shadowTex = shadowTexture();
    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = -0.02;
    shadow.renderOrder = -1;
    scene.add(shadow);

    const grid = new THREE.GridHelper(40, 20, 0x3c4638, 0x242b22);
    grid.position.y = -0.04;
    scene.add(grid);

    let geometry: THREE.BufferGeometry | null = null;
    let material: THREE.Material | null = null;
    let owned: { dispose: () => void }[] = [];
    let bounds: Bounds = { w: 1, h: 1, d: 1 };
    let spin = !reduce;
    let frameId = 0;
    let last = performance.now();

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };

    const frameCamera = (kind: Snap) => {
      const stage = modeRef.current;
      const radius = Math.hypot(bounds.w, bounds.h, bounds.d) * 0.5;
      const dist = Math.max(8, radius / Math.sin((32 * Math.PI) / 360) * 0.92);
      const targetY =
        stage === "horizontal" ? 0 : stage === "vertical" ? bounds.h * 0.48 : Math.max(bounds.h * 0.34, 1);
      const target = new THREE.Vector3(0, targetY, 0);
      const pos =
        kind === "front"
          ? stage === "horizontal"
            ? new THREE.Vector3(0, dist * 0.04, dist)
            : stage === "vertical"
              ? new THREE.Vector3(0, targetY + dist * 0.55, -dist * 0.72)
              : new THREE.Vector3(0, bounds.h * 0.45, -dist)
          : kind === "side"
            ? stage === "horizontal"
              ? new THREE.Vector3(dist, dist * 0.06, dist * 0.2)
              : stage === "vertical"
                ? new THREE.Vector3(-dist * 0.85, targetY + dist * 0.5, dist * 0.08)
                : new THREE.Vector3(-dist, bounds.h * 0.42, dist * 0.08)
            : kind === "top"
              ? new THREE.Vector3(0.01, dist * 1.15, 0.01)
              : stage === "vertical"
                ? new THREE.Vector3(-dist * 0.38, targetY + dist * 0.82, -dist * 0.42)
                : stage === "horizontal"
                  ? new THREE.Vector3(dist * 0.04, dist * 0.18, dist)
                  : new THREE.Vector3(-dist * 0.62, dist * 0.42, -dist * 0.92);
      camera.position.copy(pos);
      controls.target.copy(target);
      controls.update();
      group.rotation.y = 0;
    };

    const clearOwned = () => {
      geometry?.dispose();
      material?.dispose();
      geometry = null;
      material = null;
      for (const item of owned) item.dispose();
      owned = [];
      group.clear();
      group.scale.setScalar(1);
      group.position.set(0, 0, 0);
    };

    const addSolid = (exploded: boolean) => {
      const model = builtRef.current;
      const arrays = meshArrays(model, exploded);
      geometry = new THREE.BufferGeometry();
      if (arrays.faces > 0) {
        geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
        geometry.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
        geometry.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
        material = new THREE.MeshBasicMaterial({ vertexColors: true });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(-model.w / 2, 0, -model.d / 2);
        group.add(mesh);
      }
      const spread = exploded ? 1.72 : 1;
      bounds = { w: model.w * spread, h: model.h * spread, d: model.d * spread };
    };

    const sliceTexture = (raster: Raster) => {
      const canvas = document.createElement("canvas");
      rasterToCanvas(raster, 1, canvas);
      const tex = new THREE.CanvasTexture(canvas);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    const addLayers = (axis: "vertical" | "horizontal") => {
      const model = builtRef.current;
      const layers = model.slices.filter((layer) => layer.pix.some(Boolean));
      if (!layers.length) {
        bounds = { w: model.w, h: model.h, d: model.d };
        return;
      }
      if (axis === "vertical") {
        const gap = 1.65;
        const width = Math.max(...layers.map((layer) => layer.w));
        const depth = Math.max(...layers.map((layer) => layer.h));
        layers.forEach((layer, index) => {
          const tex = sliceTexture(layer);
          const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide });
          const geo = new THREE.PlaneGeometry(layer.w, layer.h);
          const mesh = new THREE.Mesh(geo, mat);
          mesh.rotation.x = -Math.PI / 2;
          mesh.position.set(0, index * gap, 0);
          group.add(mesh);
          owned.push(tex, mat, geo);
        });
        bounds = { w: width, h: Math.max(gap, (layers.length - 1) * gap + 1), d: depth };
        return;
      }
      const cols = Math.max(1, Math.ceil(Math.sqrt(layers.length)));
      const rows = Math.ceil(layers.length / cols);
      const cellW = Math.max(...layers.map((layer) => layer.w));
      const cellH = Math.max(...layers.map((layer) => layer.h));
      const gap = Math.max(2, Math.round(Math.max(cellW, cellH) * 0.08));
      const gridW = cols * cellW + (cols - 1) * gap;
      const gridH = rows * cellH + (rows - 1) * gap;
      layers.forEach((layer, index) => {
        const col = index % cols;
        const row = Math.floor(index / cols);
        const tex = sliceTexture(layer);
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide });
        const geo = new THREE.PlaneGeometry(layer.w, layer.h);
        const mesh = new THREE.Mesh(geo, mat);
        const x = col * (cellW + gap) + cellW / 2 - gridW / 2;
        const y = (rows - 1 - row) * (cellH + gap) + cellH / 2 - gridH / 2;
        mesh.position.set(x, y, 0);
        group.add(mesh);
        owned.push(tex, mat, geo);
      });
      bounds = { w: gridW, h: gridH, d: Math.max(4, Math.min(gridW, gridH) * 0.04) };
    };

    const rebuild = () => {
      clearOwned();
      const kind = modeRef.current;
      if (kind === "cubes") addSolid(true);
      else if (kind === "vertical") addLayers("vertical");
      else if (kind === "horizontal") addLayers("horizontal");
      else addSolid(false);
      const span = Math.max(bounds.w, bounds.d, 8);
      const floor = kind !== "horizontal";
      shadow.visible = floor;
      grid.visible = floor;
      shadow.scale.set(span * 1.2, span * 1.2, 1);
      grid.scale.set(Math.max(1, span / 18), 1, Math.max(1, span / 18));
    };

    const stopSpin = () => {
      spin = false;
    };
    renderer.domElement.addEventListener("pointerdown", stopSpin);
    controls.addEventListener("start", stopSpin);

    resize();
    rebuild();
    frameCamera(snapRef.current);
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (spin && modeRef.current !== "horizontal") group.rotation.y += dt * 0.35;
      controls.update();
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(loop);
    };
    frameId = requestAnimationFrame(loop);

    const api = { rebuild, frame: frameCamera };
    el.dataset.ready = "1";
    (el as HTMLDivElement & { __stack?: typeof api }).__stack = api;

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
      controls.dispose();
      clearOwned();
      shadow.geometry.dispose();
      (shadow.material as THREE.Material).dispose();
      shadowTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
    // Mount once. Model and mode swaps go through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = host.current as
      | (HTMLDivElement & { __stack?: { rebuild: () => void; frame: (s: Snap) => void } })
      | null;
    el?.__stack?.rebuild();
  }, [built, mode]);

  useEffect(() => {
    const el = host.current as
      | (HTMLDivElement & { __stack?: { rebuild: () => void; frame: (s: Snap) => void } })
      | null;
    el?.__stack?.frame(snap);
  }, [snap, resetKey, mode]);

  return <div ref={host} className="absolute inset-0" />;
}

function shadowTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
    grad.addColorStop(0, "rgba(0,0,0,0.45)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}