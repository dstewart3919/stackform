import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { meshArrays, emissiveHexes } from "@/lib/voxels/mesh";
import { recolorRaster, shadeColor, shadeLayer, STAGE_VOXELS } from "@/lib/voxels/game";
import { buildProjection } from "@/lib/voxels/project";
import { rasterToCanvas } from "@/lib/voxels/raster";
import type { BuiltModel, Raster, RGB, Socket } from "@/lib/voxels/types";

export type Snap = "orbit" | "front" | "side" | "top";
export type StageMode = "solid" | "vertical" | "horizontal" | "cubes";

type Bounds = { w: number; h: number; d: number };

export function Viewport({
  built,
  mode,
  snap,
  resetKey,
  erase = false,
  paint = false,
  socket = false,
  shape = false,
  sockets = [],
  tint = null,
  team = 0xd24a3a,
  sliceSides = true,
  flyIn = false,
  onErase,
  onPaint,
  onSocket,
  onShape,
}: {
  built: BuiltModel;
  mode: StageMode;
  snap: Snap;
  resetKey: string;
  erase?: boolean;
  paint?: boolean;
  socket?: boolean;
  /** Click a face to push or pull that column end. */
  shape?: boolean;
  sockets?: readonly Socket[];
  /** Source color to preview as `team`. Not written into the export. */
  tint?: number | null;
  team?: number;
  /** Give each stack slice a thickness so it stays solid from the side. */
  sliceSides?: boolean;
  /** Slide each slice in from off screen, bottom first. */
  flyIn?: boolean;
  onErase?: (x: number, y: number, z: number) => void;
  onPaint?: (x: number, y: number, z: number) => void;
  onSocket?: (x: number, y: number, z: number) => void;
  onShape?: (x: number, y: number, z: number, end: "front" | "back") => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const builtRef = useRef(built);
  const modeRef = useRef(mode);
  const snapRef = useRef(snap);
  const eraseRef = useRef(erase);
  const paintRef = useRef(paint);
  const socketRef = useRef(socket);
  const shapeRef = useRef(shape);
  const socketsRef = useRef(sockets);
  const tintRef = useRef(tint);
  const teamRef = useRef(team);
  const sidesRef = useRef(sliceSides);
  const flyRef = useRef(flyIn);
  const onEraseRef = useRef(onErase);
  const onPaintRef = useRef(onPaint);
  const onSocketRef = useRef(onSocket);
  const onShapeRef = useRef(onShape);
  builtRef.current = built;
  modeRef.current = mode;
  snapRef.current = snap;
  eraseRef.current = erase;
  paintRef.current = paint;
  socketRef.current = socket;
  shapeRef.current = shape;
  socketsRef.current = sockets;
  tintRef.current = tint;
  teamRef.current = team;
  sidesRef.current = sliceSides;
  flyRef.current = flyIn;
  onEraseRef.current = onErase;
  onPaintRef.current = onPaint;
  onSocketRef.current = onSocket;
  onShapeRef.current = onShape;

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x141614, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.BasicShadowMap;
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

    const hemi = new THREE.HemisphereLight(0xe7eee4, 0x6a655c, 1.15);
    const sun = new THREE.DirectionalLight(0xfff6e4, 1.45);
    sun.position.set(24, 48, 18);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    const sunTarget = new THREE.Object3D();
    sun.target = sunTarget;
    scene.add(hemi, sun, sunTarget);
    const group = new THREE.Group();
    scene.add(group);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshLambertMaterial({ color: 0x9a9a9a }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.08;
    ground.receiveShadow = true;
    scene.add(ground);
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
    let resumeSpin = false;
    const flights: { mesh: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3; delay: number; dur: number }[] = [];
    let flightTime = 0;

    const clearFlights = () => {
      flights.length = 0;
      flightTime = 0;
    };

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };

    const frameCamera = (kind: Snap) => {
      const stage = modeRef.current;
      const radius = Math.max(Math.hypot(bounds.w, bounds.h, bounds.d) * 0.5, STAGE_VOXELS * 0.5);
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
      const projected = !exploded && model.project ? buildProjection(model) : null;
      if (projected && projected.faces > 0) {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(projected.positions, 3));
        geometry.setAttribute("normal", new THREE.BufferAttribute(projected.normals, 3));
        geometry.setAttribute("uv", new THREE.BufferAttribute(projected.uvs, 2));
        const canvas = document.createElement("canvas");
        rasterToCanvas(recolorRaster(projected.atlas, tintRef.current, teamRef.current), 1, canvas);
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.flipY = false;
        tex.needsUpdate = true;
        material = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = true;
        mesh.position.set(-model.w / 2, 0, -model.d / 2);
        group.add(mesh);
        owned.push(tex);
      } else {
        const swap = tintRef.current == null ? null : { from: tintRef.current, to: teamRef.current };
        const arrays = meshArrays(model, exploded, { flat: true, skipGlow: true, swap });
        geometry = new THREE.BufferGeometry();
        if (arrays.faces > 0) {
          geometry.setAttribute("position", new THREE.BufferAttribute(arrays.positions, 3));
          geometry.setAttribute("normal", new THREE.BufferAttribute(arrays.normals, 3));
          geometry.setAttribute("color", new THREE.BufferAttribute(arrays.colors, 3));
          material = new THREE.MeshLambertMaterial({ vertexColors: true });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.castShadow = true;
          mesh.position.set(-model.w / 2, 0, -model.d / 2);
          group.add(mesh);
        }
      }
      const glow = meshArrays(model, exploded, { flat: true, onlyGlow: true, swap: tintRef.current == null ? null : { from: tintRef.current, to: teamRef.current } });
      if (glow.faces > 0) {
        const glowGeo = new THREE.BufferGeometry();
        glowGeo.setAttribute("position", new THREE.BufferAttribute(glow.positions, 3));
        glowGeo.setAttribute("color", new THREE.BufferAttribute(glow.colors, 3));
        const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
        const glowMesh = new THREE.Mesh(glowGeo, glowMat);
        glowMesh.castShadow = true;
        glowMesh.position.set(-model.w / 2, 0, -model.d / 2);
        group.add(glowMesh);
        owned.push(glowGeo, glowMat);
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
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.premultiplyAlpha = false;
      tex.needsUpdate = true;
      return tex;
    };

    const sliceMaterial = (tex: THREE.Texture, bothSides: boolean) =>
      new THREE.MeshBasicMaterial({
        map: tex,
        alphaTest: 0.5,
        side: bothSides ? THREE.DoubleSide : THREE.FrontSide,
      });

    const addStack = (planes: Raster[], axis: "y" | "z") => {
      const model = builtRef.current;
      const drawn = planes
        .map((layer, index) => ({ layer, index }))
        .filter((item) => item.layer.pix.some(Boolean));
      if (!drawn.length) {
        bounds = { w: model.w, h: model.h, d: model.d };
        return;
      }
      const gap = 1.65;
      const width = Math.max(...drawn.map((item) => item.layer.w));
      const height = Math.max(...drawn.map((item) => item.layer.h));
      const fly = flyRef.current && !reduce;
      const stagger = drawn.length > 24 ? 0.045 : 0.07;
      const travel = Math.max(width, height, STAGE_VOXELS) * 1.8;
      const glow = axis === "y" ? emissiveHexes(model.voxels) : null;
      drawn.forEach(({ layer, index }, order) => {
        const shaded = axis === "y" ? shadeLayer(layer, index, model.slices.length, glow ?? undefined) : layer;
        const tex = sliceTexture(recolorRaster(shaded, tintRef.current, teamRef.current));
        const thick = sidesRef.current ? 0.9 : 0;
        const rest = new THREE.Vector3();
        let mesh: THREE.Mesh;
        if (thick > 0) {
          const box =
            axis === "y"
              ? new THREE.BoxGeometry(layer.w, thick, layer.h)
              : new THREE.BoxGeometry(layer.w, layer.h, thick);
          const sideMat = sliceMaterial(tex, false);
          mesh = new THREE.Mesh(box, sideMat);
          mesh.castShadow = true;
          if (axis === "y") rest.set(0, order * gap, 0);
          else rest.set(0, layer.h / 2, (order - (drawn.length - 1) / 2) * gap);
          owned.push(tex, sideMat, box);
        } else {
          const mat = sliceMaterial(tex, true);
          const geo = new THREE.PlaneGeometry(layer.w, layer.h);
          mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = true;
          if (axis === "y") {
            mesh.rotation.x = -Math.PI / 2;
            rest.set(0, order * gap, 0);
          } else {
            rest.set(0, layer.h / 2, (order - (drawn.length - 1) / 2) * gap);
          }
          owned.push(tex, mat, geo);
        }
        mesh.position.copy(rest);
        group.add(mesh);
        if (fly) {
          const from = rest.clone();
          from.x += travel;
          from.y += Math.min(36, travel * 0.22);
          mesh.position.copy(from);
          mesh.visible = false;
          flights.push({ mesh, from, to: rest, delay: order * stagger, dur: 0.5 });
        }
      });
      if (fly && flights.length) {
        if (spin) resumeSpin = true;
        spin = false;
      }
      bounds =
        axis === "y"
          ? { w: width, h: Math.max(gap, (drawn.length - 1) * gap + 1), d: height }
          : { w: width, h: height, d: Math.max(gap, (drawn.length - 1) * gap + 1) };
    };

    const xySlices = (model: BuiltModel): Raster[] => {
      const H = model.slices.length;
      const W = model.w;
      const glow = emissiveHexes(model.voxels);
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
            const hex = (color[0] << 16) | (color[1] << 8) | color[2];
            pix[(H - 1 - y) * W + x] = glow.has(hex) ? [color[0], color[1], color[2]] : shadeColor(color, y, H);
            any = true;
          }
        }
        if (any) out.push({ w: W, h: H, pix });
      }
      return out;
    };

    const rebuild = () => {
      clearOwned();
      clearFlights();
      const kind = modeRef.current;
      if (kind === "cubes") addSolid(true);
      else if (kind === "horizontal") addStack(builtRef.current.slices, "y");
      else if (kind === "vertical") addStack(xySlices(builtRef.current), "z");
      else addSolid(false);
      if (modeRef.current === "solid") {
        const model = builtRef.current;
        for (const socket of socketsRef.current) {
          const geo = new THREE.BoxGeometry(0.28, 0.28, 0.28);
          const mat = new THREE.MeshBasicMaterial({ color: 0xc46a32 });
          const marker = new THREE.Mesh(geo, mat);
          marker.position.set(socket.x + 0.5 - model.w / 2, socket.y + 0.5, socket.z + 0.5 - model.d / 2);
          group.add(marker);
          owned.push(geo, mat);
        }
      }
      const span = Math.max(bounds.w, bounds.d, bounds.h, STAGE_VOXELS);
      if (!flights.length && resumeSpin) {
        spin = true;
        resumeSpin = false;
      }
      shadow.visible = false;
      grid.visible = true;
      ground.scale.set(span * 4, span * 4, 1);
      const cam = sun.shadow.camera;
      cam.left = -span;
      cam.right = span;
      cam.top = span;
      cam.bottom = -span;
      cam.near = 0.5;
      cam.far = span * 6;
      cam.updateProjectionMatrix();
      sun.position.set(span * 0.55, span * 1.35, span * 0.4);
      sunTarget.position.set(0, bounds.h * 0.3, 0);
      grid.scale.set(Math.max(1, span / 18), 1, Math.max(1, span / 18));
    };

    const stopSpin = () => {
      spin = false;
      resumeSpin = false;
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
      if (modeRef.current !== "solid") return;
      if (!eraseRef.current && !paintRef.current && !socketRef.current && !shapeRef.current) return;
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
      if (shapeRef.current) {
        const normal = hit.face.normal;
        const ax = Math.abs(normal.x);
        const ay = Math.abs(normal.y);
        const az = Math.abs(normal.z);
        const end =
          az >= ax && az >= ay ? (normal.z > 0.25 ? "back" : "front") : z * 2 < model.d ? "front" : "back";
        onShapeRef.current?.(x, y, z, end);
      } else if (socketRef.current) onSocketRef.current?.(x, y, z);
      else if (paintRef.current) onPaintRef.current?.(x, y, z);
      else onEraseRef.current?.(x, y, z);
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
      if (flights.length) {
        flightTime += dt;
        let done = true;
        for (const flight of flights) {
          const t = (flightTime - flight.delay) / flight.dur;
          if (t <= 0) {
            flight.mesh.visible = false;
            done = false;
            continue;
          }
          flight.mesh.visible = true;
          const eased = t >= 1 ? 1 : 1 - (1 - t) ** 3;
          flight.mesh.position.lerpVectors(flight.from, flight.to, eased);
          if (eased < 1) done = false;
        }
        if (done) {
          flights.length = 0;
          if (resumeSpin) {
            spin = true;
            resumeSpin = false;
          }
        }
      }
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
  }, [built, mode, sliceSides, flyIn, sockets, tint, team]);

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
    el?.__stack?.setErase?.(erase || paint || socket || shape);
    const canvas = el?.querySelector("canvas");
    if (canvas) canvas.style.cursor = erase || paint || socket || shape ? "crosshair" : "";
  }, [erase, paint, socket, shape]);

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