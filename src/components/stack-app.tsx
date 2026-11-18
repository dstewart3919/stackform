import { clsx } from "clsx";
import { Box, Boxes, Download, FolderOpen, GalleryHorizontal, GalleryVertical, Plus, RotateCw, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildModel, bakeSlices, carveBuilt } from "@/lib/voxels/build";
import { blankSheetCanvas, canvasPng, downloadBytes, encodeJson, encodeVox, sliceSheetCanvas, slug, zipFiles } from "@/lib/voxels/encode";
import { fileToRaster, filesFromList, modelFromSlots, modelsFromFiles, readDataTransfer, type LoadedFile } from "@/lib/voxels/ingest";
import { rasterToCanvas } from "@/lib/voxels/raster";
import { VIEW_RULES } from "@/lib/voxels/rules";
import { sampleLibrary } from "@/lib/voxels/sample";
import type { Fit, ModelSource, Raster, ViewName } from "@/lib/voxels/types";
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

type StageProps = {
  built: import("@/lib/voxels/types").BuiltModel;
  mode: StageMode;
  snap: Snap;
  resetKey: string;
  erase: boolean;
  onErase: (x: number, y: number, z: number) => void;
};

export function StackApp() {
  const [models, setModels] = useState<ModelSource[]>(() => sampleLibrary());
  const [activeId, setActiveId] = useState("sample-fofr");
  const [shell, setShell] = useState(true);
  const [strip, setStrip] = useState(false);
  const [carveBelly, setCarveBelly] = useState(true);
  const [thick, setThick] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [carves, setCarves] = useState<Record<string, string[]>>({});
  const [align, setAlign] = useState<Record<string, Align>>({});
  const [mode, setMode] = useState<StageMode>("solid");
  const [libraryOpen, setLibraryOpen] = useState(false);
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
    };
  };
  const built = useMemo(() => {
    if (!active) return null;
    return carveBuilt(buildModel(active, fitFor(active)), carves[active.id] ?? []);
  }, [active, align, shell, strip, thick, carveBelly, carves]);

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

  function eraseAt(x: number, y: number, z: number) {
    if (!active) return;
    const key = `${x},${y},${z}`;
    setCarves((prev) => {
      const list = prev[active.id] ?? [];
      if (list.includes(key)) return prev;
      return { ...prev, [active.id]: [...list, key] };
    });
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

  async function pack(which: "one" | "all", kind: "glb" | "vox" | "json" | "png" | "zip") {
    if (!built) return;
    setBusy("Packing");
    setError(null);
    try {
      const { encodeGlb } = await import("@/lib/voxels/glb");
      const targets =
        which === "all"
          ? models.map((model) => carveBuilt(buildModel(model, fitFor(model)), carves[model.id] ?? []))
          : [built];
      if (which === "one" && kind === "glb") {
        downloadBytes(await encodeGlb(built), `${slug(built.name)}.glb`, "model/gltf-binary");
        return;
      }
      if (which === "one" && kind === "vox") {
        downloadBytes(encodeVox(built), `${slug(built.name)}.vox`, "application/octet-stream");
        return;
      }
      if (which === "one" && kind === "json") {
        downloadBytes(new TextEncoder().encode(encodeJson(built)), `${slug(built.name)}.json`, "application/json");
        return;
      }
      if (which === "one" && kind === "png") {
        downloadBytes(await canvasPng(sliceSheetCanvas(built)), `${slug(built.name)}-slices.png`, "image/png");
        return;
      }
      const files: Record<string, Uint8Array> = {};
      for (const model of targets) {
        const name = slug(model.name);
        files[`${name}/${name}.glb`] = await encodeGlb(model);
        files[`${name}/${name}.vox`] = encodeVox(model);
        files[`${name}/${name}.json`] = new TextEncoder().encode(encodeJson(model));
        files[`${name}/${name}-slices.png`] = await canvasPng(sliceSheetCanvas(model));
      }
      downloadBytes(zipFiles(files), which === "all" ? "stackform-models.zip" : `${slug(built.name)}.zip`, "application/zip");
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
          {Stage && built ? (
            <Stage
              built={built}
              mode={mode}
              snap={snap}
              resetKey={`${active?.id ?? ""}-${snapTick}`}
              erase={erasing && mode === "solid"}
              onErase={eraseAt}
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
                {erased ? ` · ${erased} erased` : ""}
              </p>
              {erasing ? <p className="text-xs text-clay">Click a cube to remove it.</p> : null}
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
                disabled={!erased}
                onClick={() => {
                  if (!active) return;
                  setCarves((prev) => ({ ...prev, [active.id]: (prev[active.id] ?? []).slice(0, -1) }));
                }}
                className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-surface px-3 text-sm disabled:opacity-40"
              >
                Undo
              </button>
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
          <div className="flex max-h-28 flex-wrap content-start gap-2 overflow-y-auto pb-1 sm:max-h-40">
            {models.map((model) => (
              <button
                key={model.id}
                type="button"
                onClick={() => {
                  setActiveId(model.id);
                  setSnap("orbit");
                  setSnapTick((tick) => tick + 1);
                }}
                className={clsx(
                  "min-h-11 shrink-0 rounded-lg px-3 text-left text-sm",
                  model.id === active?.id ? "bg-leaf text-leaf-ink" : "bg-surface text-fg",
                )}
              >
                <span className="block font-medium">{model.name}</span>
                <span className={clsx("font-mono text-xs", model.id === active?.id ? "text-leaf-ink/80" : "text-muted")}>
                  {model.folder}
                </span>
              </button>
            ))}
            {models.some((model) => !model.id.startsWith("sample-")) ? (
              <button
                type="button"
                className="grid size-11 shrink-0 place-items-center rounded-lg bg-surface text-muted"
                onClick={() => {
                  setModels((prev) => prev.filter((model) => model.id.startsWith("sample-")));
                  setActiveId("sample-fofr");
                }}
                aria-label="Remove imported models"
              >
                <Trash2 className="size-4" />
              </button>
            ) : null}
          </div>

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
            <div className="grid grid-cols-4 gap-2">
              {VIEWS.map((view) => (
                <Thumb key={view.id} label={view.label} raster={active.views?.[view.id]} />
              ))}
              {active.views?.height ? <Thumb label="Height" raster={active.views.height} /> : null}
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
              <Toggle on={thick} onClick={() => setThick((value) => !value)}>
                Two-cube skin
              </Toggle>
            </div>
          ) : (
            <p className="text-xs text-muted">
              These slices are already split layers. Enclosed cores are still dropped while outer cubes is on.
            </p>
          )}

          {built?.warnings.length ? (
            <ul className="space-y-1 text-xs text-warn">
              {built.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {error ? <p className="text-xs text-clay">{error}</p> : null}
          {busy ? <p className="text-xs text-muted">{busy}…</p> : null}

          <div className="grid grid-cols-2 gap-2">
            <Action disabled={!built || !!busy} onClick={() => void pack("one", "glb")}>
              <Download className="size-4" /> glTF
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("one", "vox")}>
              <Download className="size-4" /> VOX
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("one", "json")}>
              <Download className="size-4" /> JSON
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("one", "png")}>
              <Download className="size-4" /> Slice sheet
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("one", "zip")} className="bg-leaf text-leaf-ink">
              <Download className="size-4" /> This model
            </Action>
            <Action disabled={!built || !!busy} onClick={() => void pack("all", "zip")}>
              <Download className="size-4" /> All models
            </Action>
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
            <Action
              disabled={!!busy}
              onClick={() => {
                void canvasPng(blankSheetCanvas()).then((bytes) => downloadBytes(bytes, "stackform-sheet.png", "image/png"));
              }}
            >
              Blank sheet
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
    height.png    white tall, black empty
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
              {[...VIEWS, { id: "height" as const, label: "Height" }].map((view) => (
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
          onClose={() => setLibraryOpen(false)}
          onPick={(id) => {
            setActiveId(id);
            setSnap("orbit");
            setSnapTick((tick) => tick + 1);
            setLibraryOpen(false);
          }}
          onFiles={(files) => {
            void take(files);
            setLibraryOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function ModelLibrary({
  models,
  activeId,
  onClose,
  onPick,
  onFiles,
}: {
  models: ModelSource[];
  activeId: string;
  onClose: () => void;
  onPick: (id: string) => void;
  onFiles: (files: LoadedFile[]) => void;
}) {
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-bg/95 backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-line px-3 py-2 sm:px-4">
        <div>
          <p className="text-sm font-semibold">View model</p>
          <p className="text-xs text-muted">One folder per model</p>
        </div>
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
            <button
              key={model.id}
              type="button"
              onClick={() => onPick(model.id)}
              className={clsx(
                "rounded-xl border p-2 text-left",
                model.id === activeId ? "border-leaf bg-surface" : "border-line bg-surface/80",
              )}
            >
              <div className="grid grid-cols-4 gap-1">
                {VIEWS.map((view) => (
                  <Thumb key={view.id} label={view.label} raster={model.views?.[view.id] ?? model.slices?.[0]} compact />
                ))}
              </div>
              <p className="mt-2 text-sm font-medium">{model.name}</p>
              <p className="font-mono text-xs text-muted">{model.folder}</p>
            </button>
          ))}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <FolderButton onFiles={onFiles} />
          <MeshButton onFiles={onFiles} />
          <p className="max-w-xl text-xs text-muted">{VIEW_RULES[0]}</p>
        </div>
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
