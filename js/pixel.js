// Pixel view: render the model as crisp pixel art.
//  - low-resolution target, nearest-neighbour upscale, no MSAA, no mipmaps
//  - orthographic camera snapped to the world pixel grid, with the leftover sub-pixel offset applied when the
//    image is upscaled, so panning and zooming glide while pixels stay put (UPixelator's method)
//  - optional 3-tier toon lighting (MeshToonMaterial with a 3-step nearest gradient)
//  - binary 1-pixel silhouette outline, plus depth/normal inner edges adapted from three.js
//    RenderPixelatedPass (MIT, examples/jsm/postprocessing/RenderPixelatedPass.js)
//  - colour steps, Bayer dithering and 8/16-colour palettes from bukkbeek/GodotPixelRenderer (MIT; Lospec palettes)
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export const PALETTES = {"SLSO8":["#0d2b45","#203c56","#544e68","#8d697a","#d08159","#ffaa5e","#ffd4a3","#ffecd6"],"Nyx8":["#08141e","#0f2a3f","#20394f","#f6d6bd","#c3a38a","#997577","#816271","#4e495f"],"Borkfest":["#dfd785","#ebc275","#f39949","#ff7831","#ca5a2e","#963c3c","#3a2802","#202215"],"Pollen8":["#73464c","#ab5675","#ee6a7c","#ffa7a5","#ffe07e","#ffe7d6","#72dcbb","#34acba"],"Dreamscape8":["#c9cca1","#caa05a","#ae6a47","#8b4049","#543344","#515262","#63787d","#8ea091"],"FunkyFuture 8":["#2b0f54","#ab1f65","#ff4f69","#fff7f8","#ff8142","#ffda45","#3368dc","#49e7ec"],"retrocal-8":["#6eb8a8","#2a584f","#74a33f","#fcffc0","#c6505a","#2f142f","#774448","#ee9c5d"],"CHOCOMILK-8":["#2e0d05","#5d3829","#7f5224","#cd8e51","#eed29e","#fff7e3","#c7a394","#c67b5d"],"Rust Gold 8":["#20140c","#4f2f1a","#8b4521","#b85c26","#de8a33","#ffb847","#ffde8c","#fff2cc"],"Berry Nebula":["#110616","#2f113a","#592266","#903a90","#c85da5","#ee90c8","#ffc8ee","#ffeefc"],"Citrink":["#162518","#39592d","#74a54d","#bbe277","#f2f9b0","#ffca90","#ff90a6","#e25d90"],"Gothic Bit":["#0c060c","#1e111e","#3a223a","#5d3a5d","#905d90","#c890c8","#eec8ee","#f9eef9"],"CL8UDS":["#222f44","#3a5177","#5d7caf","#90afde","#c8def9","#eef2ff","#fff9ee","#ffeec8"],"Paper 8":["#181411","#3a322b","#66594e","#99887a","#c8b8aa","#eae0d6","#f9f2eb","#fffcf9"],"Seafoam":["#061618","#112f33","#225159","#3a7c88","#5dafbb","#90dee2","#c8f9f9","#eeffff"],"Ammo-8":["#11160c","#26331e","#445933","#66884d","#90bb6f","#bbe299","#def9c8","#f2ffea"],"PICO-8":["#000000","#1d2b53","#7e2553","#008751","#ab5236","#5f574f","#c2c3c7","#fff1e8","#ff004d","#ffa300","#ffec27","#00e436","#29adff","#83769c","#ff77a8","#ffccaa"]};

const hex3 = (h) => new THREE.Vector3(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);

