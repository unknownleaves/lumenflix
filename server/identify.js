'use strict';
// Finds the real title of a video whose file name is wrong or meaningless.
// Every method identifies the video itself, never a person: no face recognition is used anywhere.
//
//  1. File fingerprint (OpenSubtitles "movie hash": file size + first and last 64 KB). Exact match of a known
//     release -> title, year, IMDb and TMDB ids. Needs a free OpenSubtitles API key. Only the hash is sent.
//  2. The title written inside the file (container "title" tag), checked against the web catalogues.
//  3. Words on screen: a few frames from the opening minutes are read with tesseract (title cards, opening
//     credits). A candidate is accepted only if a catalogue has that title with a running time that matches.
//  4. Adult sections (opt-in, off by default): ThePornDB, which lists published studio scenes with the names the
//     studio credits. Tried in order: the file fingerprint; a JAV code (like ABP-123) in the file name or on screen;
//     a scene title read on screen; the studio watermark on screen + the folder's name + the exact running time.
//     Unpublished/home videos are never in there, so they keep the name already given to them.
//  Private sections also get a cast from their folder names (folders named after who's in them), with each name's
//  published profile photo when ThePornDB lists that exact name (opt-in, pictures kept in memory only).
// Anything not found keeps the name it already had. Results are kept per file, so renaming or replacing a file
// looks it up again.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sim, norm } = require('./online');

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

