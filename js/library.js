// Model picker window: Pixel Sculpt samples, the Stackform model library (multi-view folders) and single poses.
import { SAMPLES, sampleViews, rasterize, flipRaw, rawToCanvas, depthFromRaw, flipDepth } from './views.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let lib = null, poses = null, loading = null;

async function fetchJSON(url, onBytes) {
  const res = await fetch(url); if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const total = +res.headers.get('content-length') || 0, reader = res.body?.getReader();
  if (!reader) return res.json();
  const parts = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onBytes(got, total); }
  const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
  return JSON.parse(new TextDecoder().decode(all));
}
function ensureLoaded(onProgress) {
  if (!loading) {
    const prog = { a: 0, b: 0 };
    const tick = () => onProgress(prog.a + prog.b);
    loading = Promise.all([
      fetchJSON('library/models.json', (g) => { prog.a = g; tick(); }).then((d) => { lib = d; }),
      fetchJSON('library/poses.json', (g) => { prog.b = g; tick(); }).then((d) => { poses = d; }),
    ]).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

const decode = (uri) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = uri; });
const rawOf = async (uri) => rasterize(await decode(uri), 4096, false);

/**
 * Stackform folder -> Pixel Sculpt slots (see RULES.txt). front/top direct; back is already "seen from behind";
 * side has the nose LEFT, which is our right view (and our left view mirrored); bottom uses the top's layout
 * (rear at the top), so it is flipped vertically for our bottom view (front at the top).
 */
export async function libraryRaws(m) {
  const v = m.views, raws = {}, so = new Set(m.shapeOnly || []);
  // shapeOnly: views Stackform generated from the front sprite (striped colours). They shape the model but don't paint it.
  const src = { front: 'front', back: 'back', left: 'side', right: 'side', top: 'top', bottom: 'bottom' };
  // depth: optional baked depth maps (white = near), one per view image, laid out exactly like that image
  const dm = {}; for (const [k, uri] of Object.entries(m.depth || {})) dm[k] = depthFromRaw(await rawOf(uri));
  const put = (k, raw, depth) => { raws[k] = { raw, name: m.name, shapeOnly: so.has(src[k]) }; if (depth) raws[k].depth = depth; };
  if (v.front) put('front', await rawOf(v.front), dm.front);
  if (v.back) put('back', await rawOf(v.back), dm.back);
  if (v.side) { const s = await rawOf(v.side); put('right', s, dm.side); put('left', flipRaw(s, 'h'), dm.side && flipDepth(dm.side, 'h')); }
  if (v.top) put('top', await rawOf(v.top), dm.top);
  if (v.bottom) put('bottom', flipRaw(await rawOf(v.bottom), 'v'), dm.bottom && flipDepth(dm.bottom, 'v'));
  const slices = m.slices ? await Promise.all(m.slices.map(rawOf)) : null; // exact voxel layers, bottom first
  return { raws, slices, settings: m.settings || null, count: v.bottom ? 6 : v.top ? 4 : v.side ? 3 : v.back ? 2 : 1 };
}
export async function poseRaws(p) { return { raws: { front: { raw: await rawOf(p.image), name: p.name } }, count: 1 }; }

// ---------------------------------------------------------------------------------------------------------
let sampleThumbs = null;
function samplesAsCards() {
  if (!sampleThumbs) sampleThumbs = Object.keys(SAMPLES).map((name) => {
    const r = sampleViews(name, ['front', 'right', 'top', 'back']);
    const uri = (k) => (r[k] ? rawToCanvas(r[k]).toDataURL() : null);
    const views = Object.keys(r).length;
    return { kind: 'sample', id: name, name, group: 'Pixel Sculpt', thumbs: [uri('front'), uri('right'), uri('top'), uri('back')].filter(Boolean), meta: SAMPLES[name].kind === 'sprite' ? '1 view' : 'Up to 6 views' };
  });
  return sampleThumbs;
}
function cards() {
  const out = [...samplesAsCards()];
  if (lib) for (const m of lib) out.push({ kind: 'library', id: m.id, name: m.name, group: m.group, thumbs: ['front', 'side', 'top', 'back'].map((k) => m.views[k]).filter(Boolean), meta: `${Object.keys(m.views).filter((k) => k !== 'height').length} views${m.slices ? ` + ${m.slices.length} slices` : ''}`, m });
  if (poses) for (const p of poses) out.push({ kind: 'pose', id: 'pose:' + p.id, name: p.name, group: 'Single poses', sub: p.group, thumbs: [p.image], meta: `${p.group} · ${p.pose} pose`, p });
  return out;
}

