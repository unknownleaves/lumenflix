// Lumenflix ⇄ Lumen VR Player bridge.
// Draws a <video> through Lumen VR Player's WebGL renderer so it can be zoomed, viewed in 3D or VR,
// looked around (drag, wheel, pinch, phone motion) and played in a headset (WebXR).
// The zoom / look-around / gyro / pinch logic is ported from lumen-vr-player src/app.js (MIT).
// Loaded only when a video needs it, so ordinary playback stays as light as before.
import { Renderer } from './gl.js';
import { XRPlayer } from './xr.js';
import { perspective, multiply, invert, rotX, rotY } from './math.js';
import { detectFormat, eyeAspect } from './detect.js';
export { detectFormat, XRPlayer };

const MODE = { flat: 0, equi360: 1, equi180: 2, fisheye180: 3 };
const STEREO = { mono: 0, sbs: 1, tb: 2 };
const ZOOM_MAX = 8;

export const FORMATS = [
  { label: '2D', projection: 'flat', stereo: 'mono' },
  { label: '3D side-by-side', projection: 'flat', stereo: 'sbs' },
  { label: '3D top-bottom', projection: 'flat', stereo: 'tb' },
  { label: '360°', projection: 'equi360', stereo: 'mono' },
  { label: '360° 3D top-bottom', projection: 'equi360', stereo: 'tb' },
  { label: '360° 3D side-by-side', projection: 'equi360', stereo: 'sbs' },
  { label: '180° 3D side-by-side', projection: 'equi180', stereo: 'sbs' },
  { label: '180° 3D top-bottom', projection: 'equi180', stereo: 'tb' },
  { label: '180° (not 3D)', projection: 'equi180', stereo: 'mono' },
  { label: 'Fisheye 180° 3D side-by-side', projection: 'fisheye180', stereo: 'sbs' }
];
export const formatLabel = (f) => (FORMATS.find((x) => x.projection === f.projection && x.stereo === f.stereo) || FORMATS[0]).label;

// Phone motion → rotation (ported from lumen-vr-player)
function quatFromDevice(alpha, beta, gamma, orient) {
  const d = Math.PI / 180;
  const x = beta * d, y = alpha * d, z = -gamma * d;
  const c1 = Math.cos(x / 2), c2 = Math.cos(y / 2), c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2), s2 = Math.sin(y / 2), s3 = Math.sin(z / 2);
  let q = [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3];
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  q = mul(q, [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]);
  const o = -orient * d / 2;
  return mul(q, [0, 0, Math.sin(o), Math.cos(o)]);
}
function quatToMat([x, y, z, w]) {
  const m = new Float32Array(16);
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y + z * w); m[2] = 2 * (x * z - y * w);
  m[4] = 2 * (x * y - z * w); m[5] = 1 - 2 * (x * x + z * z); m[6] = 2 * (y * z + x * w);
  m[8] = 2 * (x * z + y * w); m[9] = 2 * (y * z - x * w); m[10] = 1 - 2 * (x * x + y * y);
  m[15] = 1;
  return m;
}

export class VRView {
  /**
   * host:  element the canvas is placed in (the player)
   * video: the playing <video>
   * hooks: { onTap(pointerType), onZoom(percent), togglePlay(), onXREnd() }
   */
  constructor(host, video, hooks = {}) {
    this.host = host; this.video = video; this.hooks = hooks;
    const c = this.canvas = document.createElement('canvas');
    c.className = 'vrcanvas';
    c.setAttribute('aria-label', 'Video picture. Drag to move around, scroll or pinch to zoom.');
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab;background:#000';
    video.after(c);
    this.r = new Renderer(c);
    this.F = { projection: 'flat', stereo: 'mono', swap: false };
    this.output = 'left';           // how 3D shows on a normal screen: 'left' (one eye, 2D) | 'anaglyph' (red/cyan)
    this.enhance = false;           // GPU upscale + sharpen (runs on this device, not the server)
    this.fov = 90; this.yaw = 0; this.pitch = 0;
    this.zoom = 1; this.zu = 0.5; this.zv = 0.5;
    this.gyro = true; this.gyroQ = null; this.gyroYaw0 = null;
    this.dirty = true; this.newFrame = true; this.lastScale = 0;
    this.off = [];
    this.xr = new XRPlayer(this.r, {
      frame: () => this.process(true),
      getView: () => this.viewParams(true),
      onSelect: () => hooks.togglePlay?.(),
      onEnd: () => hooks.onXREnd?.()
    });
    this.armFrames();
    this.listen(video, 'loadeddata', () => { this.newFrame = true; this.armFrames(); });
    this.listen(video, 'seeked', () => { this.newFrame = true; });
    this.bindInput();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }
  listen(el, ev, fn, opt) { el.addEventListener(ev, fn, opt); this.off.push(() => el.removeEventListener(ev, fn, opt)); }

