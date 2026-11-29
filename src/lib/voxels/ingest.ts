import { finalizeViews } from "./align";
import { viewsFromFront } from "./orth";
import { crop, equalFrames, rasterFromPixels, splitSheet, type Island } from "./raster";
import type { FrameSource, ModelSource, Raster, ViewName } from "./types";

const VIEW_ALIASES: Record<string, ViewName> = {
  front: "front",
  side: "side",
  "side-left": "side",
  sideleft: "side",
  sidel: "side",
  "side-l": "side",
  left: "side",
  top: "top",
  back: "back",
  rear: "back",
  "side-right": "sideRight",
  sideright: "sideRight",
  sider: "sideRight",
  "side-r": "sideRight",
  right: "sideRight",
  height: "height",
  heightmap: "height",
  depth: "height",
  "front-height": "heightFront",
  "height-front": "heightFront",
  frontheight: "heightFront",
  "back-height": "heightBack",
  "height-back": "heightBack",
  backheight: "heightBack",
  bottom: "bottom",
  underside: "bottom",
};

export type LoadedFile = { file: File; path: string };

export async function fileToRaster(file: File): Promise<Raster> {
  const bmp = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Could not read that image.");
    ctx.drawImage(bmp, 0, 0);
    const data = ctx.getImageData(0, 0, bmp.width, bmp.height);
    return rasterFromPixels(data.data, bmp.width, bmp.height);
  } finally {
    bmp.close();
  }
}

function stemOf(path: string) {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.[^.]+$/, "").toLowerCase().replace(/[_\s]+/g, "-");
}

function sliceNumber(stemName: string): number | null {
  const named = /^(?:slice|layer|z|lvl|level)[-_]?(\d+)$/.exec(stemName);
  if (named?.[1]) return Number(named[1]);
  if (/^\d+$/.test(stemName)) return Number(stemName);
  return null;
}

export async function modelsFromFiles(entries: LoadedFile[]): Promise<ModelSource[]> {
  const images = entries.filter((e) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(e.path || e.file.name));
  const meshes = entries.filter((e) => /\.(vox|glb|gltf)$/i.test(e.path || e.file.name));
  const models: ModelSource[] = [];

  for (const entry of meshes) {
    const path = entry.path || entry.file.name;
    const base = path.split("/").pop() ?? path;
    const bytes = new Uint8Array(await entry.file.arrayBuffer());
    if (/\.vox$/i.test(path)) {
      const { modelFromVox } = await import("./vox");
      models.push(modelFromVox(base, bytes));
      continue;
    }
    if (/\.gltf$/i.test(path)) {
      const text = new TextDecoder().decode(bytes);
      if (/"uri"\s*:\s*"(?!data:)/.test(text)) {
        throw new Error("Use a .glb. A .gltf that points at other files cannot be voxelized from one drop.");
      }
    }
    const { modelFromGlb } = await import("./voxelize");
    models.push(await modelFromGlb(base, bytes));
  }
  const groups = new Map<string, LoadedFile[]>();
  for (const entry of images) {
    const path = entry.path || entry.file.name;
    const parts = path.split("/").filter(Boolean);
    parts.pop();
    const dir = parts.join("/");
    const list = groups.get(dir) ?? [];
    list.push({ file: entry.file, path });
    groups.set(dir, list);
  }

  const merged = new Map<string, LoadedFile[]>();
  for (const [dir, files] of groups) {
    const parts = dir.split("/").filter(Boolean);
    const last = parts[parts.length - 1] ?? "";
    const key = /^(slices|layers|stack)$/i.test(last) ? parts.slice(0, -1).join("/") || "model" : dir || "model";
    const cur = merged.get(key) ?? [];
    cur.push(...files);
    merged.set(key, cur);
  }

  const modelsFromImages: ModelSource[] = [];
  const pendingFrames = new Map<string, Map<number, { path: string; raster: Raster }[]>>();
  const pendingLoose = new Map<string, { path: string; raster: Raster }[]>();
  const pushFrame = (parent: string, index: number, files: { path: string; raster: Raster }[]) => {
    let buckets = pendingFrames.get(parent);
    if (!buckets) {
      buckets = new Map();
      pendingFrames.set(parent, buckets);
    }
    const list = buckets.get(index) ?? [];
    list.push(...files);
    buckets.set(index, list);
  };

  for (const [dir, files] of merged) {
    const decoded = await Promise.all(files.map(async (file) => ({ path: file.path, raster: await fileToRaster(file.file) })));
    const frameDir = frameDirIndex(dir);
    const stemmed = splitStemFrames(decoded);
    if (frameDir) {
      const one = stemmed?.size === 1 ? [...stemmed.values()][0] : undefined;
      pushFrame(frameDir.parent, frameDir.index, one ?? decoded);
      continue;
    }
    if (stemmed && stemmed.size >= 2) {
      for (const [index, list] of stemmed) pushFrame(dir || "model", index, list);
      continue;
    }
    pendingLoose.set(dir || "model", stemmed?.size === 1 ? ([...stemmed.values()][0] ?? decoded) : decoded);
  }

  const consumed = new Set<string>();
  for (const [parent, buckets] of pendingFrames) {
    consumed.add(parent);
    const loose = pendingLoose.get(parent) ?? [];
    if (loose.length) {
      if (!buckets.has(0)) buckets.set(0, []);
      for (const list of buckets.values()) {
        const stems = new Set(list.map((file) => stemOf(file.path)));
        for (const file of loose) {
          if (!stems.has(stemOf(file.path))) list.push(file);
        }
      }
    }
    const model = modelFromFrames(parent, buckets);
    if (model) modelsFromImages.push(model);
  }
  for (const [dir, decoded] of pendingLoose) {
    if (consumed.has(dir)) continue;
    const parts = dir.split("/").filter(Boolean);
    const name = parts[parts.length - 1] || "model";
    const model = assemble(name, decoded);
    if (model) modelsFromImages.push(model);
  }
  return [...models, ...modelsFromImages];
}

