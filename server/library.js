'use strict';
const IONICE = (() => { try { require('child_process').execFileSync('ionice', ['-c', '3', 'true'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// Picks the most typical frame of the next ~50 (not a black or half-faded one), then scales it for a sharp tile.
const THUMB_VF = "thumbnail=50,scale='min(640,iw)':-2";
// Library scanner: walks media folders, parses names + .nfo files, finds artwork and subtitles.
// Only stat()s files on rescans; ffprobe runs once per new file, one at a time, at low priority.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const VIDEO = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi', '.ts', '.m2ts', '.wmv', '.mpg', '.mpeg', '.flv']);
const IMAGE = ['.jpg', '.jpeg', '.png', '.webp'];
const SUBS = new Set(['.srt', '.vtt']);
const PICS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp']);
const JUNK = /(^|[ ._\-\[(])(2160p|1080p|720p|480p|4k|uhd|hdr10?|dv|bluray|blu-ray|brrip|bdrip|web-?dl|webrip|web|hdtv|dvdrip|x264|x265|h\.?264|h\.?265|hevc|aac|ac3|dts|ddp?5\.1|atmos|remux|proper|repack|extended|unrated|imax)([ ._\-\])]|$).*/i;

const id = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

function cleanName(s) {
  let t = s.replace(/[._]+/g, ' ').replace(JUNK, '').replace(/\[[^\]]*\]/g, '').trim();
  return t.replace(/\s+/g, ' ').replace(/[\s\-]+$/, '').trim();
}
function titleYear(raw) {
  const s = raw.replace(/[._]+/g, ' ');
  const m = s.match(/^(.*?)[\s(\[]*((?:19|20)\d{2})[)\]]?(?:\s|$)/);
  if (m && m[1].trim()) return { title: cleanName(m[1]), year: +m[2] };
  return { title: cleanName(s), year: null };
}

// --- minimal NFO (Kodi XML) reader ---
function decode(s) { return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").trim(); }
function tag(xml, t) { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return m ? decode(m[1]) : null; }
function tags(xml, t) { return [...xml.matchAll(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'gi'))].map((m) => decode(m[1])); }
function readNfo(file) {
  let xml; try { xml = fs.readFileSync(file, 'utf8'); } catch { return null; }
  if (!xml.includes('<')) return null;
  const actors = [...xml.matchAll(/<actor>([\s\S]*?)<\/actor>/gi)].slice(0, 12).map((m) => ({ name: tag(m[1], 'name'), role: tag(m[1], 'role') })).filter((a) => a.name);
  const out = {
    title: tag(xml, 'title'), year: +(tag(xml, 'year') || tag(xml, 'premiered')?.slice(0, 4)) || null,
    plot: tag(xml, 'plot') || tag(xml, 'outline'), tagline: tag(xml, 'tagline'),
    genres: tags(xml, 'genre').flatMap((g) => g.split(/\s*[\/,]\s*/)).filter(Boolean),
    rating: tag(xml, 'mpaa') || tag(xml, 'certification'), runtime: +tag(xml, 'runtime') || null,
    tags: tags(xml, 'tag'), cast: actors, studio: tag(xml, 'studio'),
    season: +tag(xml, 'season') || null, episode: +tag(xml, 'episode') || null
  };
  for (const k of Object.keys(out)) if (out[k] == null || (Array.isArray(out[k]) && !out[k].length)) delete out[k];
  return out;
}

function findImage(dir, bases) {
  for (const b of bases) for (const e of IMAGE) { const p = path.join(dir, b + e); if (fs.existsSync(p)) return p; }
  return null;
}
function subsFor(dir, base, files) {
  // name.srt, name.en.srt, name.en.sdh.srt, name.English.forced.vtt
  const out = [];
  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    if (!SUBS.has(ext)) continue;
    const stem = f.slice(0, -ext.length);
    if (stem !== base && !stem.startsWith(base + '.')) continue;
    const parts = stem.slice(base.length).split('.').filter(Boolean).map((x) => x.toLowerCase());
    const lang = parts.find((x) => !['sdh', 'cc', 'hi', 'forced', 'default'].includes(x)) || 'und';
    out.push({ file: path.join(dir, f), lang, sdh: parts.some((x) => ['sdh', 'cc', 'hi'].includes(x)), forced: parts.includes('forced') });
  }
  return out;
}

function walk(dir, depth = 0, out = [], exts = VIDEO) {
  if (depth > 8) return out;
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name.startsWith('.') || e.name.startsWith('@') || e.name === '#recycle') continue; // skip NAS system folders
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, depth + 1, out, exts);
    else if (exts.has(path.extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}
const isExtra = (p) => /(^|[\/\\])(trailers?|extras|featurettes|behind the scenes|samples?)([\/\\])/i.test(p) || /[-._ ](trailer|sample)$/i.test(path.parse(p).name);

class Library {
  constructor(store, libs, log) {
    this.store = store; this.libs = libs; this.log = log;
    this.items = new Map();   // id -> item (movie, show, episode, video)
    this.nodes = new Map();   // private libraries: folder id -> folder (subfolders, videos, pictures)
    this.pics = new Map();    // private libraries: picture id -> picture
    this.scanning = false; this.lastScan = 0;
    this.probeQ = []; this.thumbQ = []; this.busy = { probe: false, thumb: false };
    this.hasFfmpeg = false;
  }
  async init() {
    this.hasFfmpeg = await new Promise((r) => { const p = spawn('ffprobe', ['-version']); p.on('error', () => r(false)); p.on('close', (c) => r(c === 0)); });
    this.log(this.hasFfmpeg ? 'ffmpeg found: probing, thumbnails and audio conversion enabled' : 'ffmpeg not found: direct play only');
    this.hw = null;
    if (this.hasFfmpeg) await this.detectHardware();
  }
  // Converting on the NAS's video engine instead of its processor (many times faster, and the processor stays free):
  //  - Rockchip RK3588 (UGREEN DH4300 Plus): MPP decodes and encodes, RGA resizes. Needs /dev/mpp_service, /dev/rga,
  //    /dev/dma_heap and /dev/dri passed to the container (see docker-compose.ugreen.yml).
  //  - Intel Quick Sync / VAAPI (UGREEN DXP models): needs /dev/dri.
  // Each is tried once at startup on a tiny clip; the first set of settings that works is used, else the processor.
  async detectHardware() {
    const tmp = path.join(require('os').tmpdir(), 'lf-hwtest.mp4');
    const run = (args) => new Promise((r) => { const p = spawn('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] }); let e = ''; p.stderr.on('data', (d) => { if (e.length < 600) e += d; }); p.on('error', () => r(false)); p.on('close', (c) => { if (c && e) this.hwNotes.push(e.trim().split('\n').pop()); r(c === 0); }); });
    this.hwNotes = [];
    const made = await run(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', tmp]);
    if (!made) return;
    try {
      if (['/dev/mpp_service', '/dev/mpp-service'].some((d) => fs.existsSync(d))) {
        const encs = [['-c:v', 'h264_rkmpp', '-rc_mode', 'VBR'], ['-c:v', 'h264_rkmpp']];
        for (const enc of encs) {
          const out = [...enc, '-b:v', '2M', '-f', 'null', '-'];
          if (!await run(['-i', tmp, '-vf', 'scale=640:360,format=nv12', ...out])) continue;   // encoding works
          // decoding and resizing on the chip too (best); else the processor decodes and the chip encodes
          const decs = [
            { dec: ['-hwaccel', 'rkmpp', '-hwaccel_output_format', 'drm_prime', '-afbc', 'rga'], afbc: true },
            { dec: ['-hwaccel', 'rkmpp', '-hwaccel_output_format', 'drm_prime'], afbc: false }
          ];
          let dec = null;
          for (const d of decs) if (await run([...d.dec, '-i', tmp, '-vf', `scale_rkrga=w=640:h=360:format=nv12${d.afbc ? ':afbc=1' : ''}`, ...out])) { dec = d; break; }
          this.hw = { type: 'rkmpp', name: 'Rockchip video engine', enc, dec };
          this.log(`hardware video conversion: Rockchip MPP (${dec ? 'decode, resize and encode on the chip' : 'encode on the chip'})`);
          return;
        }
        this.log('Rockchip video engine found but not usable: ' + (this.hwNotes.pop() || 'unknown error') + ' (video conversion uses the processor)');
      }
      const dev = process.env.VAAPI_DEVICE || '/dev/dri/renderD128';
      if (fs.existsSync(dev) && await run(['-hwaccel', 'vaapi', '-hwaccel_device', dev, '-hwaccel_output_format', 'vaapi', '-i', tmp, '-vf', 'scale_vaapi=w=640:h=360:format=nv12', '-c:v', 'h264_vaapi', '-qp', '24', '-f', 'null', '-'])) {
        this.hw = { type: 'vaapi', name: 'Intel video engine', dev }; this.log(`hardware video conversion available (${dev})`); return;
      }
      this.log('no hardware video engine available to the container: video conversion uses the processor');
    } finally { try { fs.unlinkSync(tmp); } catch {} }
  }
  get(id) { return this.items.get(id); }
  all(type) { return [...this.items.values()].filter((i) => !type || i.type === type); }

  scan() {
    if (this.scanning) return;
    this.scanning = true;
    const t0 = Date.now();
    const items = new Map();
    const seen = this.store.get('firstSeen');
    const now = Date.now();
    for (const lib of this.libs) {
      if (!fs.existsSync(lib.path)) { this.log(`library folder missing: ${lib.path}`); continue; }
      const files = walk(lib.path);
      const dirCache = new Map();
      const ls = (d) => { if (!dirCache.has(d)) { try { dirCache.set(d, fs.readdirSync(d)); } catch { dirCache.set(d, []); } } return dirCache.get(d); };
      for (const file of files) {
        const rel = path.relative(lib.path, file);
        let st; try { st = fs.statSync(file); } catch { continue; }
        if (st.size < 1024 * 1024 && !/\.(webm|mp4)$/i.test(file)) continue;
        const key = lib.name + ':' + rel;
        seen[key] ??= now;
        const dir = path.dirname(file), base = path.parse(file).name;
        const fileInfo = { path: file, size: st.size, mtime: st.mtimeMs, ext: path.extname(file).slice(1).toLowerCase(), key };
        if (lib.type === 'private' && !rel.includes(path.sep)) continue; // private libraries: folders only, loose files ignored
        if (lib.type !== 'private' && isExtra(rel)) {
          // attach trailers to their movie later
          if (/trailer/i.test(rel)) (this._trailers ??= []).push({ dir: /trailers?$/i.test(dir) ? path.dirname(dir) : dir, file });
          continue;
        }
        const subs = subsFor(dir, base, ls(dir));
        const added = seen[key];
        if (lib.type === 'tv' || lib.type === 'private') this.addEpisode(items, lib, rel, file, base, dir, fileInfo, subs, added, ls);
        else if (lib.type === 'home') this.addHome(items, lib, rel, file, base, dir, fileInfo, subs, added);
        else this.addMovie(items, lib, rel, file, base, dir, fileInfo, subs, added, ls);
      }
    }
    for (const t of this._trailers || []) for (const it of items.values()) if (it.type === 'movie' && path.dirname(it.file.path) === t.dir) it.trailer = id('trailer:' + t.file) , it._trailerPath = t.file;
    this._trailers = [];
    // finalize shows
    for (const it of items.values()) {
      if (it.type !== 'show') continue;
      let eps = it.episodeIds.map((e) => items.get(e));
      const pairs = new Set(eps.map((e) => e.season + 'x' + e.episode));
      if (pairs.size < eps.length || it.private) { // clashing numbers: order by file name instead
        const coll = new Intl.Collator(undefined, { numeric: true });
        eps.sort((a, b) => a.season - b.season || coll.compare(a._name || a.file.path, b._name || b.file.path));
        const n = {}; for (const e of eps) { n[e.season] = (n[e.season] || 0) + 1; e.episode = n[e.season]; }
      }
      eps = eps.sort((a, b) => a.season - b.season || a.episode - b.episode);
      it.episodeIds = eps.map((e) => e.id);
      it.added = Math.max(...eps.map((e) => e.added));
      it.firstAdded = Math.min(...eps.map((e) => e.added));
      it.seasons = [...new Set(eps.map((e) => e.season))];
      it.year ??= eps.map((e) => e.year).find(Boolean) || null;
    }
    const nodes = new Map(), pics = new Map();
    for (const lib of this.libs) if (lib.type === 'private' && fs.existsSync(lib.path)) this.buildFolders(items, lib, nodes, pics);
    this.items = items; this.nodes = nodes; this.pics = pics;
    this.store.save('firstSeen');
    this.scanning = false; this.lastScan = Date.now();
    this.log(`scan done: ${this.all('movie').length} movies, ${this.all('show').length} shows, ${this.all('episode').length} episodes, ${this.all('video').length} home videos in ${Date.now() - t0}ms`);
    this.applyProbes();
    this.queueWork();
    this.onScan?.();
  }

  // Private libraries: every folder (and subfolder) is browsable, holding its own subfolders, videos and pictures.
  buildFolders(items, lib, nodes, pics) {
    const coll = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const shows = [...items.values()].filter((i) => i.type === 'show' && i.private && i.lib === lib.name);
    const byDir = new Map(shows.map((s) => [s.dir, s]));
    const byPath = new Map();
    const node = (show, dir) => {
      if (byPath.has(dir)) return byPath.get(dir);
      const rel = path.relative(lib.path, dir);
      const n = { id: id(lib.name + ':folder:' + rel), showId: show.id, name: dir === show.dir ? show.title : path.basename(dir), dir, videos: [], pictures: [], folders: [], parent: null };
      byPath.set(dir, n); nodes.set(n.id, n);
      if (dir !== show.dir) { const p = node(show, path.dirname(dir)); n.parent = p.id; p.folders.push(n); }
      return n;
    };
    for (const s of shows) {
      s.root = node(s, s.dir).id;
      for (const eid of s.episodeIds) { const e = items.get(eid); const n = node(s, path.dirname(e.file.path)); n.videos.push(e.id); e.folderId = n.id; e.folderPath = path.relative(s.dir, path.dirname(e.file.path)).split(path.sep).filter(Boolean).join(' / '); }
    }
    for (const p of walk(lib.path, 0, [], PICS)) {
      const rel = path.relative(lib.path, p); if (!rel.includes(path.sep)) continue; // loose pictures at the top are ignored
      const s = byDir.get(path.join(lib.path, rel.split(path.sep)[0])); if (!s) continue;
      const n = node(s, path.dirname(p));
      const pic = { id: id(lib.name + ':pic:' + rel), path: p, name: path.parse(p).name, showId: s.id, folderId: n.id, mtime: 0 };
      try { pic.mtime = fs.statSync(p).mtimeMs; } catch {}
      pics.set(pic.id, pic); n.pictures.push(pic.id);
    }
    const order = [];
    const walkNode = (n) => {
      n.folders.sort((a, b) => coll.compare(a.name, b.name));
      n.videos.sort((a, b) => coll.compare(path.basename(items.get(a).file.path), path.basename(items.get(b).file.path)));
      n.pictures.sort((a, b) => coll.compare(pics.get(a).name, pics.get(b).name));
      const named = n.pictures.find((pid) => /^(cover|folder|poster|thumb|front)$/i.test(pics.get(pid).name));
      n.cover = named || n.pictures[0] || null;
      order.push(...n.videos);
      n.folders.forEach(walkNode);
    };
    for (const s of shows) {
      order.length = 0; walkNode(nodes.get(s.root));
      s.episodeIds = [...order];
      s.episodeIds.forEach((eid, i) => { const e = items.get(eid); e.season = 1; e.episode = i + 1; });
    }
  }

  addMovie(items, lib, rel, file, base, dir, fileInfo, subs, added, ls) {
    const parent = path.basename(dir);
    const inFolder = dir !== lib.path && /(19|20)\d{2}/.test(parent);
    const ty = titleYear(inFolder ? parent : base);
    const nfo = readNfo(path.join(dir, base + '.nfo')) || (inFolder ? readNfo(path.join(dir, 'movie.nfo')) : null) || {};
    const poster = findImage(dir, [base + '-poster', base, ...(inFolder ? ['poster', 'folder', 'cover'] : [])]);
    const backdrop = findImage(dir, [base + '-fanart', base + '-backdrop', ...(inFolder ? ['fanart', 'backdrop', 'background'] : [])]);
    const it = {
      id: id(fileInfo.key), type: 'movie', lib: lib.name, title: nfo.title || ty.title, year: nfo.year || ty.year,
      plot: nfo.plot || '', genres: nfo.genres || [], rating: nfo.rating || '', runtime: nfo.runtime || null,
      cast: nfo.cast || [], tags: nfo.tags || [], tagline: nfo.tagline || '', poster, backdrop, file: fileInfo, subs, added, nfoTitle: !!nfo.title
    };
    items.set(it.id, it);
  }

  addEpisode(items, lib, rel, file, base, dir, fileInfo, subs, added, ls) {
    const parts = rel.split(path.sep);
    const showDirName = parts.length > 1 ? parts[0] : base.replace(/[ ._-]*S\d+E\d+.*/i, '');
    const showDir = parts.length > 1 ? path.join(lib.path, parts[0]) : lib.path;
    const showId = id(lib.name + ':show:' + showDirName);
    let show = items.get(showId);
    if (!show) {
      const ty = titleYear(showDirName);
      const priv = lib.type === 'private';
      const nfo = priv ? {} : readNfo(path.join(showDir, 'tvshow.nfo')) || {};
      show = {
        id: showId, type: 'show', lib: lib.name, title: nfo.title || ty.title, year: nfo.year || ty.year,
        plot: nfo.plot || '', genres: nfo.genres || [], rating: nfo.rating || '', cast: nfo.cast || [], tags: nfo.tags || [],
        poster: priv ? null : findImage(showDir, ['poster', 'folder', 'cover']), backdrop: priv ? null : findImage(showDir, ['fanart', 'backdrop', 'background']),
        dir: showDir, episodeIds: [], private: priv
      };
      items.set(showId, show);
    }
    // Private sections are plain collections: no seasons or episode numbers are read from names.
    let m = show.private ? null : base.match(/S(\d{1,2})[ ._-]?E(\d{1,3})(?:[-E]+\d{1,3})?/i) || base.match(/(\d{1,2})x(\d{2,3})/);
    let season = m ? +m[1] : null, episode = m ? +m[2] : null;
    if (show.private) { season = 1; episode = 0; }
    if (season == null) { const sm = path.basename(dir).match(/season\s*(\d+)/i); season = sm ? +sm[1] : (/specials?/i.test(dir) ? 0 : 1); }
    if (episode == null) { const em = base.match(/(?:ep?|episode)[ ._-]?(\d{1,3})/i) || base.match(/(?:^|\D)(\d{1,3})(?:\D|$)/); episode = em ? +em[1] : 1; }
    const nfo = readNfo(path.join(dir, base + '.nfo')) || {};
    let epTitle = m ? cleanName(base.slice(base.indexOf(m[0]) + m[0].length).replace(/^[\s._-]+/, '')) : '';
    if (!epTitle || epTitle.toLowerCase() === show.title.toLowerCase()) epTitle = '';
    if (show.private) epTitle = cleanName(base) || base; // plain videos: use the file name
    const ep = {
      id: id(fileInfo.key), type: 'episode', lib: lib.name, showId, season: nfo.season ?? season, episode: nfo.episode ?? episode,
      title: nfo.title || epTitle || `Episode ${episode}`, plot: nfo.plot || '', runtime: nfo.runtime || null,
      thumb: show.private ? null : findImage(dir, [base + '-thumb', base]), file: fileInfo, subs, added, year: nfo.year || null, private: show.private, _name: rel
    };
    items.set(ep.id, ep);
    show.episodeIds.push(ep.id);
  }

  addHome(items, lib, rel, file, base, dir, fileInfo, subs, added) {
    const album = dir === lib.path ? 'Videos' : path.basename(dir);
    const yr = (rel.match(/(19|20)\d{2}/) || [])[0];
    const it = {
      id: id(fileInfo.key), type: 'video', lib: lib.name, album, title: cleanName(base) || base,
      year: yr ? +yr : new Date(fileInfo.mtime).getFullYear(), plot: '', genres: ['Home video'], rating: 'ALL',
      thumb: findImage(dir, [base]), file: fileInfo, subs, added, cast: [], tags: []
    };
    items.set(it.id, it);
  }

  // --- ffprobe + thumbnails (background, one at a time, low priority) ---
  applyProbes() {
    const probes = this.store.get('probes');
    for (const it of this.items.values()) {
      if (!it.file) continue;
      const p = probes[it.file.key];
      if (p && p.mtime === it.file.mtime) { it.probe = p; if (!it.runtime && p.dur) it.runtime = Math.round(p.dur / 60); }
    }
  }
  queueWork() {
    if (!this.hasFfmpeg) return;
    const probes = this.store.get('probes');
    for (const it of this.items.values()) {
      if (!it.file) continue;
      const p = probes[it.file.key];
      if (!p || p.mtime !== it.file.mtime || p.ver !== 3) this.probeQ.push(it.id);
      if (!it.private && (it.type === 'episode' || it.type === 'video' || (it.type === 'movie' && !it.poster && !it.backdrop)) && !it.thumb && !fs.existsSync(this.thumbPath(it))) this.thumbQ.push(it.id);
    }
    this.pump();
  }
  thumbPath(it) { return path.join(this.store.dir, 'cache', 'thumbs', id(it.file.key + it.file.mtime + ':v2') + '.jpg'); }
  // Background work (reading new files, thumbnails): lowest processor priority and, where available, disk access
  // only when nothing else needs the disk, so it never makes playback stutter. { fast: true } for things the
  // player is waiting on (like finding where to start after a jump).
  run(cmd, args, timeoutMs = 60000, { fast = false } = {}) {
    return new Promise((resolve) => {
      const p = fast ? spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] })
        : IONICE ? spawn('ionice', ['-c', '3', 'nice', '-n', '19', cmd, ...args], { stdio: ['ignore', 'pipe', 'ignore'] })
        : spawn('nice', ['-n', '19', cmd, ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
      let out = ''; p.stdout.on('data', (d) => (out += d));
      const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
      p.on('error', () => { clearTimeout(t); resolve(null); });
      p.on('close', (code) => { clearTimeout(t); resolve(code === 0 ? out : null); });
    });
  }
  async pump() {
    if (!this.busy.probe && this.probeQ.length) {
      this.busy.probe = true;
      while (this.probeQ.length) {
        const it = this.items.get(this.probeQ.shift()); if (!it) continue;
        const out = await this.run('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', it.file.path]);
        const p = { mtime: it.file.mtime, ver: 3, dur: 0, v: null, a: [], s: [], title: '' };
        try {
          const j = JSON.parse(out);
          p.dur = +j.format.duration || 0;
          p.title = String(j.format.tags?.title || j.format.tags?.TITLE || '').slice(0, 200);   // title written inside the file
          for (const s of j.streams) {
            const tg = s.tags || {};
            if (s.codec_type === 'video' && !p.v && s.disposition?.attached_pic !== 1) {
              p.v = { codec: s.codec_name, profile: s.profile || '', level: +s.level || 0, fps: (() => { const [a, b] = String(s.avg_frame_rate || '0/1').split('/'); return +b ? Math.round(+a / +b) : 0; })(), bits: /1[02]le|1[02]be|p01[02]|10$|12$/.test(s.pix_fmt || '') ? 10 : 8, w: s.width, h: s.height, hdr: /smpte2084|arib-std-b67/.test(s.color_transfer || '') };
              // VR / 3D metadata written by cameras and editors (spherical video, stereo 3D, MKV StereoMode)
              for (const sd of s.side_data_list || []) {
                if (/spherical/i.test(sd.side_data_type || '')) { const pr = String(sd.projection || '').toLowerCase(); p.v.spherical = pr.includes('fisheye') ? 'fisheye180' : pr.includes('tiled') || (+sd.bound_left || +sd.bound_right) ? 'equi180' : pr.includes('equirect') ? 'equi360' : null; }
                if (/stereo ?3d/i.test(sd.side_data_type || '')) { const ty = String(sd.type || '').toLowerCase(); p.v.stereo = ty.includes('side') ? 'sbs' : ty.includes('top') ? 'tb' : null; }
              }
              const sm = String(tg.stereo_mode || tg.STEREO_MODE || '').toLowerCase();
              if (!p.v.stereo && sm) p.v.stereo = /left_right|right_left|side/.test(sm) ? 'sbs' : /top_bottom|bottom_top/.test(sm) ? 'tb' : null;
            }
            if (s.codec_type === 'audio') p.a.push({ codec: s.codec_name, ch: s.channels, lang: tg.language || 'und', title: tg.title || '', ad: /descri/i.test(tg.title || '') || s.disposition?.visual_impaired === 1 });
            if (s.codec_type === 'subtitle') p.s.push({ codec: s.codec_name, lang: tg.language || 'und', title: tg.title || '', text: ['subrip', 'ass', 'ssa', 'mov_text', 'webvtt', 'text'].includes(s.codec_name), sdh: /sdh|hearing/i.test(tg.title || '') || s.disposition?.hearing_impaired === 1, forced: s.disposition?.forced === 1 });
          }
        } catch { /* unreadable file: keep empty probe so we do not retry endlessly */ }
        this.store.get('probes')[it.file.key] = p; this.store.save('probes');
        it.probe = p; if (!it.runtime && p.dur) it.runtime = Math.round(p.dur / 60);
      }
      this.busy.probe = false;
    }
    if (!this.busy.thumb && this.thumbQ.length) {
      this.busy.thumb = true;
      while (this.thumbQ.length) {
        const it = this.items.get(this.thumbQ.shift()); if (!it) continue;
        const dur = it.probe?.dur || 600;
        // Best of ~2 seconds of frames (skips black, blurred and mid-fade frames), at a size that stays sharp on TVs
        const out = this.thumbPath(it);
        await this.run('ffmpeg', ['-v', 'quiet', '-y', '-ss', String(Math.floor(dur * 0.15)), '-i', it.file.path, '-frames:v', '1', '-vf', THUMB_VF, '-q:v', '4', out], 60000);
        if (!fs.existsSync(out)) await this.run('ffmpeg', ['-v', 'quiet', '-y', '-ss', String(Math.min(60, Math.floor(dur * 0.05))), '-i', it.file.path, '-frames:v', '1', '-vf', "scale='min(640,iw)':-2", '-q:v', '4', out], 30000);
      }
      this.busy.thumb = false;
    }
  }
}

module.exports = { Library, id, THUMB_VF };
