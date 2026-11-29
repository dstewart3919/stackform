# Stackform design

Pixel views go in. An outer voxel hull comes out. The pictures stay square.

Stackform is a browser tool for turning orthographic pixel art into a 3D sprite stack and a mesh. It is built for one person at a desk or on a phone, working on one model at a time. The default subject is the FOFR coupe. Everything else in the library is measured against that car.

## Principles

1. **The sprite wins.** A pixel that is drawn is a voxel, unless another view proves that column is empty. The app does not invent perspective, smooth the silhouette, or fill a gap.
2. **Pixels stay pixels.** Thumbs, stacks, and the recast atlas use nearest filtering. The renderer does not antialias. A faint edge is not a cube: alpha under 200 is dropped.
3. **One reading of the car.** Nose left on the side. Image-left is the model's left on the front. The back is seen from behind. On the top, the rear is at the top of the image and the nose is at the bottom. The same feature sits on the same row in every view.
4. **Outer surface only.** Buried cubes are dropped unless the user asks for a two-cube skin, or the model is already split into layers. A gap splits a layer, and both faces stay.
5. **Say what was lost.** If views disagree, the Kept thumb paints the clipped pixels red. Notes explain the clip in plain language. They do not apologize.

## Look

Dark field, one green action, one clay warning. Nothing else competes.

| Token | Hex | Use |
|---|---|---|
| Background | `#141614` | Page, viewport clear |
| Surface | `#1c221b` | Panels, idle buttons |
| Surface 2 | `#273026` | Off state of a toggle |
| Foreground | `#efece3` | Text |
| Muted | `#a7ad9e` | Secondary text |
| Leaf | `#6faf62` | The one primary action, on toggles |
| Leaf ink | `#14210f` | Text on leaf |
| Clay | `#c46a32` | Erase, disagreement |
| Line | `#343c31` | Borders |
| Warn | `#e2b15a` | Notes |

Type is Instrument Sans for the UI and IBM Plex Mono for sizes, counts, and file names. Buttons are at least 44px tall. The stage sits above the dock. From 64rem wide, the dock is a fixed 24rem column on the side.

The viewport is a 32° camera over a flat grey plane (`#9a9a9a`). Light is a warm hemisphere (`#e7eee4` / `#6a655c`) plus a warm sun (`#fff6e4`). Shadows are hard (`BasicShadowMap`), not soft. Orbit damps. The camera will not go under the floor.

## Screen

**Header.** Wordmark, then View model. View model is the only library. Free packs are not a second screen.

**Stage.** Four modes:

| Mode | What you see |
|---|---|
| Solid | The hull as one mesh. Recast textures when that toggle is on. |
| Horizontal | Slices stacked on Y, gap 1.65, so a layer does not vanish edge-on. |
| Vertical | The same slices turned up like a deck of cards. |
| Cubes | One cube per surface voxel. Erase and brush work here and in Solid. |

Snaps frame the nose, the side, the top, and the rear, then return to orbit.

**Dock.** Counts (size, solid voxels, drawn faces). Outer-cubes toggle. The five thumbs: side, front, back, top, bottom, plus height and Kept when they exist. Fit toggles. Notes. Downloads.

## View contract

One folder per model under `public/models/<folder>/`.

| File | Looking | Rule |
|---|---|---|
| `side.png` / `left.png` | The model's left | Nose, barrel, or front points left. |
| `front.png` | The nose | Image-left is the model's left. |
| `back.png` | The tail | As seen from behind, so image-left is the model's right. |
| `top.png` | Down | Rear at the top of the image. Width matches the front. Length matches the side. |
| `bottom.png` | Up, same layout as top | Same footprint rules. Paints the underside. Optional. |
| `height.png` | Down, same layout as top | White is full height. Black drops the column. Empty is ignored. |

One side is enough. The other side is the mirror unless a real right view is supplied.

A strip is accepted when every frame is the same size:

| Frames | Order, left to right |
|---|---|
| 1 | Extrude that sprite. |
| 2 | Front, back. |
| 4 | Left, front, right, back. |
| 6 | Left, front, right, back, top, bottom. |

Reject perspective, a ground shadow, a caption, and a three-quarter view. A gap stays empty. Do not stretch one view to match another. Pad, or clip, and show it.

`public/models/RULES.txt` is the short card an artist reads. This document wins if they disagree.

## How a hull is built

1. Drop pixels with alpha under 200. Crop. Optionally strip a one-pixel dark outline.
2. Honor nose-right, top turns, and the back flip.
3. Fit every elevation to one height, aligned on the ground line. A taller view is clipped by a shorter one.
4. Width comes from the front or back. Depth comes from the side. The top is placed into that rectangle, padded, not stretched.
5. A voxel survives only where the front/back cross-section, the side, the top, and the bottom (if present) all agree. A height map can still cut the column.
6. Roundness pulls a solid row toward an ellipse. A row with a gap stays square.
7. Depth bias thins the lighter third. The heaviest of top, middle, and bottom keeps full thickness.
8. Open belly cuts the rocker between detected wheels. Thin runs in front of a wider body stay the width they have in the top view.
9. Shell peels to the outer cube, or two cubes.
10. No axis grows past 96. The mesh scales down, nearest, and says so.