  // ---- frames ----
  armFrames() {
    const v = this.video;
    if (!('requestVideoFrameCallback' in v)) return;
    if (this.rvfc != null) try { v.cancelVideoFrameCallback(this.rvfc); } catch {}
    const cb = () => { this.newFrame = true; this.rvfc = v.requestVideoFrameCallback(cb); };
    this.rvfc = v.requestVideoFrameCallback(cb);
  }
  autoScale(inXR) {
    const v = this.video, vw = v.videoWidth, vh = v.videoHeight; if (!vw) return 1;
    const eyeW = this.F.stereo === 'sbs' ? vw / 2 : vw, eyeH = this.F.stereo === 'tb' ? vh / 2 : vh;
    let r;
    if (inXR) r = 2;
    else if (this.F.projection === 'flat') r = this.flatRect()[2] / eyeW;
    else r = (this.canvas.height / (this.fov * Math.PI / 180)) / (eyeH / Math.PI);
    return Math.min(this.F.projection === 'flat' ? 4 : 3, Math.max(1, Math.round(r * 4) / 4));
  }
  process(inXR) {
    const v = this.video;
    if (this.newFrame || (!('requestVideoFrameCallback' in v) && !v.paused)) {
      if (this.r.uploadVideo(v)) this.dirty = true;
      this.newFrame = false;
    }
    const scale = this.enhance ? this.autoScale(inXR) : 1;
    if (scale !== this.lastScale) { this.lastScale = scale; this.dirty = true; }
    if (!this.dirty) return;
    this.dirty = false;
    this.r.process({ useAI: false, enhance: this.enhance, scale, sharpness: 0.5 });
  }

  // ---- 2D zoom & pan (ported) ----
  fitRect() {
    const cw = this.canvas.width, ch = this.canvas.height;
    const a = eyeAspect(this.video.videoWidth, this.video.videoHeight, this.F.stereo);
    let w = cw, h = cw / a; if (h > ch) { h = ch; w = ch * a; }
    return [w, h];
  }
  flatRect() {
    const cw = this.canvas.width, ch = this.canvas.height;
    const [bw, bh] = this.fitRect(); const w = bw * this.zoom, h = bh * this.zoom;
    let x = cw / 2 - this.zu * w, y = ch / 2 - this.zv * h;
    x = w <= cw ? (cw - w) / 2 : Math.min(0, Math.max(cw - w, x));
    y = h <= ch ? (ch - h) / 2 : Math.min(0, Math.max(ch - h, y));
    return [Math.round(x), Math.round(y), Math.round(w), Math.round(h)];
  }
  setRectPos(x, y, w, h) {
    this.zu = (this.canvas.width / 2 - x) / w; this.zv = (this.canvas.height / 2 - y) / h;
    const [cx, cy] = this.flatRect();
    this.zu = (this.canvas.width / 2 - cx) / w; this.zv = (this.canvas.height / 2 - cy) / h;
  }
  zoomAt(factor, px = this.canvas.clientWidth / 2, py = this.canvas.clientHeight / 2) {
    if (this.F.projection !== 'flat') { this.setFov(this.fov / factor); return; }
    if (!this.video.videoWidth) return;
    const r = this.canvas.getBoundingClientRect(); px -= r.left; py -= r.top;
    const dpr = this.canvas.width / this.canvas.clientWidth;
    const mx = px * dpr, my = this.canvas.height - py * dpr;
    const [x, y, w, h] = this.flatRect();
    const pu = (mx - x) / w, pv = (my - y) / h;
    const nz = Math.max(1, Math.min(ZOOM_MAX, this.zoom * factor));
    if (nz === this.zoom) return;
    this.zoom = nz;
    const [bw, bh] = this.fitRect(); const nw = bw * nz, nh = bh * nz;
    this.setRectPos(mx - pu * nw, my - pv * nh, nw, nh);
    if (this.zoom < 1.01) { this.zoom = 1; this.zu = 0.5; this.zv = 0.5; }
    this.hooks.onZoom?.(this.zoomPercent());
  }
  panBy(dx, dy) {
    if (this.zoom <= 1) return;
    const dpr = this.canvas.width / this.canvas.clientWidth;
    const [x, y, w, h] = this.flatRect();
    this.setRectPos(x + dx * dpr, y - dy * dpr, w, h);
  }
  resetZoom() { this.zoom = 1; this.zu = 0.5; this.zv = 0.5; this.setFov(90); this.hooks.onZoom?.(100); }
  zoomPercent() { return this.F.projection === 'flat' ? Math.round(this.zoom * 100) : Math.round(90 / this.fov * 100); }
  setFov(f) { this.fov = Math.round(Math.max(30, Math.min(120, f))); this.hooks.onZoom?.(this.zoomPercent()); }
  recenter() { this.yaw = 0; this.pitch = 0; this.gyroYaw0 = null; if (this.xr.active) this.xr.recenter(); }