function frameDirIndex(dir: string): { parent: string; index: number } | null {
  const parts = dir.split("/").filter(Boolean);
  const last = (parts[parts.length - 1] ?? "").toLowerCase();
  const match = /^(?:frame|anim)[-_]?(\d+)$/.exec(last);
  if (!match?.[1]) return null;
  return { parent: parts.slice(0, -1).join("/") || "model", index: Number(match[1]) };
}

function splitStemFrames(files: { path: string; raster: Raster }[]): Map<number, { path: string; raster: Raster }[]> | null {
  const buckets = new Map<number, { path: string; raster: Raster }[]>();
  const shared: { path: string; raster: Raster }[] = [];
  let tagged = 0;
  for (const file of files) {
    const stem = stemOf(file.path);
    const match = /^(.*)-(\d+)$/.exec(stem);
    const alias = match ? VIEW_ALIASES[match[1] ?? ""] : undefined;
    if (alias && match?.[2]) {
      tagged++;
      const list = buckets.get(Number(match[2])) ?? [];
      list.push({ path: file.path.replace(/[^/]+$/, `${match[1]}.png`), raster: file.raster });
      buckets.set(Number(match[2]), list);
    } else {
      shared.push(file);
    }
  }
  if (!tagged) return null;
  for (const list of buckets.values()) list.push(...shared);
  return buckets;
}

function modelFromFrames(dir: string, buckets: Map<number, { path: string; raster: Raster }[]>): ModelSource | null {
  const parts = dir.split("/").filter(Boolean);
  const name = parts[parts.length - 1] || "model";
  const frames: FrameSource[] = [];
  let base: ModelSource | null = null;
  for (const index of [...buckets.keys()].sort((a, b) => a - b)) {
    const files = buckets.get(index);
    if (!files?.length) continue;
    const model = assemble(name, files);
    if (!model) continue;
    if (!base) base = model;
    frames.push({
      kind: model.kind,
      views: model.views,
      slices: model.slices,
      topTurns: model.topTurns,
      noseRight: model.noseRight,
    });
  }
  if (!base || !frames[0]) return null;
  const first = frames[0];
  if (frames.length < 2) {
    return { ...base, kind: first.kind, views: first.views, slices: first.slices, topTurns: first.topTurns ?? base.topTurns, noseRight: first.noseRight };
  }
  return {
    ...base,
    kind: first.kind,
    views: first.views,
    slices: first.slices,
    topTurns: first.topTurns ?? base.topTurns,
    noseRight: first.noseRight,
    frames,
    notes: [...base.notes, `${frames.length} frames. The editor shows the first. The engine pack writes one stack each.`],
  };
}