const COMPOSITE = /* glsl */`
  uniform sampler2D tDiffuse; uniform sampler2D tDepth; uniform sampler2D tNormal;
  uniform vec4 resolution; uniform float normalEdge; uniform float depthEdge;
  uniform int outline; uniform vec3 outlineColor; // sRGB
  uniform vec3 pal[16]; uniform int palN; uniform float steps; uniform float dither;
  varying vec2 vUv;
  float D(int x, int y) { return texture2D(tDepth, vUv + vec2(x, y) * resolution.zw).r; }
  vec3 N(int x, int y) { return texture2D(tNormal, vUv + vec2(x, y) * resolution.zw).rgb * 2.0 - 1.0; }
  float depthEdgeI(float d) {
    float diff = clamp(D(1,0) - d, 0., 1.) + clamp(D(-1,0) - d, 0., 1.) + clamp(D(0,1) - d, 0., 1.) + clamp(D(0,-1) - d, 0., 1.);
    return floor(smoothstep(0.01, 0.02, diff) * 2.) / 2.;
  }
  float nEdge(int x, int y, float d, vec3 n) {
    float dd = D(x, y) - d; vec3 nn = N(x, y);
    float ni = clamp(smoothstep(-.01, .01, dot(n - nn, vec3(1.))), 0., 1.);
    float di = clamp(sign(dd * .25 + .0025), 0., 1.);
    return (1.0 - dot(n, nn)) * di * ni;
  }
  float bayer(vec2 p) {
    int x = int(mod(p.x, 4.)), y = int(mod(p.y, 4.)), i = y * 4 + x;
    float v = 0.;
    if (i==0) v=0.; else if (i==1) v=8.; else if (i==2) v=2.; else if (i==3) v=10.; else if (i==4) v=12.; else if (i==5) v=4.; else if (i==6) v=14.; else if (i==7) v=6.;
    else if (i==8) v=3.; else if (i==9) v=11.; else if (i==10) v=1.; else if (i==11) v=9.; else if (i==12) v=15.; else if (i==13) v=7.; else if (i==14) v=13.; else v=5.;
    return v / 15. - 0.5;
  }
  void main() {
    float d = D(0, 0);
    bool solid = d < 0.99999;
    if (!solid) {
      if (outline > 0 && (D(1,0) < 0.99999 || D(-1,0) < 0.99999 || D(0,1) < 0.99999 || D(0,-1) < 0.99999)) gl_FragColor = vec4(outlineColor, 1.);
      else gl_FragColor = vec4(0.);
      return;
    }
    vec3 lin = max(texture2D(tDiffuse, vUv).rgb, 0.);
    vec3 c = mix(lin * 12.92, 1.055 * pow(lin, vec3(1. / 2.4)) - 0.055, step(0.0031308, lin)); // work in sRGB, like the art
    if (outline > 1) {
      vec3 n = N(0, 0);
      float dei = depthEdgeI(d);
      float nei = step(0.1, nEdge(0,-1,d,n) + nEdge(0,1,d,n) + nEdge(-1,0,d,n) + nEdge(1,0,d,n));
      c *= dei > 0. ? (1.0 - depthEdge * dei) : (1.0 + normalEdge * nei);
    }
    if (dither > 0.) c += bayer(gl_FragCoord.xy) * dither * (steps > 1. ? 1. / (steps - 1.) : 0.18);
    if (steps > 1.) c = floor(clamp(c, 0., 1.) * (steps - 1.) + 0.5) / (steps - 1.);
    if (palN > 0) {
      vec3 best = pal[0]; float bd = 1e9;
      for (int i = 0; i < 16; i++) { if (i >= palN) break; vec3 e = c - pal[i]; float dd = dot(e, e * vec3(0.3, 0.59, 0.11)); if (dd < bd) { bd = dd; best = pal[i]; } }
      c = best;
    }
    gl_FragColor = vec4(c, 1.);
  }`;
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// Upscale to the screen: nearest sampling, shifted by the sub-pixel remainder of the snapped camera.
const BLIT = /* glsl */`
  uniform sampler2D tImage; uniform vec2 rtSize; uniform vec2 view; uniform vec2 offset; uniform vec3 bg; varying vec2 vUv; // all sRGB
  void main() {
    vec2 l = (vUv - 0.5) * view + rtSize * 0.5 + offset;
    vec4 c = texture2D(tImage, (floor(l) + 0.5) / rtSize);
    gl_FragColor = vec4(mix(bg, c.rgb, c.a), 1.);
  }`;

