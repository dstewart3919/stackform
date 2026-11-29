import { clsx } from "clsx";
import { Box, Boxes, Download, FolderOpen, GalleryHorizontal, GalleryVertical, Plus, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildModel, bakeSlices, carveBuilt } from "@/lib/voxels/build";
import { canvasPng, directionCanvas, downloadBytes, encodeObj, encodeVox, sliceSheetCanvas, slug, zipFiles } from "@/lib/voxels/encode";
import { mirrorSockets, paletteFromBuilt } from "@/lib/voxels/game";
import { engineFiles } from "@/lib/voxels/pack";
import { fileToRaster, filesFromList, modelFromSlots, modelsFromFiles, readDataTransfer, type LoadedFile } from "@/lib/voxels/ingest";
import { reliefRaster } from "@/lib/voxels/inflate";
import { rasterToCanvas, viewsFromSlices } from "@/lib/voxels/raster";
import { VIEW_RULES } from "@/lib/voxels/rules";
import { sampleLibrary } from "@/lib/voxels/sample";
import type { AutoHeight, Fit, FrameSource, InflateMode, ModelSource, Raster, Socket, ViewName } from "@/lib/voxels/types";
import type { Snap, StageMode } from "@/components/viewport";

const MODES: { id: StageMode; label: string; icon: React.ReactNode }[] = [
  { id: "solid", label: "Solid", icon: <Box className="size-4" /> },
  { id: "horizontal", label: "Horizontal", icon: <GalleryHorizontal className="size-4" /> },
  { id: "vertical", label: "Vertical", icon: <GalleryVertical className="size-4" /> },
  { id: "cubes", label: "Cubes", icon: <Boxes className="size-4" /> },
];

const VIEWS: { id: ViewName; label: string }[] = [
  { id: "side", label: "Side" },
  { id: "front", label: "Front" },
  { id: "back", label: "Back" },
  { id: "top", label: "Top" },
];

type Align = Pick<Fit, "noseRight" | "topTurns" | "flipFrontX" | "flipBackX">;

const EMPTY_SOCKETS: Socket[] = [];

const TEAMS: { name: string; hex: number }[] = [
  { name: "red", hex: 0xd24a3a },
  { name: "blue", hex: 0x3a6fd2 },
  { name: "gold", hex: 0xe2b15a },
  { name: "leaf", hex: 0x6faf62 },
];

function frameSource(model: ModelSource, frame: FrameSource): ModelSource {
  return { ...model, kind: frame.kind, views: frame.views, slices: frame.slices, frames: undefined };
}

type StageProps = {
  built: import("@/lib/voxels/types").BuiltModel;
  mode: StageMode;
  snap: Snap;
  resetKey: string;
  erase: boolean;
  paint: boolean;
  sliceSides?: boolean;
  flyIn?: boolean;
  socket?: boolean;
  shape?: boolean;
  sockets?: readonly Socket[];
  tint?: number | null;
  team?: number;
  onErase: (x: number, y: number, z: number) => void;
  onPaint: (x: number, y: number, z: number) => void;
  onSocket?: (x: number, y: number, z: number) => void;
  onShape?: (x: number, y: number, z: number, end: "front" | "back") => void;
};