/** Opens the picker. onPick({kind, name, id, raws, count, sample?}) */
export function openPicker({ currentId, onPick }) {
  document.querySelector('.picker')?.remove();
  const box = document.createElement('div');
  box.className = 'picker'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Choose a model');
  box.innerHTML = `
    <div class="pk-head">
      <h3>Models</h3>
      <input type="search" class="pk-q" placeholder="Search models" aria-label="Search models">
      <button class="btn pk-x" aria-label="Close">Close</button>
    </div>
    <div class="pk-tabs" role="tablist"></div>
    <p class="pk-status note"></p>
    <div class="pk-grid"></div>
    <div class="pk-foot">
      <label class="btn">Open view files…<input type="file" accept="image/png,image/*" multiple class="pk-files"></label>
      <p class="note">Name them front, back, side (or left / right), top and bottom, Stackform style: side with the nose pointing left, top with the rear at the top.</p>
    </div>`;
  document.body.append(box);
  const q = box.querySelector('.pk-q'), grid = box.querySelector('.pk-grid'), tabs = box.querySelector('.pk-tabs'), status = box.querySelector('.pk-status');
  let tab = 'All';
  const close = () => { box.remove(); removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', onKey);
  box.querySelector('.pk-x').onclick = close;
  box.addEventListener('click', (e) => { if (e.target === box) close(); });

  const render = () => {
    const all = cards(), groups = ['All', ...new Set(all.map((c) => c.group))];
    tabs.innerHTML = groups.map((g) => `<button role="tab" class="chip2${g === tab ? ' on' : ''}" aria-selected="${g === tab}" data-g="${esc(g)}">${esc(g)} <span>${g === 'All' ? all.length : all.filter((c) => c.group === g).length}</span></button>`).join('');
    const terms = q.value.trim().toLowerCase().split(/[\s-]+/).filter(Boolean);
    const hay = (c) => `${c.name} ${c.group} ${c.sub || ''} ${c.id}`.toLowerCase().replace(/[-_:]/g, ' ');
    const shown = all.filter((c) => (tab === 'All' || c.group === tab) && terms.every((t) => hay(c).includes(t)));
    grid.innerHTML = shown.length ? shown.map((c, i) => `
      <button class="pk-card${c.id === currentId ? ' on' : ''}" data-i="${i}">
        <span class="pk-strip n${c.thumbs.length}">${c.thumbs.map((t) => `<span><img src="${esc(t)}" alt="" loading="lazy"></span>`).join('')}</span>
        <span class="pk-name">${esc(c.name)}</span>
        <span class="pk-meta">${esc(tab === 'All' ? `${c.group} · ${c.meta}` : c.meta)}</span>
      </button>`).join('') : '<p class="note">No models match.</p>';
    grid.querySelectorAll('.pk-card').forEach((b) => { b.onclick = () => pick(shown[+b.dataset.i]); });
  };
  tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { tab = b.dataset.g; render(); grid.scrollTop = 0; } });
  q.addEventListener('input', render);

  const pick = async (c) => {
    status.textContent = `Opening ${c.name}…`;
    try {
      if (c.kind === 'sample') onPick({ kind: 'sample', id: c.id, name: c.name, sample: c.id });
      else if (c.kind === 'library') onPick({ kind: 'library', id: c.id, name: c.name, ...(await libraryRaws(c.m)) });
      else onPick({ kind: 'pose', id: c.id, name: c.name, pose: c.p.pose, ...(await poseRaws(c.p)) });
      close();
    } catch (e) { status.textContent = `Could not open ${c.name}: ${e.message}`; }
  };
  box.querySelector('.pk-files').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    const raws = {}, seen = [];
    for (const f of files) {
      const n = f.name.toLowerCase().replace(/\.[^.]+$/, ''), key = ['front', 'back', 'side', 'left', 'right', 'top', 'bottom'].find((k) => n === k || n.endsWith('-' + k) || n.endsWith('_' + k));
      if (!key) continue;
      const url = URL.createObjectURL(f); const raw = rasterize(await decode(url), 4096, false); URL.revokeObjectURL(url);
      seen.push(key);
      if (key === 'side') { raws.right = { raw, name: f.name }; if (!files.some((g) => /(^|[-_])left\./i.test(g.name))) raws.left = { raw: flipRaw(raw, 'h'), name: f.name }; }
      else if (key === 'bottom') raws.bottom = { raw: flipRaw(raw, 'v'), name: f.name };
      else raws[key] = { raw, name: f.name };
    }
    if (!seen.length) { status.textContent = 'None of those files is named front, back, side, left, right, top or bottom.'; return; }
    const count = raws.right && raws.left && raws.bottom ? 6 : raws.bottom ? 5 : raws.top ? 4 : raws.left || raws.right ? 3 : raws.back ? 2 : 1;
    if (raws.right && !raws.left) raws.left = { raw: flipRaw(raws.right.raw, 'h'), name: raws.right.name };
    onPick({ kind: 'files', id: 'files', name: files[0].name.replace(/[-_]?(front|back|side|left|right|top|bottom)?\.[^.]+$/i, '') || 'Your views', raws, count });
    close();
  };
  render(); q.focus();
  if (!lib) {
    status.textContent = 'Loading the model library…';
    ensureLoaded((got) => { status.textContent = `Loading the model library… ${Math.round(got / 1024)} KB of about 1,200 KB`; })
      .then(() => { status.textContent = ''; render(); })
      .catch(() => { status.textContent = 'The model library could not be loaded; the Pixel Sculpt samples still work.'; });
  }
}