The underside color is separate from the footprint:

| Control | Result |
|---|---|
| Neither toggle, and the model has `bottom.png` | That sprite. |
| Neither toggle, and there is no bottom | The top sprite, same footprint. |
| Bottom from top | The top sprite, even if a bottom was drawn. |
| Solid bottom | One color. The chip defaults to black, for a car belly. It wins over both sprites. |

## Recast

Recast is on by default. It is not a smoother.

Each exposed face samples the sprite that faces it. A missing pixel borrows the nearest opaque pixel in that same sprite, out to 6 pixels. It does not borrow the roof, and it does not borrow the opposite side when a facing view exists. Those samples are baked onto a greedy planar mesh: coplanar faces merge, UVs land on a horizontal atlas, the filter is nearest.

Cubes mode ignores the recast and draws the blocks. Solid, glTF, and OBJ use it. OBJ and glTF are 1 voxel = 0.1 m, origin at the bottom center. The OBJ atlas is a separate PNG. Set the sampler to closest.

## Fit, in the order they matter

| Control | Default | Effect |
|---|---|---|
| Outer cubes only | On | Drop buried cubes. |
| Nose points right | Off | Mirror the side. |
| Turn top | 0° | Rotate top, bottom, and height together. |
| Back as seen from behind | On | Flip the back on X. |
| Strip dark outlines | Off | Remove a one-pixel dark edge before the hull. |
| Open the belly | On | Cut the rocker between wheels. |
| Round solid rows | Off | Ellipse. Raise roundness for more. |
| Repeat on 4 sides | Off | Paint one sprite on left, front, right, and back. Pillars, crates, potions. |
| Recast textures | On | Planar atlas, as above. |
| Bottom from top | Off | Force the top image onto the underside. |
| Solid bottom | Off | One underside color. |
| Two-cube skin | Off | Keep one cube behind the shell. |
| Depth scale | 1 | Thickness when the side length should change. Range 0.2–3. |
| Top / middle / bottom bias | 1 / 1 / 1 | Relative thickness of each third. |

Erase cuts a cube. Brush puts that cube back. Both are remembered per model until the hull is rebuilt from the views.

## Library

View model opens three lists, in this order:

1. **Built models.** The FOFR coupe first, then the seven paints of that coupe, then the rest of the fleet: variants, Rex, planets, Kenney vehicles, boats, aircraft, field pieces, ships.
2. **From free packs.** Characters and monsters are one front-facing pose. A tap builds the side, back, top, and a dark underside from that sprite. Vehicles stay a single side pose.
3. **Free packs.** Every unpacked image. Filter, then tap. Tiles and recolors live here, not in the pose list.

The seven coupe paints share the FOFR silhouette so the views cannot drift. Only the color changes.

| Model | Paint |
|---|---|
| Flame coupe | Black body. Flames lick back from the nose and along the underside. |
| Purple coupe | Violet, with a gold stripe on the side, the nose, and the belly. |
| Rock coupe | Stone cells, dark cracks, a little moss. |
| Ice coupe | Pale blue, white frost. |
| Tiger coupe | Orange, black stripes. |
| Galaxy coupe | Night blue, a few stars. |
| Woodie coupe | Horizontal wood grain. |

A new model is either a folder of named views, a strip, a stack of layer images (bottom slice first), or a MagicaVoxel `.vox`.

## Downloads

| File | Contents |
|---|---|
| glTF | The solid mesh, recast atlas embedded when recast is on. |
| VOX | The voxels, for MagicaVoxel. |
| JSON | Positions and face colors. |
| Slice sheet | Horizontal layers, bottom to top, for a sprite stack. |
| OBJ + MTL | Greedy or recast mesh, 0.1 m, bottom-center origin, plus the atlas PNG. |
| 8-way sheet | Turnaround renders. |
| This model / All models | A zip of the source views. |

## What this is not

- Not a sculptor. Erase and brush fix a voxel. They do not replace the views.
- Not a retopologizer. Recast merges coplanar faces. It does not melt the steps out of a diagonal.
- Not a generic car bottom. A black belly is a choice, via Solid bottom. It is not the default, and it is not a second vehicle.
- Not a place for soft anti-aliased sprites. They become stray cubes.

## Scale

The FOFR coupe is the unit: side 96×32, front and back 41×32, top 41×96. A paint job that cannot occupy that rectangle is a different model, not a recolor. New orthographic art should be drawn to those edges, hard alpha, same ground line, before it is asked to stack.
