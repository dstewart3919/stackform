# Stackform technical handoff

Pixel orthographic views go in. An outer voxel hull comes out. The pictures stay square.

This file is the engineering contract. `DESIGN.md` is the visual and artist contract. `public/models/RULES.txt` is the short card. If `DESIGN.md` disagrees with this file about code that was removed, this file wins. Look, tokens, and the view orientation rules in `DESIGN.md` still hold.

Repo: https://github.com/dstewart3919/stackform
Branch: `main`

## What not to do

These were decided on purpose. Do not put them back as defaults, and do not reintroduce the removed buttons.

- Do not smooth, Laplacian-smooth, Taubin-smooth, marching-cubes, dual-contour, or space-carve the hull. The silhouette intersection is the model.
- Do not melt pixels. Recast stays a nearest planar atlas. A missing side pixel is not filled from the roof.
- Do not invent a generic chassis plate. A black underside is only the Solid bottom toggle.
- Do not treat a lone `side.png` as a front. Cars are side poses. Creatures are front poses. A wide vehicle side is not a character.
- Do not regenerate the paint coupes, the hand fleet, or the catalog vehicles unless asked. The seven coupe paints share the FOFR silhouette. Only the color changes.
- Do not embed the catalog glyph models into `sampleLibrary`. They live as folders and as the pack shelf.
- Editor solid mode stays cubes. Stair bevel is export-only (`bevelObj` in `src/lib/voxels/game.ts`).
- Removed and stay removed: JSON dump, All models, Blank sheet, per-model trash chips. `encodeJson`, `blankSheetCanvas`, and the labeled turnaround wrapper are gone. 8-way and 16-way sheets remain.
- Auth and the database stay off. No accounts, no `@/lib/db` on the voxel path, no migrations for this app. Sockets live in `localStorage` under `stackform-sockets`.
- Free packs live inside View model. There is no second Free packs screen.
- `@tanstack/react-start` must stay at or above `1.168.60` (CVE-2026-102989). Vercel refuses older builds.
- The even-width yaw pivot wobble (`floor(width / 2)`) was noticed and not requested. Do not "fix" it unless asked.

## Stack

TanStack Start + React 19 + Vite + Three (`three` 0.187). Tailwind v4. No game engine beyond Three. The page is `src/routes/index.tsx`, which renders `StackApp`.

Dev server: `npm run dev` (host `0.0.0.0`, port `8080`). Do not start Vite directly. `scripts/with-app-env.mjs` injects the env the build expects. `startup.sh` is the restart contract.

```bash
npm run dev
npm run typecheck
npm run build
node ./node_modules/jiti/lib/jiti-cli.mjs src/lib/voxels/hull.test.ts
node ./node_modules/jiti/lib/jiti-cli.mjs src/lib/voxels/game.test.ts
node ./node_modules/jiti/lib/jiti-cli.mjs src/lib/voxels/orth.test.ts
node ./node_modules/jiti/lib/jiti-cli.mjs src/lib/voxels/inflate.test.ts
```

`npm test` does not run the voxel tests. Those four files are plain `node:assert` scripts. Do not run canvas or DOM tests under node. `rasterToCanvas`, `encodeVox` image paths, and the viewport need a browser.

## Coordinates

| Axis | Meaning |
|---|---|
| +X | Model right |
| +Y | Up. Ground is Y = 0. |
| −Z | Front / nose |
| +Z | Back / tail |

Index in the occupancy grid: `(y * D + z) * W + x`.

Face bits: `1` −X, `2` +X, `4` −Y, `8` +Y, `16` −Z (front), `32` +Z.

Raster rows are top-to-bottom. A null pixel is empty. Alpha under 200 is dropped in `rasterFromPixels`.

Elevations (front, back, side) share a ground line. Image row `iy = H - 1 - y` is the volume row `y` (bottom of the image is the ground).