// JAV product codes: ABP-123, SSIS-001, FC2-PPV-1234567 ...
const JAV = /\b(FC2[- ]?PPV[- ]?\d{5,8}|[A-Z]{2,6}[- ]?\d{2,5})\b/;
function javCode(text) {
  const m = String(text || '').toUpperCase().replace(/_/g, '-').match(JAV); if (!m) return null;
  const c = m[1].replace(/\s/g, '-'); if (/^(MP|HD|SD|UHD|FHD|VR|H|X|S|E|CH|PART|CD|DVD|AVC|HEVC|AAC|DTS|AC|DDP|WEB|IMG|VID|DSC|MOV|PXL|DJI|GOPR|GH|CLIP|SCENE|REC|TRIM|SNAP|SCREEN|CAM|FILE|VIDEO|EP|SEASON)-?\d/.test(c)) return null;  // camera and video jargon, not a code
  return /-/.test(c) ? c : c.replace(/^([A-Z]+)(\d+)$/, '$1-$2');
}
// Folder names that read like a person's name (1-4 words, letters only), not "Favorites" or "2024".
const NOT_A_NAME = /^(videos?|clips?|favou?rites?|new|misc|other|others|unsorted|collection|best|top|part|vr|4k|hd|uhd|jav|onlyfans|fansly|manyvids|amateur|compilations?|scenes?|movies?|downloads?|private|mystery|love|content|old|archive|temp|tmp|various)$/i;
function personName(s) {
  s = String(s || '').replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 40 || /\d/.test(s) || NOT_A_NAME.test(s)) return null;
  if (!/^[\p{L}][\p{L}\p{M}'’. -]*$/u.test(s)) return null;
  const w = s.split(' '); if (w.length > 4) return null;
  return s;
}
// Which site a profile link is on (for its button). Any https page is allowed; these get their own names.
const SITES = [['instagram.com', 'Instagram'], ['x.com', 'X'], ['twitter.com', 'X'], ['onlyfans.com', 'OnlyFans'], ['fansly.com', 'Fansly'], ['manyvids.com', 'ManyVids'], ['tiktok.com', 'TikTok'], ['reddit.com', 'Reddit'], ['youtube.com', 'YouTube'], ['linktr.ee', 'Linktree'], ['threads.net', 'Threads'], ['bsky.app', 'Bluesky'], ['facebook.com', 'Facebook'], ['snapchat.com', 'Snapchat'], ['pornhub.com', 'Pornhub'], ['twitch.tv', 'Twitch']];
function socialKind(url) {
  try { const u = new URL(url); if (u.protocol !== 'https:' || u.username || u.password) return null; const h = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
    const hit = SITES.find(([d]) => h === d || h.endsWith('.' + d)); return hit ? hit[1] : h; } catch { return null; }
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
    this.pq = []; this.pbusy = false;
    if (!store.get('people')) store.set('people', {});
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
    this.folderCast();
    for (const it of this.lib.items.values()) {
      if (!it.file) continue;
      const want = this.wants(it), r = ids[this.fkey(it)];
      if (r && !r.miss && (want || r.src === 'set by you')) this.apply(it, r);   // titles you set stay, even with look-ups off
      if (want && this.stale(it, r)) this.enqueue(it.id);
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

  // Folders named after who's in them: every video gets those names as its cast (the show page too).
  folderCast() {
    const on = this.s.folderCast !== false;
    for (const it of this.lib.items.values()) {
      if (!it.private || (it.type !== 'episode' && it.type !== 'show')) continue;
      const show = it.type === 'show' ? it : this.lib.get(it.showId);
      const names = !on ? [] : [show?.title, ...(it.type === 'episode' ? String(it.folderPath || '').split(' / ') : [])].map(personName).filter(Boolean);
      it.folderCast = [...new Set(names)];
      it.cast = it.folderCast.map((name) => ({ name, from: 'folder' }));
      if (this.adultOn) for (const n of it.folderCast) this.wantPhoto(n);
    }
    this.pumpPhotos();
  }
  apply(it, r) {
    if (r.kind === 'adult') {
      if (!it.private) return;
      if (r.title) it.title = r.title;
      const seen = new Set();
      it.cast = [...(r.performers || []), ...(r.src === 'set by you' ? [] : it.folderCast || [])].filter((n) => { const k = norm(n); if (seen.has(k)) return false; seen.add(k); return true; }).map((name) => ({ name }));
      if (this.adultOn) for (const c of it.cast) this.wantPhoto(c.name);
      it.studio = r.studio || ''; it.released = r.date || '';
      if (r.image) it.remoteThumb = r.image;
      it.ident = { src: r.src === 'set by you' ? r.src : 'ThePornDB' + (r.how ? ' (' + r.how + ')' : '') };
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
  async tpdb(p) {
    const r = await fetch('https://api.theporndb.net' + p, { headers: { Authorization: 'Bearer ' + this.tpdbKey, Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
    if (r.status === 404) return null;
    if (r.status === 401 || r.status === 403) throw new Error('ThePornDB refused the token');
    if (r.status === 429) throw new Error('ThePornDB: too many requests, trying later');
    if (!r.ok) throw new Error(`HTTP ${r.status} from ThePornDB`);
    const j = await r.json().catch(() => null);
    return j?.data ?? null;
  }
  sceneOut(d, how) {
    const img = d.poster || d.image || d.background?.full || d.posters?.full || null;
    return {
      kind: 'adult', src: 'theporndb', how, title: String(d.title).slice(0, 200), date: d.date || '',
      studio: d.site?.name || '', performers: (d.performers || []).map((p) => p.name || p.parent?.name).filter(Boolean).slice(0, 12),
      image: typeof img === 'string' && /^https:\/\//.test(img) ? img : null
    };
  }
  async adult(it) {
    const list = (x) => (Array.isArray(x) ? x : x ? [x] : []).filter((d) => d?.title);
    const secs = it.probe?.dur || 0;
    const sameLength = (d) => secs && +d.duration > 0 && Math.abs(+d.duration - secs) <= Math.max(5, secs * 0.02);
    // 1. the file's fingerprint
    const h = osHash(it.file.path);
    if (h) { const l = list(await this.tpdb(`/scenes/hash/${h}`)); if (l.length === 1) return this.sceneOut(l[0], 'file fingerprint'); }
    // 2. a JAV code in the file name
    const byCode = async (code, how) => {
      const roughly = (d) => !secs || !(+d.duration > 0) || Math.abs(+d.duration - secs) <= secs * 0.1;   // a trimmed copy can be a little shorter
      const l = list(await this.tpdb(`/jav?parse=${encodeURIComponent(code)}`)).filter((d) => [d.external_id, d.title, d.slug].some((x) => javCode(x) === code) && roughly(d));
      return l.length === 1 ? this.sceneOut(l[0], how) : null;
    };
    const fileCode = javCode(path.basename(it.file.path));
    if (fileCode) { const r = await byCode(fileCode, 'code in the file name'); if (r) return r; }
    // 3-4. what's written on screen
    if (!this.ocrOn) return null;
    const texts = await this.readFrames(it);
    const codes = [...new Set(texts.map(javCode).filter(Boolean))].filter((c) => c !== fileCode).slice(0, 3);
    for (const c of codes) { const r = await byCode(c, 'code on screen'); if (r) return r; await sleep(400); }
    const cands = titleCandidates(texts);
    for (const c of cands) {
      const l = list(await this.tpdb(`/scenes?parse=${encodeURIComponent(c)}`));
      const hit = l.filter((d) => sim(d.title, c) >= 0.9 && (!secs || !+d.duration || sameLength(d)));
      if (hit.length === 1) return this.sceneOut(hit[0], 'title on screen');
      // a studio's watermark: that studio's scenes with this folder's name, and exactly this running time
      const who = (it.folderCast || [])[0];
      if (who && secs) {
        const l2 = list(await this.tpdb(`/scenes?parse=${encodeURIComponent(c + ' ' + who)}`)).filter((d) => sim(d.site?.name || '', c) >= 0.8 && sameLength(d)
          && (d.performers || []).some((p) => norm(p.name || p.parent?.name) === norm(who)));
        if (l2.length === 1) return this.sceneOut(l2[0], 'studio watermark, name and running time');
      }
      await sleep(400);
    }
    return null;
  }

  // ---------- published profile photos for names (opt-in, ThePornDB) ----------
  wantPhoto(name) {
    const k = norm(name); if (!k) return;
    const p = this.store.get('people')[k];
    if (p && (!p.miss || Date.now() - p.at < RETRY_MISS)) return;
    if (!this.pq.includes(name)) this.pq.push(name);
  }
  linksOf(name) { const p = this.adultOn ? this.store.get('people')[norm(name)] : null; return p && !p.miss ? p.links || [] : []; }
  photoOf(name) { const p = this.adultOn ? this.store.get('people')[norm(name)] : null; return p && !p.miss ? p.img : null; }
  async pumpPhotos() {
    if (this.pbusy || !this.adultOn) return;
    this.pbusy = true;
    try {
      while (this.pq.length && this.adultOn) {
        const name = this.pq.shift(), k = norm(name), people = this.store.get('people');
        try {
          const l = await this.tpdb(`/performers?q=${encodeURIComponent(name)}`);
          // only an exact match of the name (or one of their listed other names)
          const hits = (Array.isArray(l) ? l : []).filter((p) => norm(p.name) === k || (p.aliases || p.extras?.aliases || []).some((a) => norm(typeof a === 'string' ? a : a?.name) === k));
          const p = hits.length === 1 ? hits[0] : hits.find((x) => norm(x.name) === k && hits.filter((y) => norm(y.name) === k).length === 1);
          const img = p && [p.image, p.face, p.thumbnail, p.posters?.[0]?.url].find((u) => typeof u === 'string' && /^https:\/\//.test(u));
          // Social pages the performer published on their ThePornDB profile: offered as suggestions, never added by themselves.
          const links = [];
          const collect = (v) => { if (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v)) links.push(v.slice(0, 300)); else if (v && typeof v === 'object') Object.values(v).forEach((x) => collect(typeof x === 'object' && x ? x.url || x.link || x : x)); };
          if (p) { collect(p.links); collect(p.extras?.links); }
          people[k] = img || links.length ? { img: img || null, links: [...new Set(links)].slice(0, 10), at: Date.now() } : { miss: true, at: Date.now() };
        } catch (e) { people[k] = { miss: true, err: true, at: Date.now() - RETRY_MISS + RETRY_ERR }; this.stats.lastError = `photo for ${name}: ${e.message}`; }
        this.store.save('people');
        await sleep(1200);
      }
    } finally { this.pbusy = false; }
  }
}

module.exports = { Identify, osHash, titleCandidates, javCode, personName, socialKind };
