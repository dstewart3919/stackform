export type RGB = readonly [number, number, number];

export type Raster = {
  w: number;
  h: number;
  /** Row-major, top-to-bottom. Null is empty. */
  pix: (RGB | null)[];
};

export type ViewName = "front" | "back" | "side" | "sideRight" | "top" | "height";

export type ModelSource = {
  id: string;
  name: string;
  /** Folder name under models/. One folder per model. */
  folder: string;
  kind: "views" | "slices";
  views?: Partial<Record<ViewName, Raster>>;
  /** Bottom slice first. Each image is top-down: x across, y toward the rear. */
  slices?: Raster[];
  topTurns: 0 | 1 | 2 | 3;
  /** Set when an import looks nose-right. The toggle still overrides it. */
  noseRight?: boolean;
  notes: string[];
};

export type Fit = {
  /** Drop fully enclosed cubes. Split layers stay because their faces are open. */
  shell: boolean;
  noseRight: boolean;
  topTurns: 0 | 1 | 2 | 3;
  flipFrontX: boolean;
  flipBackX: boolean;
  stripOutline: boolean;
  /** Cubes of shell to keep. 1 is the outer face. 2 keeps one cube behind it. */
  skin: 1 | 2;
  /** Open a thin rocker between detected wheels. */
  carveBelly: boolean;
};

export const DEFAULT_FIT: Fit = {
  shell: true,
  noseRight: false,
  topTurns: 0,
  flipFrontX: false,
  flipBackX: true,
  stripOutline: false,
  skin: 1,
  carveBelly: true,
};

/** Bits: 0 -X, 1 +X, 2 -Y, 3 +Y, 4 -Z (front), 5 +Z (rear). */
export type SurfaceVoxel = {
  x: number;
  y: number;
  z: number;
  mask: number;
  /** Six face colors, 0 when that face is hidden. */
  face: number[];
  color: number;
};

export type BuiltModel = {
  name: string;
  w: number;
  h: number;
  d: number;
  kind: "views" | "slices";
  shell: boolean;
  solid: number;
  surface: number;
  skipped: number;
  warnings: string[];
  voxels: SurfaceVoxel[];
  /** Filled horizontal slices, bottom to top, for sprite-stack export. Width = X, height = Z. */
  slices: Raster[];
  /** Side-sized. Sprite color where the hull kept it, red where a drawn pixel was clipped. */
  kept?: Raster;
};

export type MeshArrays = {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  faces: number;
};