Plans (top, bottom, the top-down `height.png`) have the rear at the top of the image. Slice sheets are the opposite of that: layer `y` is bottom-to-top, and row `z` is not flipped. Nose is the low end of each slice.

Yaw frame 0 is Front. The camera looks toward −Z. `yawLayout` pivot X is `floor(innerW / 2) + pad`. Outline pad is 1. Ink is `[12, 14, 12]`.

Export: 1 voxel = 0.1 m (`VOXEL_METER`). Origin is the bottom center. Engine-pack stack gap is 1. The viewport sprite-stack gap is 1.65 and is preview only. No axis grows past 96 (`MAX_AXIS`). The mesh scales down, nearest, and says so.

## How a hull is built

`buildModel` in `src/lib/voxels/build.ts`. Views and slices are different paths. Slices do not run inflate.

`buildFromViews` order:

1. Prep each view: optional outline strip, crop, drop empty.
2. Nose-right flips the side. Back flip defaults on (`flipBackX`), because a back is drawn as seen from behind.
3. **Repeat on 4 sides**, if on. The source is `front ?? side ?? back ?? sideRight`. That image is painted on the left, the front, the right (`flipX`), and the back (`flipX`). Existing side and back textures do not win. This runs after the back flip, so the assigned back is not flipped again.
4. Fit elevations to one height, ground-aligned. Width from front/back. Depth from the side. A missing side estimates depth. A missing front estimates width. The top is placed into that rectangle, padded, not stretched.
5. Top-down `height.png` clips column height. White is full. Black drops the column. Empty pixels are ignored. This is not the front/back relief.
6. A voxel survives only where the front/back cross-section, the side, the top, and the bottom (if present) agree.
7. Repair masks, when on (default): close a 1px gap, drop specks under 3 pixels, and punch a hole only when two views agree.
8. **`shapeVolume`** (`src/lib/voxels/inflate.ts`). Returns immediately when every inflate option is off and there is no relief and no push. Default cars stay the silhouette intersection. Hook is after the punch and before roundness.
9. Roundness clips a solid row toward an ellipse. A row with a gap stays square. `0` is square. There is no separate round-body flag.
10. Depth bias thins the lighter third. The heaviest of top, middle, and bottom keeps full thickness.
11. Open the belly between detected wheels (default on). Turn it off for a shape that should sit on a solid hull.
12. Clamp thin floating runs so a part in front of a wider body stays the width it has in the top view.
13. Shell peels to the outer cube, or two when skin is 2.
14. `plantGrid` drops empty slices under the model so the first solid row is `y = 0`.

`carveBuilt` then removes erased voxels by `"x,y,z"`. Pushes are not carves. They go through `shapeVolume` so recast sees them.

## Inflate and front/back height

All of these default off. They reshape a finished hull. They do not replace it.

| Control | Behavior |
|---|---|
| Off | Silhouette depth. |
| Flat | Every occupied column gets `round(min(W, H) * 0.22)`, centered. |
| Puffy | Thickness is the 4-connected distance to the silhouette. A full mask uses distance to the border. |
| Pillow | Thins columns near the edge. `0` does nothing. |
| Dome | Grows the center toward full depth. `0` does nothing. |
| Body regions | `0.62 + 0.38 * sin(π * y / (H - 1))`. Head and feet thin. Torso stays full. |
| Bright | Sprite luma becomes a relief. |
| Grass | Grassfire of the sprite, white at the center. |
| Keep height | Writes `heightFront` and `heightBack` onto the model so the relief can be edited. |
| Cut mismatches | One surface cube, only when the channel L1 distance to the facing sprite is over 150. Off until turned on. |
| Push / Pull | `"f,x,y"` or `"b,x,y"`. Each copy sinks that end one voxel. A column always keeps one voxel. Pull removes one copy of the key. |

