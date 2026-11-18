import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { meshArrays } from "@/lib/voxels/mesh";
import { rasterToCanvas } from "@/lib/voxels/raster";
import type { BuiltModel, Raster, RGB } from "@/lib/voxels/types";

export type Snap = "orbit" | "front" | "side" | "top";
export type StageMode = "solid" | "vertical" | "horizontal" | "cubes";

type Bounds = { w: number; h: number; d: number };

export function Viewport({
  built,
  mode,
  snap,
  resetKey,
  erase = false,
  onErase,
}: {
  built: BuiltModel;
  mode: StageMode;
  snap: Snap;
  resetKey: string;
  erase?: boolean;
  onErase?: (x: number, y: number, z: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const builtRef = useRef(built);
  const modeRef = useRef(mode);
  const snapRef = useRef(snap);
  const eraseRef = useRef(erase);
  const onEraseRef = useRef(onErase);
  builtRef.current = built;
  modeRef.current = mode;
  snapRef.current = snap;
  eraseRef.current = erase;
  onEraseRef.current = onErase;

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
      const targetY = stage === "vertical" ? bounds.h * 0.45 : stage === "horizontal" ? bounds.h * 0.48 : Math.max(bounds.h * 0.34, 1);
      const target = new THREE.Vector3(0, targetY, 0);
      const pos =
        kind === "front"
          ? stage === "vertical"
            ? new THREE.Vector3(0, targetY, -dist)
            : stage === "horizontal"
              ? new THREE.Vector3(0, targetY + dist * 0.55, -dist * 0.72)
              : new THREE.Vector3(0, bounds.h * 0.45, -dist)
          : kind === "side"
            ? stage === "vertical"
              ? new THREE.Vector3(-dist, targetY, dist * 0.12)
              : stage === "horizontal"
                ? new THREE.Vector3(-dist * 0.85, targetY + dist * 0.5, dist * 0.08)
                : new THREE.Vector3(-dist, bounds.h * 0.42, dist * 0.08)
            : kind === "top"
              ? new THREE.Vector3(0.01, dist * 1.15, 0.01)
              : stage === "horizontal"
                ? new THREE.Vector3(-dist * 0.38, targetY + dist * 0.82, -dist * 0.42)
                : stage === "vertical"
                  ? new THREE.Vector3(-dist * 0.55, targetY + dist * 0.42, -dist * 0.9)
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

    const addStack = (planes: Raster[], axis: "y" | "z") => {
      const model = builtRef.current;
      const layers = planes.filter((layer) => layer.pix.some(Boolean));
      if (!layers.length) {
        bounds = { w: model.w, h: model.h, d: model.d };
        return;
      }
      const gap = 1.65;
      const width = Math.max(...layers.map((layer) => layer.w));
      const height = Math.max(...layers.map((layer) => layer.h));
      layers.forEach((layer, index) => {
        const tex = sliceTexture(layer);
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35, side: THREE.DoubleSide });
        const geo = new THREE.PlaneGeometry(layer.w, layer.h);
        const mesh = new THREE.Mesh(geo, mat);
        if (axis === "y") {
          mesh.rotation.x = -Math.PI / 2;
          mesh.position.set(0, index * gap, 0);
        } else {
          mesh.position.set(0, layer.h / 2, (index - (layers.length - 1) / 2) * gap);
        }
        group.add(mesh);
        owned.push(tex, mat, geo);
      });
      bounds =
        axis === "y"
          ? { w: width, h: Math.max(gap, (layers.length - 1) * gap + 1), d: height }
          : { w: width, h: height, d: Math.max(gap, (layers.length - 1) * gap + 1) };
    };

    const xySlices = (model: BuiltModel): Raster[] => {
      const H = model.slices.length;
      const W = model.w;
      const out: Raster[] = [];
      for (let z = 0; z < model.d; z++) {
        const pix: (RGB | null)[] = new Array(W * H).fill(null);
        let any = false;
        for (let y = 0; y < H; y++) {
          const src = model.slices[y];
          if (!src || z >= src.h) continue;
          for (let x = 0; x < W && x < src.w; x++) {
            const color = src.pix[z * src.w + x];
            if (!color) continue;
            pix[(H - 1 - y) * W + x] = color;
            any = true;
          }
        }
        if (any) out.push({ w: W, h: H, pix });
      }
      return out;
    };

    const rebuild = () => {
      clearOwned();
      const kind = modeRef.current;
      if (kind === "cubes") addSolid(true);
      else if (kind === "horizontal") addStack(builtRef.current.slices, "y");
      else if (kind === "vertical") addStack(xySlices(builtRef.current), "z");
      else addSolid(false);
      const span = Math.max(bounds.w, bounds.d, 8);
      shadow.visible = true;
      grid.visible = true;
      shadow.scale.set(span * 1.2, span * 1.2, 1);
      grid.scale.set(Math.max(1, span / 18), 1, Math.max(1, span / 18));
    };

    const stopSpin = () => {
      spin = false;
    };
    const raycaster = new THREE.Raycaster();
    let pointerX = 0;
    let pointerY = 0;
    const onPointerDown = (event: PointerEvent) => {
      pointerX = event.clientX;
      pointerY = event.clientY;
      stopSpin();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!eraseRef.current || modeRef.current !== "solid") return;
      if (Math.hypot(event.clientX - pointerX, event.clientY - pointerY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(group.children, false)[0];
      if (!hit?.face) return;
      const local = (hit.object as THREE.Mesh).worldToLocal(hit.point.clone());
      local.addScaledVector(hit.face.normal.clone().normalize(), -0.2);
      const x = Math.floor(local.x);
      const y = Math.floor(local.y);
      const z = Math.floor(local.z);
      const model = builtRef.current;
      if (x < 0 || y < 0 || z < 0 || x >= model.w || y >= model.h || z >= model.d) return;
      onEraseRef.current?.(x, y, z);
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);
    controls.addEventListener("start", stopSpin);

    resize();
    rebuild();
    frameCamera(snapRef.current);
    const observer = new ResizeObserver(resize);
    observer.observe(el);

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (spin) group.rotation.y += dt * 0.35;
      controls.update();
      renderer.render(scene, camera);
      frameId = requestAnimationFrame(loop);
    };
    frameId = requestAnimationFrame(loop);

    const api = {
      rebuild,
      frame: frameCamera,
      setErase(on: boolean) {
        controls.enableRotate = !on;
        controls.enablePan = !on;
      },
    };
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
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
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

  useEffect(() => {
    const el = host.current as
      | (HTMLDivElement & { __stack?: { setErase?: (on: boolean) => void } })
      | null;
    el?.__stack?.setErase?.(erase);
    const canvas = el?.querySelector("canvas");
    if (canvas) canvas.style.cursor = erase ? "crosshair" : "";
  }, [erase]);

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