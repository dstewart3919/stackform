// Hidden depth estimation for photo-like uploads: Depth Anything V2 Small in a worker (from the image-to-statue
// tool). Nothing here is required: if the model cannot load or run, callers get null and builds carry on as before.
let worker = null, dead = false, seq = 0, chain = Promise.resolve();
const waiting = new Map();
let onStatus = () => {};
export function setDepthStatus(fn) { onStatus = fn; }

/** Photos and renders, not pixel art: big enough, not block-upscaled, and many distinct colours. */
export function photoLike(raw) {
  if (!raw || raw.scale > 1 || Math.max(raw.w, raw.h) < 200) return false;
  const n = raw.w * raw.h, step = Math.max(1, Math.floor(n / 6000)), seen = new Set();
  for (let i = 0; i < n; i += step) if (raw.rgba[i * 4 + 3] > 127) seen.add((raw.rgba[i * 4] << 16) | (raw.rgba[i * 4 + 1] << 8) | raw.rgba[i * 4 + 2]);
  return seen.size >= 400;
}

function fail() { dead = true; if (worker) { try { worker.terminate(); } catch { /* gone */ } } worker = null; for (const [, w] of waiting) w(null); waiting.clear(); onStatus(''); }
function getWorker() {
  if (dead) return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('../depth/depth-worker.js', import.meta.url), { type: 'module' });
      worker.onerror = (e) => { e.preventDefault?.(); fail(); };
      worker.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'progress') onStatus(`Loading depth model ${Math.round(m.value * 100)}%`);
        else if (m.type === 'stage') onStatus(m.value + '…');
        else if (m.type === 'error') fail();
        else if (m.type === 'done') { const w = waiting.get(m.id); waiting.delete(m.id); if (w) w({ w: m.width, h: m.height, data: m.depth }); }
      };
    } catch { dead = true; worker = null; }
  }
  return worker;
}

/** raw RGBA -> {w, h, data} relative depth (larger = nearer), or null. One job at a time. */
export function estimateDepth(raw) {
  const job = () => new Promise((res) => {
    const w = getWorker(); if (!w) return res(null);
    const L = 518, k = L / Math.max(raw.w, raw.h);
    const tw = Math.max(14, Math.round((raw.w * k) / 14) * 14), th = Math.max(14, Math.round((raw.h * k) / 14) * 14);
    const src = document.createElement('canvas'); src.width = raw.w; src.height = raw.h;
    src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(raw.rgba), raw.w, raw.h), 0, 0);
    const c = document.createElement('canvas'); c.width = tw; c.height = th;
    const g = c.getContext('2d'); g.fillStyle = '#808080'; g.fillRect(0, 0, tw, th); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, tw, th);
    const rgba = g.getImageData(0, 0, tw, th).data, id = ++seq;
    waiting.set(id, (d) => { onStatus(''); res(d); });
    w.postMessage({ type: 'run', id, base: new URL('../depth/', import.meta.url).href, width: tw, height: th, rgba }, [rgba.buffer]);
  });
  chain = chain.then(job, job);
  return chain;
}
