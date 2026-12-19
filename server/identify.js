'use strict';
// Finds the real title of a video whose file name is wrong or meaningless.
// Every method identifies the video itself, never a person: no face recognition is used anywhere.
//
//  1. File fingerprint (OpenSubtitles "movie hash": file size + first and last 64 KB). Exact match of a known
//     release -> title, year, IMDb and TMDB ids. Needs a free OpenSubtitles API key. Only the hash is sent.
//  2. The title written inside the file (container "title" tag), checked against the web catalogues.
//  3. Words on screen: a few frames from the opening minutes are read with tesseract (title cards, opening
//     credits). A candidate is accepted only if a catalogue has that title with a running time that matches.
//  4. Adult sections (opt-in, off by default): the same fingerprint is looked up in ThePornDB, which lists
//     published studio scenes with the names the studio credits. Unpublished/home videos are never in there,
//     so they keep the name already given to them.
// Anything not found keeps the name it already had. Results are kept per file, so renaming or replacing a file
// looks it up again.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const UA = 'Lumenflix v1.0';
const RETRY_MISS = 30 * 86400000, RETRY_ERR = 60 * 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hasCmd = (c) => (process.env.PATH || '').split(':').some((d) => { try { fs.accessSync(path.join(d, c), fs.constants.X_OK); return true; } catch { return false; } });

// OpenSubtitles hash (also called oshash): size + sum of the 64-bit words in the first and last 64 KB.
function osHash(file) {
  const CH = 65536; let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size; if (size < CH * 2) return null;
    let h = BigInt(size);
    const buf = Buffer.alloc(CH);
    for (const pos of [0, size - CH]) {
      fs.readSync(fd, buf, 0, CH, pos);
      for (let i = 0; i < CH; i += 8) h = (h + buf.readBigUInt64LE(i)) & 0xFFFFFFFFFFFFFFFFn;
    }
    return h.toString(16).padStart(16, '0');
  } catch { return null; } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
}