  setFormat(f) { this.F = { projection: f.projection, stereo: f.stereo, swap: !!f.swap }; this.yaw = 0; this.pitch = 0; this.zoom = 1; this.zu = 0.5; this.zv = 0.5; this.dirty = true; this.hooks.onZoom?.(this.zoomPercent()); }
  get isVR() { return this.F.projection !== 'flat'; }

  viewParams(inXR) {
    const a = eyeAspect(this.video.videoWidth, this.video.videoHeight, this.F.stereo);
    const hw = 2.2;
    return { mode: this.F.projection === 'flat' ? (inXR ? 4 : 0) : MODE[this.F.projection], stereo: STEREO[this.F.stereo], swap: this.F.swap, screen: [hw, hw / a, 3.4], fisheyeFov: Math.PI };
  }

  // ---- phone motion ----
  async enableGyro() {
    try { if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false; } } catch { return false; }
    this.gyro = true; this.gyroYaw0 = null; return true;
  }
  gyroMatrix() {
    if (!this.gyroQ || !this.gyro || !this.isVR) return null;
    const m = quatToMat(this.gyroQ);
    if (this.gyroYaw0 === null) this.gyroYaw0 = Math.atan2(m[8], m[10]);
    return multiply(rotY(-this.gyroYaw0), m);
  }

  // ---- drawing ----
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(this.canvas.clientWidth * dpr), h = Math.round(this.canvas.clientHeight * dpr);
    if (w && h && (this.canvas.width !== w || this.canvas.height !== h)) { this.canvas.width = w; this.canvas.height = h; this.dirty = true; }
  }
  draw() {
    const cw = this.canvas.width, ch = this.canvas.height;
    const P = perspective(this.fov * Math.PI / 180, cw / ch);
    const R = this.gyroMatrix();
    const V = R ? invert(multiply(rotY(this.yaw), R)) : multiply(rotX(-this.pitch), rotY(-this.yaw));
    this.r.draw({ ...this.viewParams(false), viewport: [0, 0, cw, ch], eye: 0, anaglyph: this.output === 'anaglyph', invVP: invert(multiply(P, V)), flatRect: this.flatRect(), split: null });
  }
  loop() {
    this.raf = requestAnimationFrame(this.loop);
    if (this.xr.active) return;
    this.resize(); this.process(false); this.draw();
  }

  // ---- headset ----
  static async headsetSupported() { return window.isSecureContext && XRPlayer.supported(); }
  async enterHeadset() { await this.xr.enter(); }
  async exitHeadset() { await this.xr.exit(); }

  // ---- input (ported from lumen-vr-player: drag, wheel, two-finger pinch, tap) ----
  bindInput() {
    const c = this.canvas; const touches = new Map(); let pinch = null, pinched = false, drag = null;
    const pinchState = () => { const [a, b] = [...touches.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
    this.listen(c, 'pointerdown', (e) => {
      if (e.pointerType === 'touch') { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.size === 1) pinched = false; if (touches.size === 2) { pinch = pinchState(); pinched = true; } }
      try { c.setPointerCapture(e.pointerId); } catch {}
      drag = { x: e.clientX, y: e.clientY, moved: false };
      if (this.isVR || this.zoom > 1) c.style.cursor = 'grabbing';
    });
    this.listen(c, 'pointermove', (e) => {
      if (touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touches.size === 2 && pinch) { const now = pinchState(); const f = now.d / Math.max(1, pinch.d); this.zoomAt(f, now.x, now.y); if (!this.isVR) this.panBy(now.x - pinch.x, now.y - pinch.y); pinch = now; return; }
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!this.isVR) this.panBy(dx, dy);
      else { const k = (this.fov * Math.PI / 180) / c.clientHeight; this.yaw += dx * k; this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + dy * k)); }
      drag.x = e.clientX; drag.y = e.clientY;
    });
    const up = (e) => {
      touches.delete(e.pointerId); if (touches.size < 2) pinch = null;
      if (drag && !drag.moved && !pinched && e.type === 'pointerup') this.hooks.onTap?.(e.pointerType);
      drag = null; c.style.cursor = 'grab';
    };
    this.listen(c, 'pointerup', up); this.listen(c, 'pointercancel', up);
    this.listen(c, 'wheel', (e) => {
      e.preventDefault();
      if (!this.isVR) { const step = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; this.zoomAt(Math.exp(-step * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY); }
      else this.setFov(this.fov * Math.exp(e.deltaY * 0.001));
    }, { passive: false });
    this.listen(window, 'deviceorientation', (e) => {
      if (e.alpha == null) return;
      const orient = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
      this.gyroQ = quatFromDevice(e.alpha, e.beta, e.gamma, orient);
    });
  }

  destroy() {
    cancelAnimationFrame(this.raf);
    if (this.rvfc != null) try { this.video.cancelVideoFrameCallback(this.rvfc); } catch {}
    this.off.forEach((f) => f());
    if (this.xr.active) this.xr.exit().catch(() => {});
    try { this.r.gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    this.canvas.remove();
  }
}