export function StackApp() {
  const [models, setModels] = useState<ModelSource[]>(() => sampleLibrary());
  const libraryIds = useRef(new Set(models.map((model) => model.id)));
  const [activeId, setActiveId] = useState("sample-fofr");
  const [shell, setShell] = useState(true);
  const [strip, setStrip] = useState(false);
  const [carveBelly, setCarveBelly] = useState(true);
  const [roundness, setRoundness] = useState(0);
  const [depthScale, setDepthScale] = useState(1);
  const [biasTop, setBiasTop] = useState(1);
  const [biasMid, setBiasMid] = useState(1);
  const [biasBot, setBiasBot] = useState(1);
  const [repeatSides, setRepeatSides] = useState(false);
  const [project, setProject] = useState(true);
  const [bottomFromTop, setBottomFromTop] = useState(false);
  const [bottomSolid, setBottomSolid] = useState(false);
  const [bottomColor, setBottomColor] = useState("#000000");
  const [repairMasks, setRepairMasks] = useState(true);
  const [inflate, setInflate] = useState<InflateMode>("off");
  const [pillow, setPillow] = useState(0);
  const [dome, setDome] = useState(0);
  const [bodyBias, setBodyBias] = useState(false);
  const [autoHeight, setAutoHeight] = useState<AutoHeight>("off");
  const [colorCarve, setColorCarve] = useState(false);
  const [pushes, setPushes] = useState<Record<string, string[]>>({});
  const [shaping, setShaping] = useState<"push" | "pull" | null>(null);
  const [yawOutline, setYawOutline] = useState(false);
  const [tint, setTint] = useState<number | null>(null);
  const [team, setTeam] = useState(0xd24a3a);
  const [frameIndex, setFrameIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [fps, setFps] = useState<8 | 12>(8);
  const [pingPong, setPingPong] = useState(false);
  const [meter, setMeter] = useState(0.1);
  const [socketOn, setSocketOn] = useState(false);
  const [sockets, setSockets] = useState<Record<string, Socket[]>>({});
  const [pendingSocket, setPendingSocket] = useState<{ x: number; y: number; z: number } | null>(null);
  const [socketName, setSocketName] = useState("exhaust");
  const [thick, setThick] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [brushing, setBrushing] = useState(false);
  const [carves, setCarves] = useState<Record<string, string[]>>({});
  const [align, setAlign] = useState<Record<string, Align>>({});
  const [mode, setMode] = useState<StageMode>("solid");
  const [sliceSides, setSliceSides] = useState(true);
  const [flyStack, setFlyStack] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [snap, setSnap] = useState<Snap>("orbit");
  const [snapTick, setSnapTick] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [Stage, setStage] = useState<((props: StageProps) => React.ReactNode) | null>(null);
  const [slots, setSlots] = useState<Partial<Record<ViewName, Raster>>>({});
  const [layers, setLayers] = useState<Raster[]>([]);
  const [slotName, setSlotName] = useState("");

  useEffect(() => {
    let live = true;
    void import("@/components/viewport").then((mod) => {
      if (live) setStage(() => mod.Viewport);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("stackform-sockets");
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, Socket[]>;
      if (parsed && typeof parsed === "object") setSockets(parsed);
    } catch {
      /* keep the empty set */
    }
  }, []);

  useEffect(() => {
    setFrameIndex(0);
    setPlaying(false);
    setPendingSocket(null);
  }, [activeId]);

  const active = models.find((model) => model.id === activeId) ?? models[0] ?? null;
  const fitFor = (model: ModelSource): Fit => {
    const tweak = align[model.id];
    return {
      shell,
      stripOutline: strip,
      noseRight: tweak?.noseRight ?? model.noseRight ?? false,
      topTurns: tweak?.topTurns ?? model.topTurns,
      flipFrontX: tweak?.flipFrontX ?? false,
      flipBackX: tweak?.flipBackX ?? true,
      skin: thick ? 2 : 1,
      carveBelly,
      roundness,
      depthScale,
      biasTop,
      biasMid,
      biasBot,
      repeatSides,
      project,
      bottomFromTop,
      bottomSolid,
      bottomColor: Number.parseInt(bottomColor.slice(1), 16) || 0,
      repairMasks,
      inflate,
      pillow,
      dome,
      bodyBias,
      autoHeight,
      colorCarve,
      columnPush: pushes[model.id] ?? [],
    };
  };
  const built = useMemo(() => {
    if (!active) return null;
    return carveBuilt(buildModel(active, fitFor(active)), carves[active.id] ?? []);
  }, [active, align, shell, strip, thick, carveBelly, roundness, depthScale, biasTop, biasMid, biasBot, repeatSides, project, bottomFromTop, bottomSolid, bottomColor, repairMasks, carves, inflate, pillow, dome, bodyBias, autoHeight, colorCarve, pushes]);
  const shown = useMemo(() => {
    if (!built || !active) return built;
    const frames = active.frames;
    if (!frames || frames.length < 2 || frameIndex <= 0) return built;
    const frame = frames[frameIndex];
    if (!frame) return built;
    const tweak = align[active.id];
    const fit = fitFor(active);
    return buildModel(frameSource(active, frame), {
      ...fit,
      topTurns: tweak ? fit.topTurns : (frame.topTurns ?? fit.topTurns),
      noseRight: tweak ? fit.noseRight : (frame.noseRight ?? fit.noseRight),
    });
  }, [built, active, frameIndex, align]);

  useEffect(() => {
    if (!playing) return;
    const count = active?.frames?.length ?? 0;
    if (count < 2) return;
    let dir = 1;
    const id = window.setInterval(() => {
      setFrameIndex((index) => {
        if (!pingPong) return (index + 1) % count;
        let next = index + dir;
        if (next >= count) {
          dir = -1;
          next = Math.max(0, count - 2);
        } else if (next < 0) {
          dir = 1;
          next = Math.min(count - 1, 1);
        }
        return next;
      });
    }, 1000 / fps);
    return () => window.clearInterval(id);
  }, [playing, fps, active, pingPong]);

  const patchAlign = (partial: Partial<Align>) => {
    if (!active) return;
    setAlign((prev) => {
      const current: Align = prev[active.id] ?? {
        noseRight: active.noseRight ?? false,
        topTurns: active.topTurns,
        flipFrontX: false,
        flipBackX: true,
      };
      return { ...prev, [active.id]: { ...current, ...partial } };
    });
  };

  const turn = align[active?.id ?? ""]?.topTurns ?? active?.topTurns ?? 0;
  const noseRight = align[active?.id ?? ""]?.noseRight ?? active?.noseRight ?? false;
  const flipBackX = align[active?.id ?? ""]?.flipBackX ?? true;
  const erased = carves[active?.id ?? ""]?.length ?? 0;

  function paintAt(x: number, y: number, z: number) {
    if (!active) return;
    const key = `${x},${y},${z}`;
    setCarves((prev) => {
      const list = prev[active.id] ?? [];
      if (!list.includes(key)) return prev;
      return { ...prev, [active.id]: list.filter((item) => item !== key) };
    });
  }

  function eraseAt(x: number, y: number, z: number) {
    if (!active) return;
    const key = `${x},${y},${z}`;
    setCarves((prev) => {
      const list = prev[active.id] ?? [];
      if (list.includes(key)) return prev;
      return { ...prev, [active.id]: [...list, key] };
    });
  }

  function shapeAt(x: number, y: number, _z: number, end: "front" | "back") {
    if (!active) return;
    const key = `${end === "back" ? "b" : "f"},${x},${y}`;
    setPushes((prev) => {
      const list = prev[active.id] ?? [];
      if (shaping === "pull") {
        const at = list.lastIndexOf(key);
        if (at < 0) return prev;
        const next = list.slice();
        next.splice(at, 1);
        return { ...prev, [active.id]: next };
      }
      return { ...prev, [active.id]: [...list, key] };
    });
  }

  function keepHeight() {
    if (!active?.views) return;
    const src = active.views.front ?? active.views.side ?? active.views.back;
    if (!src) return;
    const mode = autoHeight === "grass" ? "grass" : "bright";
    const backSrc = active.views.back ?? src;
    const heightFront = reliefRaster(src, mode);
    const heightBack = active.views.back ? reliefRaster(backSrc, mode) : heightFront;
    setModels((prev) =>
      prev.map((model) =>
        model.id === active.id && model.views ? { ...model, views: { ...model.views, heightFront, heightBack } } : model,
      ),
    );
  }

  async function take(entries: LoadedFile[]) {
    setBusy("Reading views");
    setError(null);
    try {
      const next = await modelsFromFiles(entries);
      if (!next.length) {
        setError("No views found. Name files front, side, top, and back — or drop a .vox or .glb.");
        return;
      }
      setModels((prev) => [...next, ...prev]);
      const first = next[0];
      if (first) setActiveId(first.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read those images.");
    } finally {
      setBusy(null);
    }
  }

  function frameList(model: ModelSource, primary: import("@/lib/voxels/types").BuiltModel) {
    const frames = model.frames ?? [];
    if (frames.length < 2) return [];
    const tweak = align[model.id];
    return frames.map((frame, index) => {
      if (index === 0) return primary;
      const fit = fitFor(model);
      return buildModel(frameSource(model, frame), {
        ...fit,
        topTurns: tweak ? fit.topTurns : (frame.topTurns ?? fit.topTurns),
        noseRight: tweak ? fit.noseRight : (frame.noseRight ?? fit.noseRight),
      });
    });
  }

  function togglePicked(id: string) {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function commitSockets(next: Record<string, Socket[]>) {
    setSockets(next);
    try {
      localStorage.setItem("stackform-sockets", JSON.stringify(next));
    } catch {
      /* the session still has them */
    }
  }

  function addSocket() {
    if (!active || !pendingSocket) return;
    const name = socketName.trim() || "socket";
    const list = (sockets[active.id] ?? []).filter((item) => item.name !== name);
    commitSockets({ ...sockets, [active.id]: [...list, { name, ...pendingSocket }] });
    setPendingSocket(null);
  }

  function engineOpts(id: string) {
    return {
      fps,
      outline: yawOutline,
      tint,
      sockets: sockets[id] ?? EMPTY_SOCKETS,
      meter,
      loop: (pingPong ? "pingpong" : true) as true | "pingpong",
    };
  }

  async function pack(kind: "glb" | "vox" | "png" | "turn" | "yaw16" | "obj" | "zip") {
    if (!built || !active) return;
    setBusy("Packing");
    setError(null);
    try {
      const name = slug(built.name);
      if (kind === "glb") {
        const { encodeGlb } = await import("@/lib/voxels/glb");
        downloadBytes(await encodeGlb(built), `${name}.glb`, "model/gltf-binary");
        return;
      }
      if (kind === "vox") {
        downloadBytes(encodeVox(built), `${name}.vox`, "application/octet-stream");
        return;
      }
      if (kind === "png") {
        downloadBytes(await canvasPng(sliceSheetCanvas(built)), `${name}-slices.png`, "image/png");
        return;
      }
      if (kind === "turn") {
        downloadBytes(await canvasPng(directionCanvas(built, 8, yawOutline)), `${name}-yaw-8.png`, "image/png");
        return;
      }
      if (kind === "yaw16") {
        downloadBytes(await canvasPng(directionCanvas(built, 16, yawOutline)), `${name}-yaw-16.png`, "image/png");
        return;
      }
      if (kind === "obj") {
        const mesh = encodeObj(built);
        downloadBytes(new TextEncoder().encode(mesh.obj), `${name}.obj`, "text/plain");
        downloadBytes(new TextEncoder().encode(mesh.mtl), `${name}.mtl`, "text/plain");
        if (mesh.atlas) {
          const canvas = document.createElement("canvas");
          rasterToCanvas(mesh.atlas, 1, canvas);
          downloadBytes(await canvasPng(canvas), `${name}-atlas.png`, "image/png");
        }
        return;
      }
      const files = await engineFiles(built, frameList(active, built), "", engineOpts(active.id));
      downloadBytes(zipFiles(files), `${name}-engine.zip`, "application/zip");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(null);
    }
  }

  async function exportSelected() {
    const chosen = models.filter((model) => picked.has(model.id));
    if (!chosen.length) return;
    setBusy("Packing");
    setError(null);
    try {
      const files: Record<string, Uint8Array> = {};
      const used = new Set<string>();
      const listed: { name: string; folder: string }[] = [];
      for (const model of chosen) {
        const primary =
          model.id === active?.id && built
            ? built
            : carveBuilt(buildModel(model, fitFor(model)), carves[model.id] ?? []);
        let folder = slug(model.name);
        if (used.has(folder)) {
          let n = 2;
          while (used.has(`${folder}-${n}`)) n++;
          folder = `${folder}-${n}`;
        }
        used.add(folder);
        Object.assign(files, await engineFiles(primary, frameList(model, primary), folder, engineOpts(model.id)));
        listed.push({ name: model.name, folder });
      }
      files["manifest.json"] = new TextEncoder().encode(
        JSON.stringify(
          { generator: "stackform", meter: 0.1, pixel: 1, pivot: "bottom-center", groundY: 0, models: listed },
          null,
          2,
        ),
      );
      downloadBytes(zipFiles(files), "stackform-selected.zip", "application/zip");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="relative flex h-dvh flex-col overflow-hidden bg-bg text-fg"
      onDragOver={(event) => {
        event.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        void readDataTransfer(event.dataTransfer).then((files) => void take(files));
      }}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-line px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="grid grid-cols-2 gap-0.5" aria-hidden="true">
            <i className="size-2 bg-fg" />
            <i className="size-2 bg-leaf" />
            <i className="size-2 bg-clay" />
            <i className="size-2 bg-leaf" />
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-tight">Stackform</p>
            <p className="hidden text-xs text-muted sm:block">Pixel views to outer voxels</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-leaf px-3 text-sm font-medium text-leaf-ink"
          >
            <FolderOpen className="size-4" />
            View model
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="stage-pane relative bg-bg">
          {Stage && (shown ?? built) ? (
            <Stage
              built={(shown ?? built)!}
              mode={mode}
              snap={snap}
              resetKey={`${active?.id ?? ""}-${snapTick}`}
              erase={erasing && mode === "solid"}
              paint={brushing && mode === "solid"}
              socket={socketOn && mode === "solid"}
              shape={shaping !== null && mode === "solid"}
              sockets={sockets[active?.id ?? ""] ?? EMPTY_SOCKETS}
              tint={tint}
              team={team}
              sliceSides={sliceSides}
              flyIn={flyStack && (mode === "horizontal" || mode === "vertical")}
              onErase={eraseAt}
              onPaint={paintAt}
              onSocket={(x, y, z) => setPendingSocket({ x, y, z })}
              onShape={shapeAt}
            />
          ) : (
            <div className="absolute inset-0 grid place-items-center text-sm text-muted">Stacking cubes…</div>
          )}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
            <div className="pointer-events-auto rounded-lg bg-surface/90 px-3 py-2 backdrop-blur-sm">
              <p className="text-sm font-medium">{active?.name ?? "No model"}</p>
              <p className="font-mono text-xs text-muted">
                {built ? `${built.surface.toLocaleString()} outer` : "—"}
                {built && shell ? ` · ${built.skipped.toLocaleString()} interior skipped` : ""}
                {(active?.frames?.length ?? 0) > 1 ? ` · frame ${frameIndex + 1}/${active?.frames?.length}` : ""}
                {erased ? ` · ${erased} erased` : ""}
              </p>
              {erasing ? <p className="text-xs text-clay">Click a cube to cut it out.</p> : null}
              {brushing ? <p className="text-xs text-leaf">Click an erased cube to put it back.</p> : null}
              {socketOn ? <p className="text-xs text-clay">Click a cube, then name the socket.</p> : null}
              {shaping === "push" ? <p className="text-xs text-clay">Click a face. That end sinks one voxel.</p> : null}
              {shaping === "pull" ? <p className="text-xs text-leaf">Click a face. That end comes back out one voxel.</p> : null}
            </div>
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-2 p-3">
            <div className="pointer-events-auto flex gap-2 overflow-x-auto">
              {MODES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={clsx(
                    "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                    mode === item.id ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                  )}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMode("solid");
                  setBrushing(false);
                  setSocketOn(false);
                  setShaping(null);
                  setErasing((value) => !value);
                }}
                className={clsx(
                  "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                  erasing ? "bg-clay text-fg" : "bg-surface text-fg",
                )}
              >
                Erase
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("solid");
                  setErasing(false);
                  setSocketOn(false);
                  setShaping(null);
                  setBrushing((value) => !value);
                }}
                className={clsx(
                  "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                  brushing ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                )}
              >
                Brush
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("solid");
                  setErasing(false);
                  setBrushing(false);
                  setShaping(null);
                  setSocketOn((value) => !value);
                }}
                className={clsx(
                  "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                  socketOn ? "bg-clay text-fg" : "bg-surface text-fg",
                )}
              >
                Socket
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("solid");
                  setErasing(false);
                  setBrushing(false);
                  setSocketOn(false);
                  setShaping((value) => (value === "push" ? null : "push"));
                }}
                className={clsx(
                  "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                  shaping === "push" ? "bg-clay text-fg" : "bg-surface text-fg",
                )}
              >
                Push
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("solid");
                  setErasing(false);
                  setBrushing(false);
                  setSocketOn(false);
                  setShaping((value) => (value === "pull" ? null : "pull"));
                }}
                className={clsx(
                  "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                  shaping === "pull" ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                )}
              >
                Pull
              </button>
              {(active?.frames?.length ?? 0) > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setPlaying((value) => !value)}
                    className={clsx(
                      "inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm",
                      playing ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                    )}
                  >
                    {playing ? "Pause" : "Play"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFps((value) => (value === 8 ? 12 : 8))}
                    className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-surface px-3 text-sm"
                  >
                    {fps} fps
                  </button>
                  <button
                    type="button"
                    onClick={() => setPingPong((value) => !value)}
                    className={clsx(
                      "inline-flex min-h-11 shrink-0 items-center rounded-full px-3 text-sm",
                      pingPong ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                    )}
                  >
                    Ping-pong
                  </button>
                </>
              ) : null}
              {mode === "horizontal" || mode === "vertical" ? (
                <>
                  <button
                    type="button"
                    onClick={() => setSliceSides((value) => !value)}
                    className={clsx(
                      "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                      sliceSides ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                    )}
                  >
                    Slice sides
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlyStack((value) => !value)}
                    className={clsx(
                      "inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm",
                      flyStack ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                    )}
                  >
                    Fly in
                  </button>
                </>
              ) : null}
              {erased ? (
                <button
                  type="button"
                  onClick={() => {
                    if (!active) return;
                    setCarves((prev) => ({ ...prev, [active.id]: (prev[active.id] ?? []).slice(0, -1) }));
                  }}
                  className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-surface px-3 text-sm"
                >
                  Undo
                </button>
              ) : null}
            </div>
            <div className="pointer-events-auto flex gap-2 overflow-x-auto">
              {(
                [
                  ["orbit", "3/4"],
                  ["front", "Front"],
                  ["side", "Side"],
                  ["top", "Top"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={clsx(
                    "min-h-11 shrink-0 rounded-full px-3 text-sm",
                    snap === id ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                  )}
                  onClick={() => {
                    setSnap(id);
                    setSnapTick((tick) => tick + 1);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {dragOver ? (
            <div className="absolute inset-3 grid place-items-center rounded-xl border border-dashed border-leaf bg-bg/80 text-sm">
              Drop a folder of models
            </div>
          ) : null}
        </section>

        <aside className="dock-pane flex flex-col gap-4 overflow-y-auto border-t border-line px-3 py-3 lg:border-t-0 lg:border-l">
          {models.some((model) => !libraryIds.current.has(model.id)) ? (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 self-start rounded-lg bg-surface px-3 text-sm text-muted"
              onClick={() => {
                setModels((prev) => prev.filter((model) => libraryIds.current.has(model.id)));
                setPicked((prev) => {
                  const next = new Set<string>();
                  for (const id of prev) if (libraryIds.current.has(id)) next.add(id);
                  return next;
                });
                setActiveId("sample-fofr");
              }}
            >
              <Trash2 className="size-4" />
              Clear added
            </button>
          ) : null}

          {built ? (
            <div className="grid grid-cols-3 gap-2 font-mono text-xs text-muted">
              <Stat label="Size" value={`${built.w}×${built.h}×${built.d}`} />
              <Stat label="Solid" value={built.solid.toLocaleString()} />
              <Stat label="Drawn" value={built.surface.toLocaleString()} />
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setShell((value) => !value)}
            aria-pressed={shell}
            className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg bg-surface px-3 py-2 text-left"
          >
            <span>
              <span className="block text-sm">Outer cubes only</span>
              <span className="block text-xs text-muted">Buried cubes go. A gap splits a layer, and both faces stay.</span>
            </span>
            <span className={clsx("size-5 shrink-0 rounded-sm", shell ? "bg-leaf" : "bg-surface-2")} aria-hidden="true" />
          </button>

          {active?.kind === "views" && active.views ? (
            <div className="grid grid-cols-5 gap-2">
              {[...VIEWS, { id: "bottom" as const, label: "Bottom" }].map((view) => (
                <Thumb key={view.id} label={view.label} raster={active.views?.[view.id]} />
              ))}
              {active.views?.height ? <Thumb label="Height" raster={active.views.height} /> : null}
              {active.views?.heightFront ? <Thumb label="Front ht" raster={active.views.heightFront} /> : null}
              {active.views?.heightBack ? <Thumb label="Back ht" raster={active.views.heightBack} /> : null}
              {built?.kept ? <Thumb label="Kept" raster={built.kept} /> : null}
            </div>
          ) : null}
          {active?.kind === "slices" && active.slices ? (
            <div className="flex gap-2 overflow-x-auto">
              {active.slices.map((layer, index) => (
                <Thumb key={`${active.id}-${index}`} label={String(index).padStart(2, "0")} raster={layer} />
              ))}
            </div>
          ) : null}

          {active?.kind === "views" ? (
            <div className="space-y-2 rounded-lg bg-surface px-3 py-2">
              <Slider label="Depth" value={depthScale} min={0.25} max={2} step={0.05} onChange={setDepthScale} />
              <Slider label="Roundness" value={roundness} min={0} max={1} step={0.05} onChange={setRoundness} />
              <Slider label="Top bias" value={biasTop} min={0.25} max={2} step={0.05} onChange={setBiasTop} />
              <Slider label="Middle bias" value={biasMid} min={0.25} max={2} step={0.05} onChange={setBiasMid} />
              <Slider label="Bottom bias" value={biasBot} min={0.25} max={2} step={0.05} onChange={setBiasBot} />
            </div>
          ) : null}

          {active?.kind === "views" ? (
            <div className="space-y-2 rounded-lg bg-surface px-3 py-2">
              <p className="text-xs text-muted">Inflate. Off keeps the silhouette depth.</p>
              <Choices value={inflate} options={["off", "flat", "puffy"]} onChange={setInflate} />
              <Slider label="Pillow" value={pillow} min={0} max={1} step={0.05} onChange={setPillow} />
              <Slider label="Dome" value={dome} min={0} max={1} step={0.05} onChange={setDome} />
              <div className="grid grid-cols-2 gap-2">
                <Toggle on={bodyBias} onClick={() => setBodyBias((value) => !value)}>
                  Body regions
                </Toggle>
                <Toggle on={colorCarve} onClick={() => setColorCarve((value) => !value)}>
                  Cut mismatches
                </Toggle>
              </div>
              <p className="text-xs text-muted">Front and back height. White stays out. Black sinks in.</p>
              <Choices value={autoHeight} options={["off", "bright", "grass"]} onChange={setAutoHeight} />
              <button
                type="button"
                onClick={keepHeight}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-md bg-bg px-3 text-sm"
              >
                Keep height
              </button>
            </div>
          ) : null}

          {active?.kind === "views" ? (
            <div className="grid grid-cols-2 gap-2">
              <Toggle on={noseRight} onClick={() => patchAlign({ noseRight: !noseRight })}>
                Nose points right
              </Toggle>
              <Toggle
                on={false}
                onClick={() => patchAlign({ topTurns: (((turn + 1) % 4) as 0 | 1 | 2 | 3) })}
              >
                <RotateCw className="size-4" /> Turn top {turn * 90}°
              </Toggle>
              <Toggle on={flipBackX} onClick={() => patchAlign({ flipBackX: !flipBackX })}>
                Back as seen from behind
              </Toggle>
              <Toggle on={strip} onClick={() => setStrip((value) => !value)}>
                Strip dark outlines
              </Toggle>
              <Toggle on={carveBelly} onClick={() => setCarveBelly((value) => !value)}>
                Open the belly
              </Toggle>
              <Toggle on={repeatSides} onClick={() => setRepeatSides((value) => !value)}>
                Repeat on 4 sides
              </Toggle>
              <Toggle on={project} onClick={() => setProject((value) => !value)}>
                Recast textures
              </Toggle>
              <Toggle
                on={bottomFromTop}
                onClick={() => {
                  setBottomFromTop((value) => !value);
                  setBottomSolid(false);
                }}
              >
                Bottom from top
              </Toggle>
              <Toggle
                on={bottomSolid}
                onClick={() => {
                  setBottomSolid((value) => !value);
                  setBottomFromTop(false);
                }}
              >
                Solid bottom
              </Toggle>
              {bottomSolid ? (
                <label className="flex min-h-11 items-center gap-2 rounded-lg bg-surface px-3 text-sm">
                  Color
                  <input
                    type="color"
                    value={bottomColor}
                    onChange={(event) => setBottomColor(event.target.value)}
                    className="size-8 cursor-pointer bg-transparent"
                    aria-label="Bottom color"
                  />
                </label>
              ) : null}
              <Toggle on={repairMasks} onClick={() => setRepairMasks((value) => !value)}>
                Repair masks
              </Toggle>
              <Toggle on={yawOutline} onClick={() => setYawOutline((value) => !value)}>
                Yaw outline
              </Toggle>
              <Toggle on={thick} onClick={() => setThick((value) => !value)}>
                Two-cube skin
              </Toggle>
            </div>
          ) : (
            <p className="text-xs text-muted">
              These slices are already split layers. Enclosed cores are still dropped while outer cubes is on.
            </p>
          )}

          {built ? (
            <div className="space-y-2">
              <p className="text-xs text-muted">Tint color. White on tint.png is the slot a game recolors. Preview is not exported.</p>
              <div className="flex flex-wrap gap-2">
                {paletteFromBuilt(shown ?? built)
                  .slice(0, 8)
                  .map((color) => {
                    const hex = (color[0] << 16) | (color[1] << 8) | color[2];
                    return (
                      <button
                        key={hex}
                        type="button"
                        aria-label={`Tint ${hex.toString(16).padStart(6, "0")}`}
                        onClick={() => setTint(hex)}
                        className={clsx("size-11 rounded-md border", tint === hex ? "border-leaf" : "border-line")}
                        style={{ background: `#${hex.toString(16).padStart(6, "0")}` }}
                      />
                    );
                  })}
                {tint != null ? (
                  <button type="button" onClick={() => setTint(null)} className="min-h-11 rounded-md bg-surface px-3 text-sm">
                    Clear tint
                  </button>
                ) : null}
              </div>
              {tint != null ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted">Preview</span>
                  {TEAMS.map((item) => (
                    <button
                      key={item.name}
                      type="button"
                      aria-label={`Team ${item.name}`}
                      onClick={() => setTeam(item.hex)}
                      className={clsx("size-11 rounded-md border", team === item.hex ? "border-leaf" : "border-line")}
                      style={{ background: `#${item.hex.toString(16).padStart(6, "0")}` }}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          {pendingSocket || (sockets[active?.id ?? ""]?.length ?? 0) > 0 ? (
            <div className="space-y-2 rounded-lg bg-surface px-3 py-2">
              <p className="text-sm">Sockets</p>
              {pendingSocket ? (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={socketName}
                    onChange={(event) => setSocketName(event.target.value)}
                    className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-bg px-3 text-sm"
                    aria-label="Socket name"
                  />
                  {["exhaust", "seat", "muzzle"].map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setSocketName(name)}
                      className={clsx("min-h-11 rounded-md px-3 text-sm", socketName === name ? "bg-leaf text-leaf-ink" : "bg-bg")}
                    >
                      {name}
                    </button>
                  ))}
                  <button type="button" onClick={addSocket} className="min-h-11 rounded-md bg-leaf px-3 text-sm font-medium text-leaf-ink">
                    Add
                  </button>
                </div>
              ) : (
                <p className="text-xs text-muted">Turn Socket on and click a cube.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {(sockets[active?.id ?? ""] ?? []).map((socket) => (
                  <button
                    key={socket.name}
                    type="button"
                    className="min-h-11 rounded-md bg-bg px-3 text-sm"
                    onClick={() => {
                      if (!active) return;
                      commitSockets({
                        ...sockets,
                        [active.id]: (sockets[active.id] ?? []).filter((item) => item.name !== socket.name),
                      });
                    }}
                  >
                    {socket.name} ×
                  </button>
                ))}
                {(sockets[active?.id ?? ""]?.length ?? 0) > 0 ? (
                  <button
                    type="button"
                    className="min-h-11 rounded-md bg-bg px-3 text-sm"
                    onClick={() => {
                      if (!active || !built) return;
                      commitSockets({ ...sockets, [active.id]: mirrorSockets(sockets[active.id] ?? [], built.w) });
                    }}
                  >
                    Mirror
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {built?.warnings.length ? (
            <ul className="space-y-1 text-xs text-warn">
              {built.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {error ? <p className="text-xs text-clay">{error}</p> : null}
          {busy ? <p className="text-xs text-muted">{busy}…</p> : null}

          <label className="flex min-h-11 items-center justify-between gap-3 rounded-lg bg-surface px-3 text-sm">
            Meters / voxel
            <input
              type="number"
              min={0.01}
              max={1}
              step={0.01}
              value={meter}
              aria-label="Meters per voxel"
              onChange={(event) => {
                const next = Number(event.target.value);
                if (!Number.isFinite(next)) return;
                setMeter(Math.min(1, Math.max(0.01, Math.round(next * 1000) / 1000)));
              }}
              className="h-11 w-24 rounded-md border border-line bg-bg px-2 font-mono text-sm"
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <Action disabled={!built || !!busy} onClick={() => void pack("glb")}>
              <Download className="size-4" /> glTF
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("vox")}>
              <Download className="size-4" /> VOX
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("png")}>
              <Download className="size-4" /> Slice sheet
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("obj")}>
              <Download className="size-4" /> OBJ + MTL
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("turn")}>
              <Download className="size-4" /> 8-way sheet
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("yaw16")}>
              <Download className="size-4" /> 16-way sheet
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("zip")} className="bg-leaf text-leaf-ink">
              <Download className="size-4" /> Engine pack
            </Action>
            {picked.size > 0 ? (
              <Action disabled={!!busy} onClick={() => void exportSelected()} className="col-span-2 bg-leaf text-leaf-ink">
                <Download className="size-4" /> Export {picked.size} selected
              </Action>
            ) : null}
            <Action
              disabled={!built || !!busy || !active}
              onClick={() => {
                if (!built || !active) return;
                const next = bakeSlices(built, active.folder);
                setModels((prev) => [next, ...prev]);
                setActiveId(next.id);
                setErasing(false);
              }}
            >
              Bake slices
            </Action>
          </div>

          <details className="rounded-lg bg-surface px-3 py-2 text-sm">
            <summary className="min-h-11 cursor-pointer list-none py-2 font-medium">Folder layout and manual add</summary>
            <pre className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed text-muted">{`models/
  ridge-jet/
    side.png      nose left
    front.png     model-left on the left
    back.png      as seen from behind
    top.png       rear at the top
    bottom.png    underside
    height.png    white tall, black empty
    front-height.png   white out, black sinks the nose
    back-height.png    white out, black sinks the tail
  or one strip: front back | left front right back | + top bottom
  frame_00/     or side-00.png, side-01.png
  or drop a .glb / .vox`}</pre>
            <ul className="mt-2 space-y-1 text-xs text-muted">
              {VIEW_RULES.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
            <label className="mt-3 block text-xs text-muted">
              Model name
              <ClientOnly
                fallback={
                  <span className="mt-1 flex min-h-11 w-full items-center rounded-md border border-line bg-bg px-3 text-sm text-muted">
                    Coupe
                  </span>
                }
              >
                <input
                  value={slotName}
                  onChange={(event) => setSlotName(event.target.value)}
                  placeholder="Coupe"
                  className="mt-1 min-h-11 w-full rounded-md border border-line bg-bg px-3 text-sm text-fg outline-none focus-visible:border-leaf"
                />
              </ClientOnly>
            </label>
            <div className="mt-3 grid grid-cols-5 gap-2">
              {[
                ...VIEWS,
                { id: "height" as const, label: "Height" },
                { id: "heightFront" as const, label: "Front ht" },
                { id: "heightBack" as const, label: "Back ht" },
              ].map((view) => (
                <SlotButton
                  key={view.id}
                  label={view.label}
                  filled={!!slots[view.id]}
                  onFile={(file) => {
                    void fileToRaster(file).then((raster) => setSlots((prev) => ({ ...prev, [view.id]: raster })));
                  }}
                />
              ))}
            </div>
            <SlotButton
              label={layers.length ? `${layers.length} layers` : "Add layer images"}
              filled={layers.length > 0}
              multiple
              onFile={() => undefined}
              onFiles={(files) => {
                void Promise.all([...files].map((file) => fileToRaster(file))).then(setLayers);
              }}
            />
            <button
              type="button"
              className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg bg-leaf px-3 text-sm font-medium text-leaf-ink"
              onClick={() => {
                const model = modelFromSlots(slotName || "Imported model", slots, layers);
                if (!model) {
                  setError("Add at least two views, or two or more layer images.");
                  return;
                }
                setModels((prev) => [model, ...prev]);
                setActiveId(model.id);
                setSlots({});
                setLayers([]);
                setSlotName("");
                setError(null);
              }}
            >
              <Plus className="size-4" /> Add model
            </button>
          </details>
        </aside>
      </div>
      {libraryOpen ? (
        <ModelLibrary
          models={models}
          activeId={active?.id ?? ""}
          picked={picked}
          busy={!!busy}
          onClose={() => setLibraryOpen(false)}
          onPick={(id) => {
            setActiveId(id);
            setSnap("orbit");
            setSnapTick((tick) => tick + 1);
            setLibraryOpen(false);
          }}
          onToggle={togglePicked}
          onExport={() => void exportSelected()}
          onFiles={(files) => {
            void take(files);
            setLibraryOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function PackShelf({ onImport }: { onImport: (file: LoadedFile) => void }) {
  const [packs, setPacks] = useState<{ id: string; source: string; files: string[] }[]>([]);
  const [packId, setPackId] = useState("");
  const [query, setQuery] = useState("");
  const [note, setNote] = useState("Loading packs…");
  useEffect(() => {
    void fetch("/packs/index.json")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("no index"))))
      .then((data: { id: string; source: string; files: string[] }[]) => {
        setPacks(data);
        setPackId(data[0]?.id ?? "");
        setNote(data.length ? "" : "No packs unpacked.");
      })
      .catch(() => setNote("Packs are not ready yet."));
  }, []);
  const pack = packs.find((item) => item.id === packId) ?? packs[0];
  const files = (pack?.files ?? []).filter((file) => file.toLowerCase().includes(query.toLowerCase())).slice(0, 80);
  return (
    <div className="mt-6 border-t border-line pt-4">
      <p className="text-sm font-semibold">Free packs</p>
      <p className="mt-1 text-xs text-muted">Every image in the downloaded packs. Tap one to stack it.</p>
      <div className="mt-3 grid h-80 grid-cols-[7.5rem_1fr] overflow-hidden rounded-lg border border-line sm:grid-cols-[12rem_1fr]">
        <div className="overflow-y-auto border-r border-line">
          {packs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPackId(item.id)}
              className={clsx("block w-full px-3 py-2 text-left text-xs", item.id === pack?.id ? "bg-leaf text-leaf-ink" : "text-fg")}
            >
              {item.id}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-col">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter sprites"
            className="m-2 min-h-11 rounded-md border border-line bg-bg px-3 text-sm"
          />
          {note ? <p className="px-3 text-xs text-muted">{note}</p> : null}
          <p className="px-3 text-xs text-muted">{pack ? `${pack.files.length} images` : ""}</p>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
            {files.map((file) => (
              <button
                key={file}
                type="button"
                className="flex min-h-11 w-full items-center text-left text-xs"
                onClick={() => {
                  const url = `/packs/${pack?.id}/${file.split("/").map(encodeURIComponent).join("/")}`;
                  void fetch(url)
                    .then((res) => res.blob())
                    .then((blob) => {
                      const leaf = file.split("/").pop() || "sprite.png";
                      onImport({ file: new File([blob], leaf, { type: blob.type || "image/png" }), path: `${pack?.id}/${leaf}` });
                    });
                }}
              >
                {file}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function ModelLibrary({
  models,
  activeId,
  picked,
  busy,
  onClose,
  onPick,
  onToggle,
  onExport,
  onFiles,
}: {
  models: ModelSource[];
  activeId: string;
  picked: Set<string>;
  busy: boolean;
  onClose: () => void;
  onPick: (id: string) => void;
  onToggle: (id: string) => void;
  onExport: () => void;
  onFiles: (files: LoadedFile[]) => void;
}) {
  const [packModels, setPackModels] = useState<{ id: string; name: string; group: string; file: string }[]>([]);
  const [query, setQuery] = useState("");
  useEffect(() => {
    void fetch("/packs/models.json")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: { id: string; name: string; group: string; file: string }[]) => setPackModels(data))
      .catch(() => setPackModels([]));
  }, []);
  const shown = packModels.filter((item) => {
    const q = query.trim().toLowerCase();
    return !q || item.name.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
  });
  const groups = ["Characters", "Monsters", "Vehicles"].filter((group) => shown.some((item) => item.group === group));
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-bg/95 backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-line px-3 py-2 sm:px-4">
        <div>
          <p className="text-sm font-semibold">View model</p>
          <p className="text-xs text-muted">Tick Batch, then export that selection</p>
        </div>
        {picked.size > 0 ? (
          <button
            type="button"
            disabled={busy}
            onClick={onExport}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-leaf px-3 text-sm font-medium text-leaf-ink disabled:opacity-40"
          >
            <Download className="size-4" />
            Export {picked.size} selected
          </button>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="ml-auto inline-flex size-11 items-center justify-center rounded-lg bg-surface text-fg"
          aria-label="Close"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {models.map((model) => (
            <div
              key={model.id}
              className={clsx(
                "rounded-xl border p-2",
                model.id === activeId ? "border-leaf bg-surface" : "border-line bg-surface/80",
              )}
            >
              <button type="button" onClick={() => onPick(model.id)} className="w-full text-left">
                <div className="grid grid-cols-4 gap-1">
                  {VIEWS.map((view) => (
                    <Thumb
                      key={view.id}
                      label={view.label}
                      raster={model.views?.[view.id] ?? (model.slices ? viewsFromSlices(model.slices)[view.id] : undefined)}
                      compact
                    />
                  ))}
                </div>
                <p className="mt-2 text-sm font-medium">{model.name}</p>
                <p className="font-mono text-xs text-muted">{model.folder}</p>
                {(model.frames?.length ?? 0) > 1 ? (
                  <p className="text-xs text-muted">{model.frames?.length} frames</p>
                ) : null}
              </button>
              <label className="mt-1 flex min-h-11 items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  className="size-5"
                  checked={picked.has(model.id)}
                  onChange={() => onToggle(model.id)}
                  aria-label={`Batch ${model.name}`}
                />
                Batch
              </label>
            </div>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <FolderButton onFiles={onFiles} />
          <MeshButton onFiles={onFiles} />
          <p className="max-w-xl text-xs text-muted">{VIEW_RULES[0]}</p>
        </div>
        <div className="mt-6 border-t border-line pt-4">
          <p className="text-sm font-semibold">From free packs</p>
          <p className="mt-1 text-xs text-muted">
            Creatures are one front pose. Opening one builds the side, back, top, and a dark underside. Vehicles stay a side pose. The rest of every pack is listed below.
          </p>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter pack models"
            className="mt-3 min-h-11 w-full rounded-md border border-line bg-bg px-3 text-sm"
          />
          {groups.map((group) => (
            <div key={group} className="mt-4">
              <p className="text-xs font-medium text-muted">{group}</p>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {shown
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="rounded-lg border border-line bg-surface/80 p-2 text-left"
                      onClick={() => {
                        const url = `/packs/${item.file.split("/").map(encodeURIComponent).join("/")}`;
                        void fetch(url)
                          .then((res) => res.blob())
                          .then((blob) => {
                            const pose = item.group === "Monsters" || item.group === "Characters" ? "front" : "side";
                            onFiles([
                              {
                                file: new File([blob], `${item.name}.png`, { type: "image/png" }),
                                path: `${item.id}/${pose}.png`,
                              },
                            ]);
                          });
                      }}
                    >
                      <img
                        src={`/packs/${item.file}`}
                        alt=""
                        className="h-16 w-full object-contain [image-rendering:pixelated]"
                      />
                      <p className="mt-1 truncate text-xs">{item.name}</p>
                    </button>
                  ))}
              </div>
            </div>
          ))}
        </div>
        <PackShelf onImport={(file) => onFiles([file])} />
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-surface px-2 py-2">
      <div className="text-fg">{value}</div>
      <div>{label}</div>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <span className="w-24 shrink-0">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="min-h-11 w-full accent-leaf"
      />
      <span className="w-10 text-right font-mono text-xs text-muted">{value.toFixed(2)}</span>
    </label>
  );
}

function Choices<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1">
      {options.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => onChange(id)}
          className={clsx("min-h-11 rounded-md text-sm capitalize", value === id ? "bg-leaf text-leaf-ink" : "bg-bg text-fg")}
        >
          {id}
        </button>
      ))}
    </div>
  );
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-2 text-center text-xs",
        on ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
      )}
    >
      {children}
    </button>
  );
}

function Action({
  children,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={clsx(
        "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-surface-2 px-2 text-sm text-fg disabled:opacity-40",
        className,
      )}
    >
      {children}
    </button>
  );
}

function ClientOnly({ children, fallback }: { children: React.ReactNode; fallback: React.ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(true), []);
  return on ? children : fallback;
}

function MeshButton({ onFiles }: { onFiles: (files: LoadedFile[]) => void }) {
  return (
    <ClientOnly
      fallback={
        <span className="inline-flex min-h-11 items-center rounded-lg bg-surface px-3 text-sm">glTF / VOX</span>
      }
    >
      <label className="inline-flex min-h-11 cursor-pointer items-center rounded-lg bg-surface px-3 text-sm">
        glTF / VOX
        <input
          className="sr-only"
          type="file"
          accept=".vox,.glb,.gltf,model/gltf-binary"
          onChange={(event) => {
            const list = event.target.files;
            if (list?.length) onFiles(filesFromList(list));
            event.target.value = "";
          }}
        />
      </label>
    </ClientOnly>
  );
}

function FolderButton({ onFiles }: { onFiles: (files: LoadedFile[]) => void }) {
  return (
    <ClientOnly
      fallback={
        <span className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-leaf px-3 text-sm font-medium text-leaf-ink">
          <FolderOpen className="size-4" />
          <span className="hidden sm:inline">Open folder</span>
          <span className="sm:hidden">Folder</span>
        </span>
      }
    >
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-leaf px-3 text-sm font-medium text-leaf-ink">
        <FolderOpen className="size-4" />
        <span className="hidden sm:inline">Open folder</span>
        <span className="sm:hidden">Folder</span>
        <input
          className="sr-only"
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif,.vox,.glb,.gltf,model/gltf-binary"
          ref={(node) => {
            node?.setAttribute("webkitdirectory", "");
            node?.setAttribute("directory", "");
          }}
          onChange={(event) => {
            const list = event.target.files;
            if (list?.length) onFiles(filesFromList(list));
            event.target.value = "";
          }}
        />
      </label>
    </ClientOnly>
  );
}

function SlotButton({
  label,
  filled,
  multiple,
  onFile,
  onFiles,
}: {
  label: string;
  filled: boolean;
  multiple?: boolean;
  onFile: (file: File) => void;
  onFiles?: (files: FileList) => void;
}) {
  return (
    <label
      className={clsx(
        "mt-2 flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-dashed px-2 text-center text-xs",
        filled ? "border-leaf text-leaf" : "border-line text-muted",
      )}
    >
      {label}
      <ClientOnly fallback={<span className="mt-2 flex min-h-11 items-center justify-center text-xs text-muted">{label}</span>}>
        <input
          className="sr-only"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          multiple={multiple}
          onChange={(event) => {
            const list = event.target.files;
            if (!list?.length) return;
            if (onFiles) onFiles(list);
            else {
              const file = list[0];
              if (file) onFile(file);
            }
            event.target.value = "";
          }}
        />
      </ClientOnly>
    </label>
  );
}

function Thumb({ raster, label, compact }: { raster?: Raster; label: string; compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !raster) return;
    const scale = Math.max(1, Math.min(4, Math.floor((compact ? 48 : 72) / Math.max(raster.w, raster.h))));
    rasterToCanvas(raster, scale, canvas);
  }, [raster, compact]);
  return (
    <figure className={compact ? "min-w-0" : "min-w-16"}>
      <div className={clsx("grid place-items-center overflow-hidden rounded-md bg-bg", compact ? "h-12" : "h-16")}>
        {raster ? <canvas ref={ref} className="pixel max-h-full max-w-full" /> : <span className="text-xs text-muted">—</span>}
      </div>
      <figcaption className="mt-1 text-center font-mono text-[10px] uppercase text-muted">{label}</figcaption>
    </figure>
  );
}
