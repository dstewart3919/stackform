// Runs the builders off the main thread. Messages: {id, mode, views, P} -> {id, vox} | {id, mesh} | {id, error}
import { buildVoxels, buildInflate, buildSmooth, buildFromSlices } from './build.js';

self.onmessage = (e) => {
  const { id, mode, views, P, slices } = e.data;
  try {
    if (mode === 'voxel') {
      const vox = slices ? buildFromSlices(slices, P) : buildVoxels(views, P);
      self.postMessage({ id, vox }, [vox.occ.buffer, vox.col.buffer]);
    } else {
      const mesh = mode === 'inflate' ? buildInflate(views, P) : buildSmooth(views, P);
      const t = [mesh.position.buffer, mesh.index.buffer];
      for (const k of ['normal', 'color', 'uv']) if (mesh[k]) t.push(mesh[k].buffer);
      if (mesh.texture) t.push(mesh.texture.rgba.buffer);
      self.postMessage({ id, mesh }, [...new Set(t)]);
    }
  } catch (err) {
    self.postMessage({ id, error: err.message || String(err) });
  }
};