const nearestRT = (depth) => {
  const rt = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, type: THREE.HalfFloatType });
  if (depth) rt.depthTexture = new THREE.DepthTexture(1, 1);
  return rt;
};

export class PixelView {
  constructor(renderer) {
    this.r = renderer;
    this.color = nearestRT(true); this.normal = nearestRT(true); this.out = nearestRT(false);
    this.normalMat = new THREE.MeshNormalMaterial();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
    this.comp = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, tNormal: { value: null }, resolution: { value: new THREE.Vector4() },
        normalEdge: { value: 0.3 }, depthEdge: { value: 0.4 }, outline: { value: 1 }, outlineColor: { value: hex3('#120d1f') },
        pal: { value: Array.from({ length: 16 }, () => new THREE.Vector3()) }, palN: { value: 0 }, steps: { value: 0 }, dither: { value: 0 } },
      vertexShader: VERT, fragmentShader: COMPOSITE, transparent: true,
    }));
    this.blit = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tImage: { value: this.out.texture }, rtSize: { value: new THREE.Vector2() }, view: { value: new THREE.Vector2() }, offset: { value: new THREE.Vector2() }, bg: { value: new THREE.Vector3() } },
      vertexShader: VERT, fragmentShader: BLIT,
    }));
    const g = new THREE.DataTexture(new Uint8Array([125, 200, 255]), 3, 1, THREE.RedFormat);
    g.minFilter = g.magFilter = THREE.NearestFilter; g.needsUpdate = true;
    this.gradient = g;
    this.toonCache = new WeakMap();
    this.o = {};
  }

  /** o: { pixel, outline: 0 none | 1 silhouette | 2 + inner edges, outlineColor, toon, palette, steps, dither } */
  set(o) {
    this.o = o; const u = this.comp.material.uniforms;
    u.outline.value = o.outline; u.outlineColor.value.copy(hex3(o.outlineColor || '#120d1f'));
    const pal = o.palette && PALETTES[o.palette];
    u.palN.value = pal ? pal.length : 0;
    if (pal) pal.forEach((h, i) => u.pal.value[i].copy(hex3(h)));
    u.steps.value = o.steps || 0; u.dither.value = o.dither || 0;
  }

  _toon(mat) {
    let t = this.toonCache.get(mat);
    if (!t) { t = new THREE.MeshToonMaterial({ vertexColors: mat.vertexColors, map: mat.map, gradientMap: this.gradient }); this.toonCache.set(mat, t); }
    return t;
  }

  /** Render the root's meshes at w x h into this.out (pixel art, alpha = model + outline). */
  _renderLow(scene, hide, w, h) {
    const r = this.r;
    for (const rt of [this.color, this.normal, this.out]) if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    const vis = hide.map((o) => o.visible); hide.forEach((o) => { o.visible = false; });
    const bgOld = scene.background; scene.background = null;
    const swapped = [];
    if (this.o.toon) scene.traverse((m) => { if (m.isMesh && m.visible && m.material && !m.material.isShadowMaterial) { swapped.push([m, m.material]); m.material = this._toon(m.material); } });
    const clear = r.getClearAlpha(); const cc = r.getClearColor(new THREE.Color());
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.color); r.clear(); r.render(scene, this.cam);
    if (this.o.outline > 1) { scene.overrideMaterial = this.normalMat; r.setRenderTarget(this.normal); r.clear(); r.render(scene, this.cam); scene.overrideMaterial = null; }
    for (const [m, mat] of swapped) m.material = mat;
    const u = this.comp.material.uniforms;
    u.tDiffuse.value = this.color.texture; u.tDepth.value = this.color.depthTexture; u.tNormal.value = this.normal.texture;
    u.resolution.value.set(w, h, 1 / w, 1 / h);
    r.setRenderTarget(this.out); r.clear(); this.comp.render(r);
    r.setRenderTarget(null); r.setClearColor(cc, clear);
    scene.background = bgOld; hide.forEach((o, i) => { o.visible = vis[i]; });
  }

  /** Live view: follows the perspective orbit camera; px = screen pixels per art pixel. */
  render(scene, persp, sphere, hide, bgHex) {
    const r = this.r, size = r.getDrawingBufferSize(new THREE.Vector2());
    const px = Math.max(1, Math.round(this.o.pixel * r.getPixelRatio()));
    const w = Math.ceil(size.x / px) + 2, h = Math.ceil(size.y / px) + 2;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(persp.quaternion);
    const dist = Math.max(1e-3, sphere.center.clone().sub(persp.position).dot(fwd)), halfH = dist * Math.tan((persp.fov * Math.PI) / 360);
    const wp = (2 * halfH) / (size.y / px); // world size of one art pixel
    const c = this.cam;
    c.left = (-w * wp) / 2; c.right = (w * wp) / 2; c.top = (h * wp) / 2; c.bottom = (-h * wp) / 2;
    c.near = dist - sphere.radius * 1.3; c.far = dist + sphere.radius * 1.3; c.quaternion.copy(persp.quaternion);
    // snap the camera to the art-pixel grid in its own image plane; keep the remainder for the upscale
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(c.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(c.quaternion);
    const pr = persp.position.dot(right) / wp, pu = persp.position.dot(up) / wp, sr = Math.round(pr), su = Math.round(pu);
    c.position.copy(persp.position).addScaledVector(right, (sr - pr) * wp).addScaledVector(up, (su - pu) * wp);
    c.updateProjectionMatrix(); c.updateMatrixWorld();
    this._renderLow(scene, hide, w, h);
    const b = this.blit.material.uniforms;
    b.rtSize.value.set(w, h); b.view.value.set(size.x / px, size.y / px); b.offset.value.set(pr - sr, pu - su); b.bg.value.copy(hex3(bgHex));
    r.setRenderTarget(null); this.blit.render(r);
  }

  /** One sprite: orthographic, camera at yaw/elevation (degrees), model fitted by its bounding sphere. Returns ImageData. */
  sprite(scene, hide, sphere, yawDeg, elevDeg, W, H) {
    const c = this.cam, rad = sphere.radius * 1.04, yaw = (yawDeg * Math.PI) / 180, el = (elevDeg * Math.PI) / 180;
    const half = rad, aspect = W / H;
    c.left = -half * aspect; c.right = half * aspect; c.top = half; c.bottom = -half; c.near = rad * 1.7; c.far = rad * 4.3;
    c.position.set(Math.sin(yaw) * Math.cos(el), Math.sin(el), Math.cos(yaw) * Math.cos(el)).multiplyScalar(rad * 3).add(sphere.center);
    c.up.set(0, 1, 0); c.lookAt(sphere.center); c.updateProjectionMatrix(); c.updateMatrixWorld();
    this._renderLow(scene, hide, W, H);
    const buf = new Uint16Array(W * H * 4); // half floats
    this.r.readRenderTargetPixels(this.out, 0, 0, W, H, buf);
    const img = new ImageData(W, H), f = THREE.DataUtils.fromHalfFloat;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const s = ((H - 1 - y) * W + x) * 4, d = (y * W + x) * 4, a = f(buf[s + 3]);
      for (let k = 0; k < 3; k++) img.data[d + k] = Math.round(255 * Math.max(0, Math.min(1, f(buf[s + k])))); // already sRGB
      img.data[d + 3] = a > 0.5 ? 255 : 0;
    }
    return img;
  }
}