Front/back relief is an elevation, not the top-down `height.png`. White stays out. Black sinks. Inset is `round((1 - luma/255) * (D - 1) * 0.5)` from that end. `fitRelief` scales or pads. It does not crop and it does not strip the outline, because a dark border is the inset signal.

One relief is mirrored to the other end only when there is no back map and no back sprite.

`align.ts` keeps `heightFront` and `heightBack` without the ground-shadow drop and without the three-quarter reject. Import names: `front-height`, `height-front`, `frontheight`, and the same three for the back.

`viewsFromFront` runs only when the only populated view is `front`. A front plus a height map does not regenerate the other directions. A lone front still fills side, back, top, and a dark underside.

## Creatures vs vehicles

Catalog click in `stack-app.tsx`: Monsters and Characters load `${id}/front.png`. Vehicles load `${id}/side.png`.

`viewsFromFront` (`orth.ts`):

- Depth is `clamp(round(W * (H > W * 1.35 ? 0.46 : 0.7)), 6, 36)`.
- The side is a centered span per row. Odd remainder shrinks the span so the edges match. `noseOnRight` stays false for these.
- `bodyColor` skips luma at or under 36 when the row has at least two vivid pixels. Tops and sides are not painted with the black outline.
- `backFromFront` replaces a pixel with the body color when it is uncommon (under `max(2, 36% of the row)`) and the channel distance to the body is over 72, then darkens. A pupil does not survive. A majority-dark base row does.
- After `finalizeViews`, a from-front import restores any view the three-quarter check dropped, forces `topTurns` 0 and `noseRight` false, and strips the "three-quarter" and "Turned the top" notes.

Kenney orth (`viewsFromSide`) and racing (`viewsFromPlan`) are separate. Nose left. A figure is `h > w * 0.9`, otherwise a vehicle. Glass inset only when the row is in the top 36% and contains glass, or the first 8 opaque pixels contain at least 3 glass pixels. Car wheel stations are fixed near 16% and 70%. Do not redo those.

The FOFR coupe is the unit: side 96×32, front and back 41×32, top 41×96. Nose left. Top rear-at-top.

## Library

`sampleLibrary` in `src/lib/voxels/sample.ts` is the built-in list, in this order: FOFR coupe, the seven paints, variants, Rex, planets, Kenney, racing, the hand fleet, field pieces, ships. `libraryIds` remembers those ids. Clear added removes everything else.

View model is the only library. It also lists catalog poses and the free-pack shelf (`/packs/index.json`, `/packs/models.json`). Pack images live under `public/packs/<id>/files/`. Two source zips are not in git because GitHub rejects files over 100 MB:

- `public/packs/pixelvehicles/TopDown Vehicles v1.17.zip` (264 MB)
- `public/packs/4-direction-npc-characters/free-citizen-artist-astrologer-4-direction-npc-character-pack.zip` (149 MB)

The extracted sprites from both are in the repo. Do not commit those zips.

Imported models use `crypto.randomUUID()`.

## UI and viewport

`src/components/stack-app.tsx` owns fit state and calls `buildModel`. `src/components/viewport.tsx` is loaded with a dynamic import so Three stays off the first server render.

Viewport: no antialias, `MeshBasicMaterial` on slices with `alphaTest` 0.5, `BasicShadowMap`, ground plane `#9a9a9a`, hemisphere plus a warm sun, FOV 32°. The camera does not go under the floor. The mount effect runs once. Model swaps go through refs and the rebuild effect. Do not add the click handler to that mount's dependency list.

Erase, Brush, Socket, Push, and Pull are exclusive and only work in Solid. Orbit locks and the cursor is a crosshair while one is on. A click raycasts, steps 0.2 back along the hit normal, and floors to a voxel. Push/pull reads the local face normal: `+Z` is the back, `−Z` is the front. If the normal is not mostly Z, the nearer end of the column is used. `group.rotation.y` does not change `hit.face.normal`.

