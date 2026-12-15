# Model-generation improvements: candidates (pick by number)

Done 2026-12-09: Smooth uses a projected texture, so the triangle limit no longer blurs colours; Inflate's front/back atlas split no longer depends on face normals; the budget slider is now the Triangle limit, with a note.

1. **View check and auto-fit:** compare the views' heights, widths and ground lines; warn about mismatches and fit them to one pixel scale (Stackform items 1–3: mask repair, ground-line fit, a "kept" thumbnail). Views that don't line up are the most common cause of a chewed-up hull.
2. **Per-view depth maps for Smooth and Voxel:** a visual hull can never make a dent (between legs, eye sockets, cockpits, the inside of a cup). An optional depth map per view carves those concavities.
3. **AI depth from one image:** Depth Anything V2 Small (Apache-2.0, a 19 MB browser build via Transformers.js) runs in the browser and turns a single image into a height map for Inflate and Voxel. The model file would ship with the page, since outside downloads are blocked there.
4. **Symmetry:** for symmetric subjects, average the left and right halves of the views and the hull. Cleans one-sided noise and mismatched pixels.
5. **Seam-free Smooth texture:** bake a proper UV-unwrapped texture by sampling the blended colour per texel. This removes the zig-zag seams where neighbouring triangles use different views on 45° surfaces.
6. **Smarter simplification:** give QEM weights that keep the silhouette and texture seams; adaptive detail that samples finer where the outline is complex.
7. **Voxel palette cleanup:** merge near-duplicate colours, keep the source art's exact palette, and colour each voxel by the view that sees it most directly. Gives cleaner .vox palettes and textures.
8. **Front pose → other views** (Stackform item 13): generate the side, back and top for the 209 single poses.
