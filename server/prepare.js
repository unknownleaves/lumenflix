'use strict';
// Phone-ready copies. Some films are too heavy to convert while you watch (4K, HEVC 10-bit, old formats like
// DivX/Xvid AVI), especially on the processor. Lumenflix makes a 1080p H.264 copy of each of those in the background,
// once, at the lowest priority, and phones, browsers and the remote link then play that copy like any ordinary
// video: no converting while you watch, and about a quarter of the data of a 4K original.
//
// - Automatic (Settings › Playback) for files that need it, or per title by an admin ("Prepare for phones").
// - One copy at a time; it pauses whenever someone is watching a live conversion, so playback always comes first.
// - Copies live in the data folder (cache/ready). A copy is dropped when its original changes or disappears,
//   and automatic copies stop when the space limit is reached.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);

class Prepare {
  constructor(store, lib, log, active) {
    this.store = store; this.lib = lib; this.log = log; this.active = active;
    this.dir = path.join(store.dir, 'cache', 'ready');
    fs.mkdirSync(this.dir, { recursive: true });
    if (!store.get('ready')) store.set('ready', {});
    this.q = []; this.job = null; this.paused = false;
    // Playback first: hold the copy while anyone watches a live conversion.
    setInterval(() => this.yieldToViewers(), 5000).unref();
  }
  get s() { return this.store.get('settings'); }
  get map() { return this.store.get('ready'); }
  key(it) { return it.file.key + '|' + it.file.mtime; }
  out(it) { return path.join(this.dir, hash(this.key(it)) + '.mp4'); }
  limitBytes() { return Math.max(10, +this.s.prepareMaxGB || 500) * 1e9; }
  usedBytes() { return Object.values(this.map).reduce((n, r) => n + (r.size || 0), 0); }

  // Which files are worth a copy: bigger than 1080p, more than 8-bit colour, or a picture format phones can't play.
  needs(it) {
    const v = it.probe?.v; if (!it.file || !v || it.live) return false;
    return v.w > 1920 || (v.bits || 8) > 8 || !['h264', 'hevc'].includes(v.codec);
  }
  ready(it) {
    if (!it?.file) return null;
    const r = this.map[this.key(it)];
    return r && r.state === 'ready' && fs.existsSync(this.out(it)) ? r : null;
  }
  status(it) {
    if (!it?.file) return null;
    const r = this.map[this.key(it)];
    if (this.job?.id === it.id) return { state: this.paused ? 'paused' : 'working', pct: this.job.pct };
    if (this.q.includes(it.id)) return { state: 'queued' };
    if (r?.state === 'ready' && fs.existsSync(this.out(it))) return { state: 'ready', size: r.size, w: r.w };
    if (r?.state === 'failed') return { state: 'failed', error: r.error };
    return { state: this.needs(it) ? 'suggested' : 'none' };
  }

  // After every scan: forget copies whose original changed or went away; queue what automatic mode wants.
  afterScan() {
    const live = new Set();
    for (const it of this.lib.items.values()) if (it.file) live.add(this.key(it));
    let changed = false;
    for (const k of Object.keys(this.map)) {
      if (live.has(k)) continue;
      try { fs.unlinkSync(path.join(this.dir, hash(k) + '.mp4')); } catch {}
      delete this.map[k]; changed = true;
    }
    // stray files (a copy interrupted by a restart)
    const keep = new Set(Object.keys(this.map).map((k) => hash(k) + '.mp4'));
    for (const f of fs.readdirSync(this.dir)) if (!keep.has(f)) try { fs.unlinkSync(path.join(this.dir, f)); } catch {}
    if (changed) this.store.save('ready');
    if (this.s.prepareAuto && this.lib.hasFfmpeg) {
      const want = [...this.lib.items.values()].filter((it) => (it.type === 'movie' || it.type === 'episode' || it.type === 'video') && this.needs(it) && !this.map[this.key(it)]);
      want.sort((a, b) => (b.added || 0) - (a.added || 0));     // newest first
      for (const it of want) this.enqueue(it.id, false);
    }
    this.pump();
  }
  enqueue(id, first) {
    if (this.job?.id === id || this.q.includes(id)) return;
    if (first) this.q.unshift(id); else this.q.push(id);
    this.pump();
  }
  remove(it) {
    if (this.job?.id === it.id) { this.job.cancel = true; try { this.job.proc.kill('SIGKILL'); } catch {} }
    this.q = this.q.filter((x) => x !== it.id);
    try { fs.unlinkSync(this.out(it)); } catch {}
    delete this.map[this.key(it)]; this.store.save('ready');
  }

  yieldToViewers() {
    if (!this.job?.proc) return;
    const watching = [...this.active.convert.values()].some((c) => c.full || c.live);
    if (watching && !this.paused) { try { this.job.proc.kill('SIGSTOP'); this.paused = true; } catch {} }
    else if (!watching && this.paused) { try { this.job.proc.kill('SIGCONT'); this.paused = false; } catch {} }
  }

