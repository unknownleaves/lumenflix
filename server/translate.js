'use strict';
// English subtitles for the foreign-language parts of a movie or episode, made on the NAS itself.
// Uses the lf-translate tool (whisper.cpp): it listens to the English soundtrack, finds stretches that are clearly
// another language, and translates only those. Nothing is sent anywhere; the speech model is downloaded once
// from Hugging Face and checked against its published fingerprint.
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');

// Multilingual whisper models (".en" models can't translate). SHA-1 values from whisper.cpp's models/README.md.
const MODELS = {
  tiny: { sha1: 'bd577a113a864445d4c299885e0cb97d4ba92b5f', mb: 75, label: 'Fastest (rougher)' },
  base: { sha1: '465707469ff3a37a2b9b8d8f89f2f99de7299dac', mb: 142, label: 'Balanced (recommended)' },
  small: { sha1: '55356645c2b361a969dfd0ef2c5a50d530afd8d5', mb: 466, label: 'Best (about 3× slower)' }
};
const MODEL_URL = (m) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${m}.bin`;
const MODEL_HOSTS = /(^|\.)huggingface\.co$|(^|\.)hf\.co$/i;   // the download may hop to Hugging Face's file servers
const ENGLISH = new Set(['eng', 'en', 'und', '']);

class Translator {
  constructor(store, lib, log, isBusy) {
    this.store = store; this.lib = lib; this.log = log; this.isBusy = isBusy || (() => false);
    this.dir = path.join(store.dir, 'subs-auto');
    this.modelDir = path.join(store.dir, 'models');
    fs.mkdirSync(this.dir, { recursive: true }); fs.mkdirSync(this.modelDir, { recursive: true });
    this.tool = ['/usr/local/bin/lf-translate', path.join(__dirname, '..', 'tools', 'lf-translate')].find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }) || null;
    this.queue = [];          // item ids waiting
    this.current = null;      // { id, title, pct, procs }
    this.download = null;     // { model, pct, error }
    this.paused = false;
    this.lastError = '';
    setInterval(() => this.tick(), 5000).unref();
  }

  cfg() { return this.store.get('settings').translate || { on: false, model: 'base', auto: false }; }
  db() { return this.store.get('translations'); }
  modelPath(m) { return path.join(this.modelDir, `ggml-${m}.bin`); }
  hasModel(m) { try { return fs.statSync(this.modelPath(m)).size > 1e6; } catch { return false; } }
  fileKey(it) { return `${it.file.key}|${Math.round(it.file.mtime)}`; }
  srtPath(it) { return path.join(this.dir, crypto.createHash('sha1').update(this.fileKey(it)).digest('hex').slice(0, 20) + '.srt'); }

  /** The generated subtitle file for an item, if there is one with lines in it. */
  subFor(it) {
    if (!it?.file) return null;
    const r = this.db()[this.fileKey(it)];
    return r && r.status === 'done' && r.lines > 0 && fs.existsSync(this.srtPath(it)) ? this.srtPath(it) : null;
  }
  statusFor(it) {
    if (!it?.file) return null;
    if (this.current?.id === it.id) return { status: 'running', pct: this.current.pct };
    if (this.queue.includes(it.id)) return { status: 'queued', ahead: this.queue.indexOf(it.id) };
    const r = this.db()[this.fileKey(it)];
    return r ? { status: r.status, lines: r.lines || 0, langs: r.langs || [], error: r.error || '' } : { status: 'none' };
  }

  /** Which soundtrack to listen to: the English one (or the first, if none is marked). Null = not an English film. */
  audioIndex(it) {
    const a = it.probe?.a || [];
    if (!a.length) return null;
    const i = a.findIndex((x) => ENGLISH.has(String(x.lang || '').toLowerCase()) && !x.ad);
    return i >= 0 ? i : null;
  }
  hasForcedEnglish(it) {
    const en = (s) => ENGLISH.has(String(s.lang || '').toLowerCase()) || /^english$/i.test(s.lang || '');
    return (it.subs || []).some((s) => s.forced && en(s)) || (it.probe?.s || []).some((s) => s.forced && s.text && en(s));
  }
  eligible(it) {
    return it?.file && ['movie', 'episode'].includes(it.type) && !it.private && it.probe && this.audioIndex(it) != null && !this.hasForcedEnglish(it);
  }

  enqueue(it, force = false) {
    if (!it?.file) return 'not a video';
    if (this.audioIndex(it) == null) return 'This video has no English soundtrack to check.';
    if (!force && this.hasForcedEnglish(it)) return 'This video already has English subtitles for its foreign-language parts.';
    if (this.current?.id === it.id || this.queue.includes(it.id)) return null;
    if (force) { delete this.db()[this.fileKey(it)]; this.store.save('translations'); }
    this.queue.push(it.id);
    return null;
  }
  enqueueAll() {
    let n = 0;
    for (const it of this.lib.all()) if (this.eligible(it) && !this.db()[this.fileKey(it)] && !this.queue.includes(it.id) && this.current?.id !== it.id) { this.queue.push(it.id); n++; }
    return n;
  }
  remove(it) {
    try { fs.unlinkSync(this.srtPath(it)); } catch {}
    delete this.db()[this.fileKey(it)]; this.store.save('translations');
    this.queue = this.queue.filter((x) => x !== it.id);
  }
  afterScan() { if (this.cfg().on && this.cfg().auto) this.enqueueAll(); }

  state() {
    const c = this.cfg();
    const all = Object.values(this.db());
    return {
      available: !!this.tool && !!this.lib.hasFfmpeg, on: !!c.on, auto: !!c.auto, model: c.model,
      models: Object.fromEntries(Object.entries(MODELS).map(([k, v]) => [k, { label: v.label, mb: v.mb, downloaded: this.hasModel(k) }])),
      download: this.download && !this.hasModel(this.download.model) ? this.download : null, paused: this.paused,
      running: this.current ? { id: this.current.id, title: this.current.title, pct: this.current.pct } : null,
      queued: this.queue.length, done: all.filter((r) => r.status === 'done').length,
      withLines: all.filter((r) => r.status === 'done' && r.lines > 0).length, failed: all.filter((r) => r.status === 'failed').length,
      lastError: this.lastError
    };
  }

  // ---------------- the speech model ----------------
  async ensureModel(m) {
    if (!MODELS[m]) throw new Error('Unknown model');
    if (this.hasModel(m)) return true;
    if (this.download) return false;
    this.download = { model: m, pct: 0, error: '' };
    const part = this.modelPath(m) + '.part';
    try {
      await this.fetchTo(MODEL_URL(m), part, MODELS[m].mb * 1048576, 0);
      const sha = crypto.createHash('sha1');
      await new Promise((ok, bad) => fs.createReadStream(part).on('data', (d) => sha.update(d)).on('end', ok).on('error', bad));
      if (sha.digest('hex') !== MODELS[m].sha1) throw new Error('the downloaded file didn’t match its published fingerprint, so it was thrown away');
      fs.renameSync(part, this.modelPath(m));
      this.log(`speech model ${m} downloaded and checked`);
      this.download = null;
      return true;
    } catch (e) {
      try { fs.unlinkSync(part); } catch {}
      this.download = { model: m, pct: 0, error: e.message };
      this.log(`speech model download failed: ${e.message}`);
      setTimeout(() => { if (this.download?.error) this.download = null; }, 10 * 60000).unref();   // try again later
      return false;
    }
  }
  fetchTo(url, file, expect, hops) {
    return new Promise((ok, bad) => {
      let u; try { u = new URL(url); } catch { return bad(new Error('bad address')); }
      if (u.protocol !== 'https:' || !MODEL_HOSTS.test(u.hostname)) return bad(new Error(`refused to download from ${u.hostname}`));
      const req = https.get(u, { headers: { 'User-Agent': 'Lumenflix' }, timeout: 30000 }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (hops > 5) return bad(new Error('too many redirects'));
          return this.fetchTo(new URL(res.headers.location, u).toString(), file, expect, hops + 1).then(ok, bad);
        }
        if (res.statusCode !== 200) { res.resume(); return bad(new Error(`the model server answered ${res.statusCode}`)); }
        const total = +res.headers['content-length'] || expect; let got = 0;
        const out = fs.createWriteStream(file);
        res.on('data', (d) => { got += d.length; if (got > expect * 1.2) { req.destroy(); bad(new Error('file larger than expected')); } if (this.download) this.download.pct = Math.min(99, Math.round(got / total * 100)); });
        res.pipe(out);
        out.on('finish', ok); out.on('error', bad); res.on('error', bad);
      });
      req.on('timeout', () => req.destroy(new Error('the model server stopped answering')));
      req.on('error', bad);
    });
  }

  // ---------------- the job runner: one video at a time, lowest priority, paused while the NAS is converting ----------------
  tick() {
    if (this.current) {
      const busy = this.isBusy();
      if (busy !== this.paused) {
        this.paused = busy;
        for (const p of this.current.procs) try { p.kill(busy ? 'SIGSTOP' : 'SIGCONT'); } catch {}
      }
      return;
    }
    const c = this.cfg();
    if (!c.on || !this.tool || !this.lib.hasFfmpeg || !this.queue.length || this.isBusy()) return;
    if (!this.hasModel(c.model)) { this.ensureModel(c.model); return; }
    const id = this.queue.shift(), it = this.lib.get(id);
    if (!it?.file) return;
    this.run(it, c.model).catch((e) => this.log('translate:', e.message));
  }

  run(it, model) {
    return new Promise((done) => {
      const ai = this.audioIndex(it), dur = it.probe?.dur || 0;
      const show = it.type === 'episode' ? this.lib.get(it.showId) : null;
      const title = show ? `${show.title} S${it.season}E${it.episode}` : it.title;
      const threads = String(Math.max(1, Math.min(4, os.cpus().length - 2)));
      const ff = spawn('nice', ['-n', '19', 'ffmpeg', '-v', 'error', '-nostdin', '-i', it.file.path, '-map', `0:a:${ai}`, '-vn', '-sn', '-dn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      const tr = spawn('nice', ['-n', '19', this.tool, this.modelPath(model), threads], { stdio: ['pipe', 'pipe', 'pipe'] });
      ff.stdout.pipe(tr.stdin); tr.stdin.on('error', () => {});
      this.current = { id: it.id, title, pct: 0, procs: [ff, tr] };
      this.paused = false;
      const lines = []; let buf = '', err = '';
      tr.stdout.on('data', (d) => {
        buf += d; let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const ln = buf.slice(0, i); buf = buf.slice(i + 1);
          try { const j = JSON.parse(ln); if (j.p != null) { if (dur) this.current.pct = Math.min(99, Math.round(j.p / dur * 100)); } else if (j.t) lines.push(j); } catch {}
        }
      });
      tr.stderr.on('data', (d) => { if (err.length < 500) err += d; });
      this.log(`making foreign-language subtitles: ${title}`);
      tr.on('close', (code, signal) => {
        try { ff.kill('SIGKILL'); } catch {}
        const key = this.fileKey(it), rec = { at: Date.now(), model };
        if (code === 0) {
          rec.status = 'done'; rec.lines = lines.length; rec.langs = [...new Set(lines.map((l) => l.l))];
          if (lines.length) fs.writeFileSync(this.srtPath(it), toSrt(lines));
          this.log(`foreign-language subtitles for ${title}: ${lines.length ? `${lines.length} lines (${rec.langs.join(', ')})` : 'no foreign-language speech found'}`);
        } else {
          rec.status = 'failed';
          rec.error = signal === 'SIGILL' ? 'This NAS’s processor can’t run the speech tool.' : code === 2 ? 'The speech model couldn’t be loaded; it will be downloaded again.' : (err.trim().split('\n').pop() || `stopped (${signal || code})`);
          if (code === 2) try { fs.unlinkSync(this.modelPath(model)); } catch {}
          this.lastError = rec.error;
          this.log(`foreign-language subtitles failed for ${title}: ${rec.error}`);
        }
        if (signal !== 'SIGTERM') { this.db()[key] = rec; this.store.save('translations'); }
        this.current = null; this.paused = false;
        done();
      });
    });
  }
  stop() {
    this.queue = [];
    if (this.current) for (const p of this.current.procs) try { p.kill('SIGCONT'); p.kill('SIGTERM'); } catch {}
  }
}

function toSrt(lines) {
  const ts = (s) => { const ms = Math.max(0, Math.round(s * 1000)); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  return lines.sort((a, b) => a.s - b.s).map((l, i) => `${i + 1}\n${ts(l.s)} --> ${ts(Math.max(l.e, l.s + 1))}\n${String(l.t).trim()}\n`).join('\n');
}

module.exports = { Translator, MODELS };
