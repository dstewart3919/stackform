# Pixel Sculpt

Turns 2D sprites and turnaround sheets into 3D: voxels, inflated shapes and smooth models. Everything runs in the browser (three.js r160 for the preview and .glb export; the rest is plain JS with no dependencies).

## View sets and modes

| Views | Slots | Modes |
|---|---|---|
| 1 | front | Voxel, Inflate |
| 2 | front, back | Voxel, Inflate |
| 3 | front, back, left | Voxel, Smooth model |
| 4 | + top | Voxel, Smooth model |
| 5 | + bottom | Voxel, Smooth model |
| 6 | + right | Voxel, Smooth model |

View conventions (orthographic): **left** shows the object facing right, **right** facing left, **top** has the front at the bottom of the image, **bottom** has the front at the top. Use **Flip** on a slot if your art uses the other convention. A missing opposite side (no right, no back, no bottom) is filled by mirroring the side you do have, for colour and rounding only.

## What came from where

- **Voxel / extrusion** (GazPrash/2d-to-3d-voxelizer, Pseudonym-Tim/Unity-Sprite-Voxellator, jantepya/Unity-Sprite-Voxelizer): with only front/back, each pixel becomes a column of cubes. Depth is *flat*, *thicker in the middle* (silhouette-biased, from a distance transform) or *from brightness / a height map* (greyscale extrusion). Columns grow from the centre or from a back plate.
- **Voxel / visual hull** (GazPrash's 4- and 6-sided sheets): with a side or top view, every voxel is kept if the silhouettes agree it is solid. Each view then paints the first voxel its ray hits, so faces carry the colour of the view that sees them; hidden voxels are flood-filled from neighbours.
- **Depth and shape** (from Stackform's Depth / Roundness / bias box, `src/lib/voxels/build.ts`), applied to the solid before colouring so the views paint the new surface:
  - *Depth scale* (0.25–2×, only when a side or top view sets the depth): stretches or squashes the model front to back.
  - *Roundness* (0–100%): each row whose front and side widths are both gapless is cut toward the ellipse of those widths (the sprite-stacking lathe). At 100% it's a true ellipse, which turns a planet's cube-like hull into a sphere. The cut-off runs from 2 down to 1 across the slider, where Stackform's own curve did nothing to box-shaped rows below 75%.
  - *Top / Middle / Bottom bias* (0.25–2×): the third with the highest bias keeps full depth; the others are trimmed evenly about each column's centre.
- **Agreement** (inspired by Pix2Vox's context-aware fusion; the neural network itself is not included): instead of a strict intersection, a voxel survives if a set share of views vote for it. Lower it when hand-drawn views don't line up exactly.
- **Voxel editor** (GazPrash, PetRockStudiosLLC/pixvox): Add / Erase / Paint / Pick, undo and redo (Ctrl+Z / Ctrl+Shift+Z). Adding past the edge grows the grid. Edits are replayed when settings change, as long as the grid size stays the same.
- **Inflate** (1–2 views), ported from Sculpt & Props Foundry (`js/sculpt.js`, `buildMaps` / `buildSculpt`), the code behind its Shield emblem: front surface = brightness (or a height map) × *Brightness → depth* × *Depth scale* + an inflation dome from the distance to the silhouette edge × *Inflation*, blurred by *Depth blur*. Shapes: *Inflate* (back = front × *Back / front*), *Cutout* (flat back) and *Bas-relief plate*. Inflation, depth and plate are fractions of the width. The images go on as a planar-projected texture: an atlas with the front image on front-facing triangles and the back image (or the front seen through) on back-facing ones. A height map per side replaces brightness for that side; this is where the height-map workflow lives.
- **Smooth model** (3+ views): a visual-hull distance field, each side rounded inward from its own silhouette, meshed with Surface Nets, Taubin-smoothed, colours projected from the views with occlusion, then decimated to the triangle budget.
  - **Colouring:** by default each triangle is textured from the one view that sees it best: most head-on, not hidden behind other geometry, with real views preferred over mirrored ones. Its corners are projected into that view's tile of a texture atlas. The mesh is simplified *before* texturing, so the triangle limit never blurs the colours. *Blended vertex colours* (the old method) mixes views smoothly but loses detail as triangles are removed.
  - **Triangle limit** (was "Triangle budget") only simplifies. Set above the model's own count, it changes nothing; *Detail level* is what adds triangles. The slider is logarithmic from 12 to 150k. 12 is a box: two triangles per side, each textured from its own view, which suits crates and boxy props.
  - **Normals use a 40° crease angle:** curved surfaces shade smoothly, while low-poly models keep hard edges instead of blurry rounded corners.
  - **Inflate:** each triangle's half of the atlas (front image or back image) is chosen by whether it lies in front of or behind the shape's mid-surface. Simplification can fold triangles over, which used to flip their normals and paint patches of the back image onto the front.

## Model picker and library

**Models** (header) or **Browse…** (panel) opens a full-window picker: search, group tabs, and cards that show each model's front, side, top and back. It holds:

- the Pixel Sculpt samples (Shield, Pixel robot, Mushroom house, Pixel heart);
- **202 Stackform models** merged from github.com/dstewart3919/stackform `public/models`: Coupes (the FOFR coupe and its seven paints, plus variants), Creatures, Planets, Kenney vehicles, Pit racers, Fleet, Field pieces, Characters and Monsters. They're bundled in `library/models.json` (790 KB, PNG data URIs, alpha under 200 dropped per RULES.txt) and load when the picker first opens;
- **209 single poses** from the Stackform catalog (`public/packs/catalog`), in `library/poses.json`: creatures and characters are front poses, vehicles are side poses.
- **Open view files…**: pick several PNGs named front, back, side (or left/right), top and bottom.

Stackform folders follow its own view rules, mapped like this: front and top go in as they are; back is already "seen from behind"; side (nose pointing left) becomes our right view, and its mirror our left; bottom uses the top's layout (rear at the top), so it's flipped vertically. Models with a bottom load as 6 views, the rest as 4, in Voxel mode.

**Hypercars** (2 models, from the user's own studio renders): *Lime-trim hypercar* and *Blue carbon prototype*. Each photo was cut out with rembg (isnet-general-use model), the top view was turned nose-down, and all four views were scaled to one pixel grid (128 px long, width taken from the top view), then reduced to a 40-colour palette with hard alpha. The pixel-art views are also kept in `library/hypercars/`. Kept is 92–100% on every view.

Stackform credits: Kenney racing and pixel-platformer packs (CC0) and free itch.io packs (64 Tiny Monsters, Pixel Mons, free-game-assets characters and mobs, Foozle Lucifer characters, pixel vehicles and others; see `public/packs/*/source.txt` in the Stackform repo for each pack's page and licence).

## Enhancements from Monster Mash and noa

- **Smooth dome profile** (google/monster-mash, Apache-2.0, `src/reconstruction.cpp`): solve Δu = −1 inside the outline with u = 0 on it, then take √u. A disc inflates to an exact half-sphere (checked to within 0.02), and other shapes get round, crease-free cross-sections instead of the ridge an edge-distance dome leaves along the middle. Solved coarse-to-fine with red-black SOR, about 0.1 s for 512×512. Used by Inflate, Smooth's rounding and Voxel's "thicker in the middle" depth. **Profile** switches back to *Edge distance*; the Shield sample keeps the Foundry's edge-distance look.
- **Voxel ambient occlusion** (fenomas/noa, MIT, `src/lib/terrainMesher.js`): each face corner gets an occlusion level from its neighbours (flat, beside a wall, in a corner, or an exposed outer edge) and is shaded by noa's multipliers (100%, 93%, 80%, 50%). Faces only merge when their occlusion matches, and each quad is split along the diagonal noa chooses so the shading blends evenly. The **Ambient occlusion** slider runs 0–150%. The shading is kept in .glb and vertex-colour .obj exports; .vox and palette .obj stay flat.
- Not used: Laigter (sprite normal maps) is GPL-3, which would bind the whole tool to the GPL.

## Stage views and underside

- **Stage views** (Voxel mode, chips at the bottom right of the stage), after Stackform's viewport: *Solid* (merged mesh), *Layers* (one textured layer per voxel row, spread apart like a sprite stack, lower layers slightly darker), *Slices* (front to back) and *Cubes* (every visible voxel as its own cube). **Fly in** sends the layers in one after another (Stackform timing: 0.07 s apart, or 0.045 s past 24 layers, 0.5 s each). It's off when the system asks for reduced motion.
- **Black underside**: Voxel colours every downward face black (cubes with nothing below them in Cubes view); Smooth maps downward-facing triangles to black. It applies to the stage and to .glb and .obj exports; .vox keeps the original colours.

## Parts: turrets and rotors (Voxel)

A turret or a rotor fused to its body hides the deck under it in every view, can't turn, and its thin parts break up. **Split into base and top part** (panel, Parts) cuts the voxel model at a height:

- **Split height** sets the line (a coral guide shows it on the stage while you drag). The biggest piece above the line becomes the top part, with any other piece above it at least a fifth its size; smaller pieces stay with the base. Pieces below the line that hang off the top part and aren't the main body (a gun barrel dipping under the line) go with the top part.
- The top part turns around the centre of its lowest layer (where a turret ring or rotor mast meets the base). **Turn top part** sets the angle; **Spin top part** spins it (rotors).
- The base deck that the top part hid in every view is coloured from the visible deck around it on the same layer.
- Edits still work on the whole model, including on a turned top part. Layers, Slices and Cubes show the model unsplit.
- **Exports:** .glb has a "base" mesh and a "top" node whose origin is the pivot, facing forward, so an engine can turn it. .obj has two objects, `<name>_base` and `<name>_top`. .vox has two models of the full grid size, lined up, named "base" and "top".
- Library presets: the grey battle tank (60%) and the marsh tank (68%) load split. Per-model `settings` in `models.json` can set `split` and `splitAt`.

## Depth refine (automatic, no controls)

Silhouettes cannot see dents, so a model built from outlines alone fills every hollow. Where a view carries an estimated depth map, the builders use it:

- **Where depth comes from.** Photo-like uploads (200 px or more, not block-upscaled pixel art, 400+ colours) are run through Depth Anything V2 Small (Apache-2.0, 8-bit quantised ONNX from `onnx-community/depth-anything-v2-small`) on ONNX Runtime Web (MIT) in a worker (`js/depth.js`, `depth/`, taken from the image-to-statue tool). The model and runtime are about 51 MB and load once, on the first such image. Library models can carry baked maps instead (`depth` in `models.json`, white = near, one per view image); the two hypercars and the grey battle tank do. Pixel-art sprites get none.
- **3+ views (Voxel).** Each view's depth is fitted to the hull's own first-hit depth (scale, offset, tilt). Where the fitted depth lies 2+ voxels behind the hull, the voxels in front are carved, at most half of the run and 30% of the grid along that ray. A cut that would leave another view's ray with under 30% of its voxels is given back whole, so every outline (the Kept figures) is unchanged. A view whose depth does not agree with the hull (correlation under 0.55) is skipped. The stage reports "Depth refine: N voxels carved".
- **1-2 views.** Voxel: the depth map scales the thickness (40-100%), in every Depth mode; the Depth menu says "+ estimated depth" while it applies. Inflate: the depth map stands in for the height map. A height map you add yourself always wins.
- **If the model cannot load or run**, nothing changes: builds are the same as without it. `aiDepth: false` in the saved settings turns it off; `aiCarve` scales the carve.
- Smooth mode does not use depth yet.

## Clean-up (Voxel and Smooth)

Ported from Stackform's builder after an audit of all 202 library models. The worst view of each model went from 89.5% to 99% coverage on average; 60 models had been losing more than 15% of a view, and 4 still do.

- **Repair masks:** close 1-pixel gaps, drop specks under 3 pixels, and treat each outline as solid. A drawn hole is only punched where two views agree.
- **Fit views to one ground line:** pad views into shared frames at the same pixel scale (bottom-aligned, centred) instead of stretching each cropped view. Views more than 18% off are still stretched.
- **Blend the front outline into the back:** with both front and back, each row morphs from the front shape to the back shape along the depth instead of intersecting them, so parts drawn in only one survive on their half.
- **Kept** (on the stage) shows how much of each view the voxel model still covers, with ⚠ under 90%.
- **Slice models:** six Stackform models (field cottage, shed, oak, tank, halftrack, jeep) were authored as horizontal slices. Voxel mode now uses those exact voxels ("Use the exact slice stack"); Smooth still uses the views.
- **Per-model presets:** planets load with Roundness 100%, so they come out as spheres.
- **Image fix:** the ringed planet's edge-on ring was missing from its front and back views, so the hull carved the ring away. It's drawn in now.
- **Known art limits:** about 130 characters and monsters have side, top and bottom views that Stackform generated from one front sprite (one colour per row or column). Those stripes are still the best colour source for the sides; painting from the front instead drags the dark outline pixels down the sides. The mon32 set are side-on sprites used as fronts, so they read as flat. The rex's front, back and side are drawn at different scales.

## Samples

- **Shield** (default): the Foundry's emblem, loaded with its Inflate settings. Its other five sides are generated from one 3D form (a plate bowed forward at the centre, domed from the edges, with a grip bar on the back), so every view count works: back (wooden planks, two leather straps, grip, rim), left/right profiles, and top/bottom arcs.
- **Pixel robot**, **Mushroom house**: tiny voxel models rendered to all six views.
- **Pixel jet**: a small fighter voxel model (canopy with highlight, red wing and fin stripes, rivet lines, afterburner) rendered to all six views; good for trying the Pixel view and sprite sheets.
- **Pixel heart**: a single sprite.

## Pixel view and sprite sheets

The **Pixel** chip on the stage (or *Pixel view* in the panel) shows the model as pixel art, built from open-source work:

- **Crisp pixels:** renders into a low-resolution target and scales up with nearest-neighbour sampling. No MSAA, no mipmaps, no blur.
- **Stable pixels while moving** (UPixelator's method): an orthographic camera snaps to the world pixel grid in its own image plane, and the leftover sub-pixel shift is applied when the image is scaled up. Panning and zooming glide without pixel crawl. Turning the model (Spin, orbit) redraws its pixels, which is unavoidable in pixel art.
- **3-tier toon lighting:** MeshToonMaterial with a 3-step nearest gradient.
- **Outlines:** a binary 1-pixel silhouette, optionally with depth/normal inner edges adapted from three.js `RenderPixelatedPass` (MIT).
- **Colour:** colour steps, 4×4 Bayer dithering and 16 Lospec 8-colour palettes from bukkbeek/GodotPixelRenderer (MIT), plus PICO-8.
- **Editing still works in pixel view:** clicks are cast through a matching orthographic camera.

**Export → Sprite sheet** renders 4, 8 or 16 directions at 32–256 px, with the camera level, at 30°, 45°, 60° or top-down. Every frame uses the same scale (fitted to the model's bounding sphere) and the Pixel view look, on a transparent background. You get a zip with the .png and a .json listing the frame size and each frame's yaw (0 = front, 90 = right view, 180 = back, 270 = left view).

## Performance

- **Builds run in a module worker** (`js/worker.js`), so orbiting and dragging sliders stay smooth while a model rebuilds. Only the newest queued build runs next. If workers aren't available, builds run on the main thread as before.
- **The stage redraws only when something changes** (orbit, spin, rebuild, resize, settings), so an idle tab costs nothing.
- **Pixel view draws far fewer pixels**: at pixel size 4, one-sixteenth as many.

## Pixel-art handling

- Upscaled pixel art (each pixel drawn as an N×N block) is detected and reduced to its real pixels, so a 512 px export of a 32 px sprite gives a 32-voxel model.
- *Native* resolution means one voxel per pixel.
- For Inflate and Smooth, tiny sprites are upscaled (nearest) and their silhouettes rounded before the distance transform, transparent pixels take the nearest opaque colour, and the dark 1-pixel outline can be hidden from the colours.
- Sprite sheets: one image with N equal frames in a row or column fills the slots in order (front, back, left, top, bottom, right).

## Export

- **.glb**: one mesh; vertex colours (COLOR_0, linear) for Voxel and Smooth, the embedded texture for Inflate.
- **.obj + .mtl** (zip): voxel models get one material per colour; Smooth models use the `v x y z r g b` vertex-colour extension; Inflate adds UVs and the .png texture.
- **.vox** (voxel mode): MagicaVoxel v150, up to 256 per side; palettes over 255 colours are reduced.

Height is in metres (default 1 m); +Y is up and the front faces +Z.

## Files

- `js/views.js`: view definitions, image loading, pixel-scale detection, masking, sheet splitting, samples
- `js/build.js`: the Voxel, Inflate and Smooth builders, the greedy voxel mesher and edit replay
- `js/export.js`: OBJ/MTL and VOX writers
- `js/app.js`: UI, three.js viewer, editor, export dialog
- `js/library.js`: the model picker and the Stackform view mapping
- `js/pixel.js`: the pixel view and sprite renderer, and the palettes
- `js/worker.js`: runs the builders off the main thread
- `library/`: the bundled Stackform models and single poses
- `js/core/`: Surface Nets, Taubin smoothing, QEM decimation and zip writer, carried over from Sculpt & Props Foundry