// Lines of on-screen text that could be a title: mostly letters, 1-7 words, not credits boilerplate.
const JUNK = /\b(presents?|production|productions|pictures|films?|studios?|starring|directed|produced|written|music|edited|casting|executive|copyright|rated|in association|a film by|subtitles?|www|http)\b/i;
function titleCandidates(texts) {
  const count = new Map();
  for (const t of texts) {
    for (let line of String(t || '').split(/\n+/)) {
      line = line.replace(/[|_~`^*#<>{}\[\]\\]/g, ' ').replace(/\s+/g, ' ').trim();
      const letters = (line.match(/[A-Za-z]/g) || []).length;
      if (letters < 4 || letters / line.length < 0.7 || JUNK.test(line)) continue;
      const words = line.split(' '); if (words.length > 7) continue;
      if (words.some((w) => w.length > 18)) continue;
      const k = line.toLowerCase(); count.set(k, { line, n: (count.get(k)?.n || 0) + 1 });
    }
  }
  return [...count.values()].sort((a, b) => b.n - a.n || b.line.length - a.line.length).slice(0, 6).map((x) => x.line);
}

class Identify {
  constructor(store, lib, online, log) {
    this.store = store; this.lib = lib; this.online = online; this.log = log;
    this.q = []; this.queued = new Set(); this.busy = false;
    this.ocr = hasCmd('tesseract');
    this.stats = { found: 0, missed: 0, adultFound: 0, lastError: '' };
    if (!store.get('idents')) store.set('idents', {});
  }
  get s() { return this.store.get('settings'); }
  get osKey() { return (this.s.osKey || '').trim(); }
  get tpdbKey() { return (this.s.tpdbKey || '').trim(); }
  get adultOn() { return !!this.s.adultLookup && !!this.tpdbKey; }
  get ocrOn() { return this.ocr && this.s.ocrTitles !== false && this.lib.hasFfmpeg; }
  fkey(it) { return it.file.key + '|' + it.file.mtime; }
  // Movies whose name came from the file (no .nfo title) and, when switched on, videos in private sections.
  wants(it) {
    if (!it.file) return false;
    if (it.type === 'movie' && !it.private && !it.nfoTitle) return true;
    if (it.private && this.adultOn) return true;
    return false;
  }

  // After every scan (before posters are looked up): put back what was found earlier, queue the rest.
  afterScan() {
    const ids = this.store.get('idents');
    for (const it of this.lib.items.values()) {
      if (!this.wants(it)) continue;
      const r = ids[this.fkey(it)];
      if (r && !r.miss) this.apply(it, r);
      if (this.stale(it, r)) this.enqueue(it.id);
    }
    this.pump();
  }
  // Needs (another) look: never tried, a miss that's due a retry, or a miss from before a method was switched on.
  // A title that was found or set by hand is never replaced.
  stale(it, r) {
    if (!r) return true;
    if (!r.miss) return false;
    if (Date.now() - r.at > (r.err ? RETRY_ERR : RETRY_MISS)) return true;
    return it.private ? !r.adultTried : (this.osKey && !r.osTried) || (this.ocrOn && !r.ocrTried);
  }
  enqueue(id) { if (!this.queued.has(id)) { this.queued.add(id); this.q.push(id); } }
  forget(it) { delete this.store.get('idents')[this.fkey(it)]; this.store.save('idents'); this.enqueue(it.id); this.pump(); }

  apply(it, r) {
    if (r.kind === 'adult') {
      if (!it.private) return;
      if (r.title) it.title = r.title;
      it.cast = (r.performers || []).map((name) => ({ name }));
      it.studio = r.studio || ''; it.released = r.date || '';
      if (r.image) it.remoteThumb = r.image;
      it.ident = { src: 'theporndb' };
      return;
    }
    if (it.private) return;
    if (r.title) it.title = r.title;
    if (r.year) it.year = r.year;
    it.imdb = r.imdb || null; it.tmdbId = r.tmdb || null;   // a title set by hand drops ids from an earlier match
    it.ident = { src: r.src };
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.q.length) {
        const id = this.q.shift(); this.queued.delete(id);
        const it = this.lib.get(id); if (!it || !this.wants(it)) continue;
        const k = this.fkey(it), ids = this.store.get('idents');
        if (!this.stale(it, ids[k])) continue;      // done meanwhile (found, or set by hand)
        let r = null, err = null;
        try { r = it.private ? await this.adult(it) : await this.movie(it); } catch (e) { err = e.message; this.stats.lastError = `${it.title}: ${e.message}`; }
        if (r === 'wait') { setTimeout(() => { this.enqueue(id); this.pump(); }, 60000).unref?.(); continue; }
        const tried = { osTried: !!this.osKey, ocrTried: this.ocrOn, adultTried: it.private ? true : undefined };
        ids[k] = r ? { ...r, ...tried, at: Date.now() } : { miss: true, err: err || undefined, ...tried, at: Date.now() };
        this.store.save('idents');
        if (r) {
          this.stats[r.kind === 'adult' ? 'adultFound' : 'found']++;
          this.log(`identified "${path.basename(it.file.path)}" as "${r.title}" (${r.src})`);
          const before = it.title; this.apply(it, r);
          if (!it.private && before !== it.title) this.online.refresh(it);    // fetch poster, cast and details for the real title
        } else if (!err) this.stats.missed++;
        await sleep(1200);   // be gentle with the free services
      }
    } finally { this.busy = false; }
  }

  // ---------- movies ----------
  async movie(it) {
    const mins = it.probe?.dur ? it.probe.dur / 60 : it.runtime || 0;
    if (this.osKey) {
      const h = osHash(it.file.path);
      const f = h ? await this.openSubtitles(h) : null;
      if (f) return { kind: 'movie', src: 'file fingerprint', ...f };
    }
    // The slower checks only run when the ordinary look-up by file name found nothing.
    const m = this.store.get('meta')[this.online.key(it)];
    if (!m) return this.online.on ? 'wait' : null;
    if (!m.miss) return null;
    const tag = String(it.probe?.title || '').trim();
    if (tag && tag.length >= 3 && !/^(untitled|video|movie|track|\d+)$/i.test(tag) && !/\.(mkv|mp4|avi)$/i.test(tag)) {
      const v = await this.online.verify(tag.replace(/[._]+/g, ' '), mins, 'movie');
      if (v) return { kind: 'movie', src: 'title inside the file', ...v };
    }
    if (this.ocrOn) {
      const cands = titleCandidates(await this.readFrames(it));
      for (const c of cands) {
        const v = await this.online.verify(c, mins, 'movie', true);
        if (v) return { kind: 'movie', src: 'title on screen', ...v };
        await sleep(400);
      }
    }
    return null;
  }
  async openSubtitles(hash) {
    const r = await fetch(`https://api.opensubtitles.com/api/v1/subtitles?moviehash=${hash}`, { headers: { 'Api-Key': this.osKey, 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 403) throw new Error('OpenSubtitles refused the key');
    if (r.status === 429) throw new Error('OpenSubtitles: too many requests, trying later');
    if (!r.ok) throw new Error(`HTTP ${r.status} from OpenSubtitles`);
    const j = await r.json();
    // Only results whose hash matched exactly; the most common title among them wins.
    const votes = new Map();
    for (const s of j.data || []) {
      const a = s.attributes || {}; if (a.moviehash_match !== true) continue;
      const f = a.feature_details || {}; if (!f.imdb_id && !f.title) continue;
      const k = f.imdb_id || f.title; const v = votes.get(k) || { n: 0, f }; v.n++; votes.set(k, v);
    }
    const best = [...votes.values()].sort((a, b) => b.n - a.n)[0]?.f;
    if (!best) return null;
    const ep = best.feature_type === 'Episode';
    return {
      title: ep ? best.parent_title || best.title : best.title || best.movie_name, year: best.year || null,
      imdb: best.imdb_id ? 'tt' + String(best.imdb_id).padStart(7, '0') : null, tmdb: (!ep && best.tmdb_id) || null
    };
  }
  // A handful of frames from the opening minutes, read as text. Kept in a private temporary folder, then deleted.
  async readFrames(it) {
    const dur = it.probe?.dur || 0; if (dur < 60) return [];
    const times = []; for (let t = 20; t < Math.min(dur * 0.25, 420); t += 40) times.push(t);
    if (dur > 1200) times.push(dur - 240);            // end credits sometimes repeat the title
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-ocr-'));
    const out = [];
    try {
      for (const t of times.slice(0, 12)) {
        const png = path.join(dir, 'f.png');
        await this.lib.run('ffmpeg', ['-v', 'quiet', '-y', '-skip_frame', 'nokey', '-ss', String(t), '-i', it.file.path, '-frames:v', '1', '-vf', 'scale=1280:-2,format=gray', png], 30000);
        if (!fs.existsSync(png)) continue;
        const txt = await this.lib.run('tesseract', [png, 'stdout', '--psm', '11', '-l', 'eng'], 60000);
        if (txt) out.push(txt);
        try { fs.unlinkSync(png); } catch {}
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    return out;
  }

  // ---------- adult sections (opt-in) ----------
  async adult(it) {
    const h = osHash(it.file.path); if (!h) return null;
    const r = await fetch(`https://api.theporndb.net/scenes/hash/${h}`, { headers: { Authorization: 'Bearer ' + this.tpdbKey, Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error('ThePornDB refused the key');
    if (!r.ok) throw new Error(`HTTP ${r.status} from ThePornDB`);
    const j = await r.json().catch(() => null);
    const d = Array.isArray(j?.data) ? (j.data.length === 1 ? j.data[0] : null) : j?.data;
    if (!d?.title) return null;
    const img = d.poster || d.image || d.background?.full || d.posters?.full || null;
    return {
      kind: 'adult', src: 'theporndb', title: String(d.title).slice(0, 200), date: d.date || '',
      studio: d.site?.name || '', performers: (d.performers || []).map((p) => p.name || p.parent?.name).filter(Boolean).slice(0, 12),
      image: typeof img === 'string' && /^https:\/\//.test(img) ? img : null
    };
  }
}

module.exports = { Identify, osHash, titleCandidates };
