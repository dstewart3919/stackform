# Stackform features not merged yet (second pass, pick by number)

Merged in pass 1: all 202 model folders, the 209 catalog poses, a model picker window, view-file import using Stackform names, and the Stackform view orientation rules.
Merged in pass 2: items 5 and 6 (depth scale, roundness, top/middle/bottom bias) in Voxel mode.
Merged in pass 3 (pixel-art rendering research): item 24 (turnaround sheets, done as 4/8/16-direction sprite sheets), plus a Pixel view, worker builds and on-demand rendering.

## Hull and fit (Voxel mode)
1. **Mask repair**: close 1-pixel gaps, drop specks under 3 pixels, punch a hole only when two views agree.
2. **Ground-line fit**: fit every elevation to one height on a shared ground line, and pad the top view instead of stretching it. Fixes off-by-a-pixel mismatches between views.
3. **Kept thumbnail and notes**: paint the pixels a view lost to the hull red, and explain the clip in plain words.
4. **Fit toggles**: nose points right, turn the top 0/90/180/270°, back as seen from behind, strip dark outlines before the hull.
5. ~~**Roundness**~~ (done, with depth scale): pull solid rows toward an ellipse. Planets come out as rounded cubes without it.
6. ~~**Depth bias**~~ (done): thin the top, middle or bottom third of the model.
7. **Open the belly**: cut the rocker between detected wheels on vehicles.
8. **Outer shell only / two-cube skin**: hollow the model (smaller .vox files, fewer voxels).
9. **Underside controls**: bottom from top, or one solid underside colour.
10. **Repeat on 4 sides**: paint one sprite on all four sides (pillars, crates, potions).
11. **Top-down height.png**: clip column heights from a plan-view height map.
12. **Voxel inflate tools**: Flat, Puffy, Pillow, Dome, body regions, brightness relief, push/pull per column, cut mismatched colours.

## Building views from one sprite
13. **viewsFromFront**: build the side, back, top and a dark underside from one creature front pose. This makes the 209 single poses into full models.
14. **viewsFromSide / viewsFromPlan**: the same for Kenney-style side vehicles and top-down racing cars.

## Look and stage
15. **Recast textures**: a nearest-filter planar atlas on the greedy voxel mesh instead of per-face colours, for smaller and crisper exports.
16. **Stage modes**: horizontal and vertical slice stacks (sprite-stack preview), and a cubes view.
17. **Camera snaps**: nose, side, top and rear.
18. **Animation frames**: play frame_00 folders or side-00.png strips at 8 or 12 fps.
19. **Sockets**: named attach points on cubes, mirrored across X.

## Import and export
20. **Batch export**: tick several models in the picker and export them all as one zip.
21. **Strip import in Stackform order**: 2/4/6-frame strips read as left, front, right, back, top, bottom.
22. **.vox and .glb import**: open MagicaVoxel files and meshes, plus layer stacks (slice images).
23. **Slice sheet**: horizontal layers for sprite stacking in 2D engines.
24. ~~**8-way / 16-way turnaround sheets**~~ (done: Export → Sprite sheet): rendered sprite sheets.
25. **Engine pack zip**: LODs, indexed palette, collision boxes, normal and emissive strips, tint slot, walk mask, contact shadow, stair-bevel OBJ, readme.
26. **Source-views zip**: download the current model's views as Stackform-named PNGs.

## Assets
27. **Free-pack shelf**: 33,000+ images from 29 packs (about 700 MB). Too big to bundle in the page; it needs outside hosting or a "load a pack zip" button. Licences vary by pack (only the Kenney ones are CC0).

## Not proposed
Accounts and database, multiplayer/p2p, PWA/install scaffolding, and Stackform's dark green palette (we keep our look).