function assemble(name: string, files: { path: string; raster: Raster }[]): ModelSource | null {
  const notes: string[] = [];
  const inSliceFolder = files.every((f) => /\/(slices|layers|stack)\//i.test(f.path));
  const numericNames = files.length > 1 && files.every((f) => sliceNumber(stemOf(f.path)) !== null && !VIEW_ALIASES[stemOf(f.path)]);
  const views: Partial<Record<ViewName, Raster>> = {};
  const slices: { i: number; raster: Raster }[] = [];
  const unnamed: { path: string; raster: Raster }[] = [];

  for (const file of files) {
    const stem = stemOf(file.path);
    const view = VIEW_ALIASES[stem];
    const idx = sliceNumber(stem);
    if ((inSliceFolder || numericNames || (idx !== null && !view)) && idx !== null && !view) {
      slices.push({ i: idx, raster: file.raster });
      continue;
    }
    if (view) {
      views[view] = crop(file.raster);
      continue;
    }
    unnamed.push(file);
  }

  if (slices.length >= 3 || (slices.length >= 2 && Object.keys(views).length === 0 && unnamed.length === 0)) {
    slices.sort((a, b) => a.i - b.i);
    return {
      id: crypto.randomUUID(),
      name: titleCase(name),
      folder: slugFolder(name),
      kind: "slices",
      slices: slices.map((s) => s.raster),
      topTurns: 0,
      notes: ["Split layers, ordered from the bottom. Layers win over flat views when both are in the folder."],
    };
  }

  if (unnamed.length === 1 && Object.keys(views).length === 0) {
    const frames = equalFrames(unnamed[0]!.raster);
    if (frames) {
      assignFrames(views, frames, notes);
    } else {
      const islands = splitSheet(unnamed[0]!.raster).filter((island) => island.raster.w > 1 && island.raster.h > 1);
      if (islands.length >= 2) {
        const found = classifyIslands(islands);
        Object.assign(views, found.views);
        notes.push(...found.notes);
      } else {
        views.side = crop(unnamed[0]!.raster);
        notes.push("One sprite — used as the side and extruded. Repeat it on four sides for a pillar or potion.");
      }
    }
  } else if (unnamed.length > 1 && Object.keys(views).length === 0) {
    const sheet = unnamed.find((file) => splitSheet(file.raster).length >= 2);
    if (sheet) {
      const found = classifyIslands(splitSheet(sheet.raster));
      Object.assign(views, found.views);
      notes.push(...found.notes);
    } else {
      const found = classifyIslands(
        unnamed.map((file, index) => ({ raster: crop(file.raster), x: index, y: 0 })),
      );
      Object.assign(views, found.views);
      notes.push("Names didn’t match front/side/top/back, so views were guessed from shape.");
    }
  }

  if (!Object.keys(views).length) return null;

  let fromFront = false;
  if (
    views.front &&
    !views.side &&
    !views.sideRight &&
    !views.back &&
    !views.top &&
    !views.bottom &&
    !views.height &&
    !views.heightFront &&
    !views.heightBack
  ) {
    const built = viewsFromFront(views.front);
    views.front = built.front;
    views.back = built.back;
    views.side = built.side;
    views.top = built.top;
    views.bottom = built.bottom;
    fromFront = true;
    notes.push("Front-facing sprite. Side, back, top, and a dark underside were built from it.");
  }

  const aligned = finalizeViews(views);
  if (fromFront) {
    for (const name of ["front", "back", "side", "top", "bottom"] as const) {
      if (!aligned.views[name] && views[name]) aligned.views[name] = views[name];
    }
    const kept = aligned.notes.filter(
      (note) => !note.startsWith("A view looks three-quarter") && !note.startsWith("Turned the top"),
    );
    aligned.notes.splice(0, aligned.notes.length, ...kept);
    aligned.topTurns = 0;
    aligned.noseRight = false;
  }
  if (!Object.keys(aligned.views).length) return null;

  return {
    id: crypto.randomUUID(),
    name: titleCase(name),
    folder: slugFolder(name),
    kind: "views",
    views: aligned.views,
    topTurns: aligned.topTurns,
    noseRight: aligned.noseRight,
    notes: [...notes, ...aligned.notes],
  };
}

function assignFrames(views: Partial<Record<ViewName, Raster>>, frames: Raster[], notes: string[]) {
  const cut = frames.map((frame) => crop(frame));
  if (frames.length === 2) {
    views.front = cut[0];
    views.back = cut[1];
    notes.push("Dual sheet, left to right: front, back. Depth follows the front until you move depth scale.");
    return;
  }
  if (frames.length === 4) {
    views.side = cut[0];
    views.front = cut[1];
    views.sideRight = cut[2];
    views.back = cut[3];
    notes.push("Quad sheet, left to right: left, front, right, back. Keep the same feature on the same row in every frame.");
    return;
  }
  views.side = cut[0];
  views.front = cut[1];
  views.sideRight = cut[2];
  views.back = cut[3];
  views.top = cut[4];
  views.bottom = cut[5];
  notes.push("Six-sided sheet, left to right: left, front, right, back, top, bottom.");
}

function classifyIslands(islands: Island[]) {
  const notes = ["Pulled views apart from the sheet."];
  const views: Partial<Record<ViewName, Raster>> = {};
  const used = new Set<Island>();
  const tall = islands.filter((island) => island.raster.h > island.raster.w * 1.12);
  const wide = islands.filter((island) => island.raster.w > island.raster.h * 1.2);
  const top = [...tall].sort((a, b) => b.raster.w * b.raster.h - a.raster.w * a.raster.h)[0];
  const side = [...wide].filter((island) => island !== top).sort((a, b) => b.raster.w - a.raster.w)[0];
  if (top) {
    views.top = top.raster;
    used.add(top);
  }
  if (side) {
    views.side = side.raster;
    used.add(side);
  }
  const rest = islands.filter((island) => !used.has(island)).sort((a, b) => a.x - b.x);
  if (rest[0]) views.front = rest[0].raster;
  if (rest[1]) views.back = rest[1].raster;
  if (!views.side && rest[2]) views.side = rest[2].raster;
  if (!views.front || (!views.side && !views.top)) {
    notes.push("A view may be in the wrong slot — flip or turn it if the model collapses.");
  }
  return { views, notes };
}

function titleCase(name: string) {
  const clean = name.replace(/[-_]+/g, " ").trim();
  if (!clean || clean === "model") return "Imported model";
  return clean.slice(0, 1).toUpperCase() + clean.slice(1);
}

function slugFolder(name: string) {
  const clean = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return clean || "model";
}

export function modelFromSlots(
  name: string,
  views: Partial<Record<ViewName, Raster>>,
  slices: Raster[],
): ModelSource | null {
  if (slices.length >= 2) {
    return {
      id: crypto.randomUUID(),
      name: name.trim() || "Imported model",
      folder: slugFolder(name),
      kind: "slices",
      slices,
      topTurns: 0,
      notes: ["Split layers, in the order you added them."],
    };
  }
  if (!Object.keys(views).length) return null;
  const aligned = finalizeViews(views);
  if (!Object.keys(aligned.views).length) return null;
  return {
    id: crypto.randomUUID(),
    name: name.trim() || "Imported model",
    folder: slugFolder(name),
    kind: "views",
    views: aligned.views,
    topTurns: aligned.topTurns,
    noseRight: aligned.noseRight,
    notes: aligned.notes,
  };
}

export async function readDataTransfer(dt: DataTransfer): Promise<LoadedFile[]> {
  const out: LoadedFile[] = [];
  const entries = [...dt.items]
    .map((item) => (item.kind === "file" ? item.webkitGetAsEntry?.() ?? null : null))
    .filter((entry): entry is FileSystemEntry => !!entry);
  if (entries.length) {
    for (const entry of entries) await walkEntry(entry, "", out);
    if (out.length) return out;
  }
  return [...dt.files].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

async function walkEntry(entry: FileSystemEntry, prefix: string, out: LoadedFile[]) {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    out.push({ file, path });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const children: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    children.push(...batch);
  }
  for (const child of children) await walkEntry(child, path, out);
}

export function filesFromList(list: FileList | File[]): LoadedFile[] {
  return [...list].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}