  async pump() {
    if (this.job || !this.q.length || !this.lib.hasFfmpeg) return;
    const id = this.q.shift(); const it = this.lib.get(id);
    if (!it?.file || this.ready(it)) return this.pump();
    const manual = this.map[this.key(it)]?.state === 'asked';
    if (!manual && this.usedBytes() + (it.file.size || 0) / 4 > this.limitBytes()) { this.log('phone-ready copies: space limit reached, skipping', it.title); return this.pump(); }
    this.job = { id, pct: 0, proc: null, cancel: false };
    const out = this.out(it), part = out + '.part';
    const t0 = Date.now();
    try {
      await this.encode(it, part);
      if (this.job.cancel) throw new Error('cancelled');
      fs.renameSync(part, out);
      const v = it.probe?.v || {};
      const w = Math.min(1920, v.w || 1920);
      this.map[this.key(it)] = { state: 'ready', size: fs.statSync(out).size, w, at: Date.now() };
      this.log(`phone-ready copy made: ${it.title} (${Math.round((Date.now() - t0) / 60000)} min)`);
    } catch (e) {
      try { fs.unlinkSync(part); } catch {}
      if (!this.job.cancel) { this.map[this.key(it)] = { state: 'failed', error: String(e.message).slice(0, 200), at: Date.now() }; this.log('phone-ready copy failed:', it.title, e.message); }
    }
    this.store.save('ready');
    this.job = null; this.paused = false;
    setTimeout(() => this.pump(), 2000);
  }

  args(it, part, engine) {
    const v = it.probe?.v || {}, a = it.probe?.a?.[0];
    const w = Math.min(1920, v.w || 1920), h = v.w && v.h ? Math.round(w * v.h / v.w / 2) * 2 : 0;
    const args = ['-hide_banner', '-v', 'error', '-nostats', '-progress', 'pipe:1'];
    const hw = engine && this.lib.hw;
    const rkDec = hw?.type === 'rkmpp' && hw.dec && ['h264', 'hevc', 'vp9', 'av1', 'vp8'].includes(v.codec) && h;
    if (rkDec) args.push(...hw.dec.dec);
    if (hw?.type === 'vaapi' && h) args.push('-hwaccel', 'vaapi', '-hwaccel_device', hw.dev, '-hwaccel_output_format', 'vaapi');
    args.push('-fflags', '+genpts+discardcorrupt', '-i', it.file.path, '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-map_metadata', '-1');
    // about 5 Mbit/s: full HD on a phone or TV, and light enough for the remote link
    const rate = ['-b:v', '5000k', '-maxrate', '7000k', '-bufsize', '12000k'];
    if (hw?.type === 'rkmpp' && h) args.push('-vf', rkDec ? `scale_rkrga=w=${w}:h=${h}:format=nv12${hw.dec.afbc ? ':afbc=1' : ''}` : `scale=${w}:${h},format=nv12`, ...hw.enc, ...rate, '-g', '48', '-profile:v', 'high');
    else if (hw?.type === 'vaapi' && h) args.push('-vf', `scale_vaapi=w=${w}:h=${h}:format=nv12`, '-c:v', 'h264_vaapi', ...rate, '-g', '48');
    else args.push('-vf', `scale='min(${w},iw)':-2,format=yuv420p`, '-c:v', 'libx264', '-preset', 'faster', '-crf', '21', ...rate.slice(2), '-profile:v', 'high', '-g', '48', '-threads', '0');
    if (a?.codec === 'aac' && (a.ch || 2) <= 2) args.push('-c:a', 'copy');
    else if ((a?.ch || 2) > 2) args.push('-af', 'aresample=clev=1.0:slev=0.7:lfe_mix_level=0.35:rematrix_maxval=1.0,aformat=channel_layouts=stereo', '-c:a', 'aac', '-b:a', '192k');
    else args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
    args.push('-movflags', '+faststart', '-f', 'mp4', '-y', part);      // faststart: plays and jumps at once, also over the remote link
    return args;
  }

  encode(it, part) {
    const run = (engine) => new Promise((resolve, reject) => {
      const dur = it.probe?.dur || 0;
      const p = spawn('ionice', ['-c3', 'nice', '-n', '19', 'ffmpeg', ...this.args(it, part, engine)], { stdio: ['ignore', 'pipe', 'pipe'] });
      this.job.proc = p; let err = '', buf = '';
      p.stdout.on('data', (d) => {
        buf += d; const lines = buf.split('\n'); buf = lines.pop();
        for (const l of lines) { const m = l.match(/^out_time_us=(\d+)/); if (m && dur) this.job.pct = Math.min(99, Math.floor(+m[1] / 1e6 / dur * 100)); }
      });
      p.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
      p.on('error', reject);
      p.on('close', (c) => (c === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || (c === null ? 'stopped' : 'ffmpeg exit ' + c)))));
    });
    // The video engine first (fast); if it can't read this file, the processor.
    return this.lib.hw ? run(true).catch((e) => { if (this.job.cancel) throw e; this.log('phone-ready copy: video engine failed, using the processor:', e.message); return run(false); }) : run(false);
  }
}
module.exports = { Prepare };