Recast (`project.ts`) is on by default. Greedy planar quads, nearest atlas, borrow within the same sprite out to 6 pixels. Cubes mode ignores it. Solid, glTF, and OBJ use it.

Sockets: name a cube, mirror across X (`w - 1 - x`) with a `-m` suffix. Written only from `commitSockets`. `EMPTY_SOCKETS` is a stable empty array so the viewport effect does not rebuild every render.

Play cycles `frame_00` folders or `side-00.png` names at 8 or 12 fps, or ping-pongs. The editor shows frame 0. `shown` is the playback frame. `built` is frame 0 plus carves, and that is what export uses.

Tint preview is not exported. White on `tint.png` is the slot a game recolors.

## Engine pack

`engineFiles` in `src/lib/voxels/pack.ts` writes one zip: glTF, VOX, slices, a shaded slice strip (`SLICE_SHADE` 0.2), indexed palette, half and quarter LOD, ortho 8-way and 16-way, yaw shadows, emissive and normal slice strips, tint, height, normal, contact shadow, walk mask, simplified collision, a stair-bevel OBJ, and `readme.txt`.

Collision is greedy boxes. A thin box (min side under 2) merges into a touching neighbor only when that thin box is at least 50% solid. Thick boxes do not merge.

`encodeGlb` takes meters. The pack passes `packMeter`. Default is 0.1. Do not change the glTF default in isolation or the pack and a raw download will disagree.

## File map

| Path | Role |
|---|---|
| `src/components/stack-app.tsx` | All UI state, fit, library, downloads. |
| `src/components/viewport.tsx` | Three stage. Mount once. |
| `src/lib/voxels/build.ts` | Hull. |
| `src/lib/voxels/inflate.ts` | Grassfire, relief, push, color carve. |
| `src/lib/voxels/orth.ts` | `viewsFromFront`, Kenney side, plan, underside. |
| `src/lib/voxels/align.ts` | Import cleanup. |
| `src/lib/voxels/ingest.ts` | Folders, strips, aliases, `.vox`, `.glb`. |
| `src/lib/voxels/raster.ts` | Crop, pad, scale, flip, sheets. |
| `src/lib/voxels/project.ts` | Recast mesh. |
| `src/lib/voxels/game.ts` | Slices, yaw, collision, bevel, sockets, repair. |
| `src/lib/voxels/pack.ts` | Engine zip. |
| `src/lib/voxels/encode.ts` | VOX, OBJ, PNG, zip. |
| `src/lib/voxels/glb.ts` | glTF. |
| `src/lib/voxels/mesh.ts` | Viewport and export triangles. |
| `src/lib/voxels/sample.ts` | Built-in library order. |
| `src/lib/voxels/types.ts` | `Fit`, `DEFAULT_FIT`, view names. |
| `src/lib/voxels/*test.ts` | Hull, game, orth, inflate. |
| `public/models/<id>/` | One folder per built model. |
| `public/packs/` | Free-pack shelf. Large. |

Hand-authored model modules: `fofr-car.ts`, `paint-cars.ts`, `variants.ts`, `fleet.ts`, `field.ts`, `ships.ts`, `rex.ts`, `planets.ts`, `kenney.ts`, `racing.ts`.

## Known leftovers

- `DESIGN.md` still lists a JSON download and "This model / All models". Those buttons are gone.
- `encodeGlb`'s own default meter argument is `1`. Callers that want the game scale must pass `0.1`. The engine pack does.
- A from-front back still keeps a dark pixel when that color is common in the row. The flame base of Fire eye is that case. The pupil is not.
- Opening a creature from the pack rebuilds the back. An already imported in-memory model keeps the raster it was given until it is imported again.
- Vision models misread pixel art. Judge sprites by dumping pixels, not by a caption.

## Handoff zip

`stackform-handoff.zip` is the code, config, `public/models`, and the pack index. It does not contain `node_modules`, git history, phone photos, or the unpacked pack trees. Clone the GitHub repo for the shelf images.
