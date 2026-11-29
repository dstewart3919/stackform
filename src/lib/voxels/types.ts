export type RGB = readonly [number, number, number];

export type Raster = {
  w: number;
  h: number;
  /** Row-major, top-to-bottom. Null is empty. */
  pix: (RGB | null)[];
};

export type ViewName =
  | "front"
  | "back"
  | "side"
  | "sideRight"
  | "top"
  | "bottom"
  | "height"
  | "heightFront"
  | "heightBack";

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
  /** Animation frames, frame 0 first. The editor shows frame 0. The engine pack writes one stack each. */
  frames?: FrameSource[];
};

export type FrameSource = {
  kind: "views" | "slices";
  views?: Partial<Record<ViewName, Raster>>;
  slices?: Raster[];
  topTurns?: 0 | 1 | 2 | 3;
  noseRight?: boolean;
};

export type InflateMode = "off" | "flat" | "puffy";
export type AutoHeight = "off" | "bright" | "grass";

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
  /** 0 leaves the hull square. 1 is the full ellipse. */
  roundness: number;
  /** Multiplier on depth when the sheet has no separate side length. 1 keeps the measured depth. */
  depthScale: number;
  /** Thickness weight for the top, middle, and bottom thirds. The heaviest zone keeps full depth. */
  biasTop: number;
  biasMid: number;
  biasBot: number;
  /** Paint the forward sprite on left, front, right, and back. Existing side textures do not win. */
  repeatSides: boolean;
  /** Sample each face from the sprite that faces it, then bake that onto a planar mesh. */
  project: boolean;
  /** Force the underside to copy the top sprite. Off uses a bottom sprite when the model has one. */
  bottomFromTop: boolean;
  /** Force the underside to one solid color. Wins over the bottom sprite and the top image. */
  bottomSolid: boolean;
  /** Solid underside color. 0 is black. Used only while bottomSolid is set. */
  bottomColor: number;
  /** Close 1px gaps, drop specks, and cut a hole only when two views agree. */
  repairMasks: boolean;
  /** Off keeps the silhouette depth. Flat is one thickness. Puffy follows the grassfire. */
  inflate: InflateMode;
  /** 0 leaves the edge. 1 thins columns near the silhouette. */
  pillow: number;
  /** 0 leaves the middle. 1 grows the grassfire center toward full depth. */
  dome: number;
  /** Thin the head and the feet. The torso keeps its depth. */
  bodyBias: boolean;
  /** Off uses a painted height map only. Bright reads sprite luma. Grass reads the silhouette. */
  autoHeight: AutoHeight;
  /** Cut one surface cube when its color is far from the face sprite. Off by default. */
  colorCarve: boolean;
  /** Each "f,x,y" or "b,x,y" pushes that column end in by one voxel. */
  columnPush: readonly string[];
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
  roundness: 0,
  depthScale: 1,
  biasTop: 1,
  biasMid: 1,
  biasBot: 1,
  repeatSides: false,
  project: true,
  bottomFromTop: false,
  bottomSolid: false,
  bottomColor: 0,
  repairMasks: true,
  inflate: "off",
  pillow: 0,
  dome: 0,
  bodyBias: false,
  autoHeight: "off",
  colorCarve: false,
  columnPush: [],
};

/** Bits: 0 -X, 1 +X, 2 -Y, 3 +Y, 4 -Z (front), 5 +Z (rear). */
export type Socket = { name: string; x: number; y: number; z: number };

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
  /** Padded views used to reproject the hull. Absent when projection is off. */
  project?: {
    front: Raster | null;
    back: Raster | null;
    side: Raster | null;
    sideRight: Raster | null;
    top: Raster | null;
    bottom: Raster | null;
  };
};

export type MeshArrays = {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  faces: number;
};
