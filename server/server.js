'use strict';
// Lumenflix — a light, self-hosted streaming app. Node.js standard library only.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const https = require('https');
const { Store } = require('./store');
const { Library, id: hid, THUMB_VF } = require('./library');
const { Catalog, maturity } = require('./catalog');
const { Online } = require('./online');
const { Identify, personName, socialKind } = require('./identify');
const { Prepare } = require('./prepare');
const SEC = require('./security');
const { Devices } = require('./devices');
const { Translator } = require('./translate');

const PORT = +process.env.PORT || 8787;
const DATA = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const PUBLIC = path.join(__dirname, '..', 'public');
const PASSWORD = process.env.LUMENFLIX_PASSWORD || '';
const HTTPS_PORT = +(process.env.HTTPS_PORT ?? 8443); // secure address: needed for VR headsets and phone motion
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

// LIBRARIES="Movies=movies:/media/movies;TV Shows=tv:/media/tv;Home Videos=home:/media/home"
function parseLibs() {
  const env = process.env.LIBRARIES;
  if (env) return env.split(';').filter(Boolean).map((s) => { const [name, rest] = s.split('='); const i = rest.indexOf(':'); let type = rest.slice(0, i).trim().toLowerCase(); if (!['movies', 'tv', 'home', 'private'].includes(type)) { console.log(`Library "${name.trim()}": type "${type}" isn't movies, tv, home or private, so it is treated as movies`); type = 'movies'; } return { name: name.trim(), type, path: rest.slice(i + 1).trim() }; });
  const base = process.env.MEDIA_DIR || '/media';
  return [['Movies', 'movies', 'movies'], ['TV Shows', 'tv', 'tv'], ['Home Videos', 'home', 'home']].map(([name, type, d]) => ({ name, type, path: path.join(base, d) }));
}

const store = new Store(DATA);
const lib = new Library(store, parseLibs(), log);
const cat = new Catalog(lib, store);
const online = new Online(store, lib, log);
const ident = new Identify(store, lib, online, log);

cat.photoOf = (name) => ident.photoOf(name);
const devices = new Devices(store, () => store.get('settings').secret);
let certFp = '';   // fingerprint of the secure address's certificate, so the app can recognise this server at home
const APP_URL = 'https://github.com/unknownleaves/lumenflix/releases/latest/download/Lumenflix.apk';
const active = { direct: new Set(), convert: new Map() };
const prepare = new Prepare(store, lib, log, active);
cat.readyOf = (it) => prepare.ready(it);
cat.prepareOf = (it) => prepare.status(it);
const translator = new Translator(store, lib, log, () => active.convert.size > 0 || active.direct.size > 0);   // waits while anyone is watching
cat.autoSub = (it) => translator.subFor(it);

// ---------------- helpers ----------------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t', '.vtt': 'text/vtt; charset=utf-8' };
// Text replies (lists, pages, subtitles) are compressed when the browser accepts it: often 3-5x smaller, which is
// what makes screens appear quickly through a slow or distant connection (like a remote link).
const zlib = require('zlib');
const TEXTY = /json|javascript|css|html|text|vtt|svg|xml|mpegurl/i;
function pickEncoding(req) { const a = String(req?.headers['accept-encoding'] || ''); return /\bbr\b/.test(a) ? 'br' : /\bgzip\b/.test(a) ? 'gzip' : null; }
function compress(buf, enc, level) {
  return enc === 'br' ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: level ?? 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }) : zlib.gzipSync(buf, { level: level ? 9 : 6 });
}
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const headers = { 'Content-Type': type, ...extra };
  const enc = data.length > 1024 && TEXTY.test(type) && !extra['Content-Encoding'] ? pickEncoding(res.req) : null;
  if (enc) { data = compress(Buffer.from(data), enc); headers['Content-Encoding'] = enc; headers.Vary = 'Accept-Encoding'; }
  headers['Content-Length'] = Buffer.byteLength(data);
  res.writeHead(code, headers);
  res.end(data);
}
const json = (res, obj, code = 200) => send(res, code, obj);
const fail = (res, code, msg) => json(res, { error: msg }, code);
function body(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (d) => { b += d; if (b.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });
}
function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=').map(decodeURIComponent)).filter((p) => p[0])); }
const secret = () => store.get('settings').secret;
const sign = (v) => v + '.' + crypto.createHmac('sha256', secret()).update(v).digest('hex').slice(0, 24);
function unsign(s) { if (!s) return null; const i = s.lastIndexOf('.'); const v = s.slice(0, i); return sign(v) === s ? v : null; }
const hashPin = (pin) => crypto.createHash('sha256').update(secret() + ':' + pin).digest('hex');
function currentProfile(req) {
  const pid = unsign(cookies(req).lf_profile);
  return store.get('profiles').find((p) => p.id === pid) || null;
}
const pubProfile = (p) => ({ id: p.id, name: p.name, color: p.color, hasPin: !!p.pin, maturity: p.maturity, kids: !!p.kids, admin: !!p.admin });
const isAdmin = (p) => !!p?.admin;

const zcache = new Map();
function serveFile(req, res, file, type, opts = {}) {
  let st; try { st = fs.statSync(file); } catch { return fail(res, 404, 'Not found'); }
  const headers = { 'Content-Type': type || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Last-Modified': st.mtime.toUTCString(), ...(opts.headers || {}) };
  if (opts.cache) headers['Cache-Control'] = opts.cache;
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`; headers.ETag = etag;
  if (req.headers['if-none-match'] === etag && !req.headers.range) { res.writeHead(304, headers); return res.end(); }
  if (!req.headers.range && st.size > 1024 && st.size < 4e6 && TEXTY.test(headers['Content-Type'])) {
    const enc = pickEncoding(req);
    if (enc) {
      const ck = file + '|' + etag + '|' + enc; let z = zcache.get(ck);
      if (!z) { z = compress(fs.readFileSync(file), enc, enc === 'br' ? 11 : 9); zcache.set(ck, z); if (zcache.size > 200) zcache.delete(zcache.keys().next().value); }
      delete headers['Accept-Ranges'];
      res.writeHead(200, { ...headers, 'Content-Encoding': enc, Vary: 'Accept-Encoding', 'Content-Length': z.length });
      return res.end(req.method === 'HEAD' ? undefined : z);
    }
  }
  const range = req.headers.range && req.headers.range.match(/bytes=(\d*)-(\d*)/);
  let start = 0, end = st.size - 1, code = 200;
  if (range) {
    start = range[1] ? +range[1] : st.size - +range[2]; end = range[1] && range[2] ? Math.min(+range[2], st.size - 1) : st.size - 1;
    if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    code = 206; headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(code, headers);
  if (req.method === 'HEAD') return res.end();
  // Video: read 1 MB at a time (fewer, larger disk reads and network writes = steadier streaming)
  const s = fs.createReadStream(file, { start, end, highWaterMark: end - start > 8e6 ? 1024 * 1024 : 256 * 1024 });
  if (opts.track) { const k = {}; active.direct.add(k); const done = () => active.direct.delete(k); s.on('close', done); res.on('close', done); }
  s.pipe(res); res.on('close', () => s.destroy());
}

function srtToVtt(s) {
  return 'WEBVTT\n\n' + s.replace(/^\uFEFF/, '').replace(/\r/g, '').replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2').replace(/^\d+\n(?=\d\d:\d\d)/gm, '');
}

// ffmpeg conversion, streamed as fragmented MP4. 'remux' copies the picture (cheap), 'full' re-encodes (expensive).
// ffmpeg settings shared by the stream (Chrome, Firefox, Android) and HLS (Safari, iPhone, iPad) conversions.
function convertArgs(input, { t = 0, audio = 0, full = false, live = false, maxW = 1280, src = null, srcA = null, hls = false, ac = [], noHwDec = false, noHw = false, adaptive = false }) {
  const args = ['-hide_banner', '-loglevel', 'error'];
  const hwType = full && !live && !noHw ? lib.hw?.type : null;
  // Output width: on a video engine up to 1920 (3840 for VR); on the processor 1280 (2560 for VR), fast enough to keep up.
  const w = Math.min(maxW, hwType ? 3840 : maxW >= 3840 ? 2560 : 1280, src?.w || 99999);
  const h = src?.w && src?.h ? Math.round(w * src.h / src.w / 2) * 2 : 0;
  const kbps = adaptive ? (w <= 854 ? 900 : 2200) : w >= 3000 ? 16000 : w >= 1900 ? 6000 : 3500;        // steady bitrate: smooth over Wi-Fi and the remote link
  // Rockchip: the chip decodes the usual formats itself; older ones (DivX/Xvid, MPEG-2, WMV) are decoded by the processor, which is light for them.
  const rkDec = hwType === 'rkmpp' && lib.hw.dec && !noHwDec && ['h264', 'hevc', 'vp9', 'av1', 'vp8'].includes(src?.codec) && h;
  if (hwType === 'vaapi' && h) args.push('-hwaccel', 'vaapi', '-hwaccel_device', lib.hw.dev, '-hwaccel_output_format', 'vaapi');
  if (rkDec) args.push(...lib.hw.dec.dec);
  // Jumping with the picture copied: t is a keyframe (see keyframeAt). ffmpeg seeks a little early on files with
  // B-frames (most movies) and would land on the keyframe before, seconds too early, so aim just past it and let
  // picture and sound both start at that keyframe (-noaccurate_seek), together.
  if (t > 0 && !full && !live) args.push('-noaccurate_seek', '-ss', (t + 0.15).toFixed(3));
  else if (t > 0) args.push('-ss', String(t));
  if (hls && !live) args.push('-readrate', '2');   // stay a little ahead of playback instead of converting the whole film at once
  // AVI and other old files often have broken timestamps: let ffmpeg make them up instead of stalling
  args.push('-fflags', '+genpts+discardcorrupt', '-protocol_whitelist', live ? 'http,https,tcp,tls,crypto,udp,rtp,rtsp' : 'file', '-i', input, '-map', '0:v:0', '-map', `0:a:${audio}?`, '-sn', '-dn');
  const rate = ['-b:v', kbps + 'k', '-maxrate', Math.round(kbps * (adaptive ? 1.12 : 1.5)) + 'k', '-bufsize', kbps * 2 + 'k'];
  if (hwType === 'vaapi' && h) args.push('-vf', `scale_vaapi=w=${w}:h=${h}:format=nv12`, '-c:v', 'h264_vaapi', ...(adaptive ? rate : ['-qp', '23']), '-bf', '0');
  else if (hwType === 'rkmpp' && h) {
    args.push('-vf', rkDec ? `scale_rkrga=w=${w}:h=${h}:format=nv12${lib.hw.dec.afbc ? ':afbc=1' : ''}` : `scale=${w}:${h}:flags=fast_bilinear,format=nv12`,
      ...lib.hw.enc, ...rate, '-g', '96', '-profile:v', 'high');
  } else if (full) {
    // On the processor: the fastest settings that still look good at this size, so it keeps ahead of playback
    const big = (src?.w || 0) * (src?.h || 0) > 1920 * 1088 || (src?.bits || 8) > 8 || w > 1280;
    args.push('-c:v', 'libx264', '-preset', big ? 'ultrafast' : 'superfast', ...(adaptive ? ['-tune', 'zerolatency', ...rate] : ['-crf', '23', ...rate.slice(2)]), '-g', '96', '-threads', '0',
      '-vf', `scale='min(${w},iw)':-2:flags=fast_bilinear,format=yuv420p`);
  } else { args.push('-c:v', 'copy'); if (src?.codec === 'hevc') args.push('-tag:v', 'hvc1'); }   // Apple devices only play HEVC tagged hvc1
  // Sound: copied when the device plays it (AAC always; Dolby Digital / Plus when this browser says it can), so surround
  // and quality stay as they are. Otherwise AAC: stereo with the centre (dialogue) channel kept at full level, so voices
  // aren't drowned by music and effects the way a plain downmix does.
  const ch = srcA?.ch || srcA?.channels || 2, codec = srcA?.codec;
  if (!live && !adaptive && (codec === 'aac' || (['ac3', 'eac3'].includes(codec) && ac.includes(codec)))) args.push('-c:a', 'copy');
  else if (adaptive) args.push('-c:a', 'aac', '-ac', '2', '-b:a', '128k');
  else if (ch > 2) args.push('-af', 'aresample=clev=1.0:slev=0.7:lfe_mix_level=0.35:rematrix_maxval=1.0,aformat=channel_layouts=stereo', '-c:a', 'aac', '-b:a', '192k');
  else args.push('-c:a', 'aac', '-ac', '2', '-b:a', '160k');
  return args;
}

// ---- Check playback (admins): try a title's file every way it can be played, for 8 seconds each, and say what happened ----
function tryConvert(input, o, secs = 8) {
  return new Promise((resolve) => {
    const args = [...convertArgs(input, o), '-t', String(secs), '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', 'pipe:1'];
    const t0 = Date.now(); let bytes = 0, err = '', first = 0;
    const p = spawn('nice', ['-n', '5', 'ffmpeg', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => { if (!first) first = Date.now() - t0; bytes += d.length; });
    p.stderr.on('data', (d) => { if (err.length < 3000) err += d; });
    const kill = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 40000);
    p.on('close', (c) => { clearTimeout(kill); const took = (Date.now() - t0) / 1000;
      resolve({ ok: c === 0 && bytes > 2000, bytes, seconds: +took.toFixed(1), speed: +(secs / Math.max(0.1, took)).toFixed(1), firstPictureAfter: first ? +(first / 1000).toFixed(1) : null, error: c === 0 ? '' : (err.trim().split('\n').filter(Boolean).slice(-2).join(' · ') || (c === null ? 'stopped: took longer than 40 seconds' : 'exit code ' + c)) }); });
    p.on('error', (e) => { clearTimeout(kill); resolve({ ok: false, error: e.message }); });
  });
}
// Surround formats the device said it plays (only these two are ever copied as they are)
const soundOk = (x) => String(x || '').split(',').filter((c) => c === 'ac3' || c === 'eac3');
function convertAllowed(res, full, profile) {
  const s = store.get('settings');
  if (!lib.hasFfmpeg) { fail(res, 501, 'ffmpeg is not installed on the server'); return false; }
  if (full && !s.allowFullConvert) { fail(res, 403, 'Full conversion is turned off in Settings'); return false; }
  if (!full && !s.allowRemux) { fail(res, 403, 'Audio conversion is turned off in Settings'); return false; }
  // One conversion per profile: a new seek replaces the old one.
  for (const [k, v] of active.convert) if (v.profile === profile?.id) { v.proc.kill('SIGKILL'); active.convert.delete(k); v.cleanup?.(); }
  if (active.convert.size >= Math.max(0, +s.maxConverting)) { fail(res, 429, `The server is already converting ${active.convert.size} video(s). Try again shortly, or raise the limit in Settings.`); return false; }
  return true;
}
// Fragmented MP4 piped straight to the browser (Chrome, Edge, Firefox, Android)
function convert(req, res, input, opts) {
  const { full = false, live = false, profile } = opts;
  if (!convertAllowed(res, full, profile)) return;
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
  const key = {}; let proc = null, closed = false;
  // step 0: the video engine decodes and encodes · 1: the processor decodes, the engine encodes · 2: the processor does it all
  const start = (step) => {
    const noHwDec = step >= 1, noHw = step >= 2, canRetry = full && !live && !!lib.hw && step < 2;
    // Dolby sound copied as it is can only be packaged once its first piece has been seen (delay_moov)
    const dolby = !live && ['ac3', 'eac3'].includes(opts.srcA?.codec) && (opts.ac || []).includes(opts.srcA.codec);
    const args = [...convertArgs(input, { ...opts, noHwDec, noHw }), '-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof' + (dolby ? '+delay_moov' : ''), '-frag_duration', opts.adaptive ? '500000' : '1000000', 'pipe:1'];
    const me = spawn('nice', ['-n', full && (!lib.hw || noHw) ? '10' : '5', 'ffmpeg', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    proc = me; active.convert.set(key, { proc: me, profile: profile?.id, full, live });
    let err = '', sent = 0, retried = false;
    me.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
    me.stdout.on('data', (d) => { sent += d.length; if (!res.write(d)) { me.stdout.pause(); res.once('drain', () => me.stdout.resume()); } });
    const retry = (why) => { if (retried || closed) return; retried = true; clearTimeout(slow); try { me.kill('SIGKILL'); } catch {} log(`${lib.hw.name}: ${why}; trying ${step === 0 ? 'with the processor decoding' : 'on the processor only'}`); start(step + 1); };
    // Nothing at all after 10 seconds: the engine is stuck on this file. Don't leave the picture black.
    const slow = canRetry ? setTimeout(() => { if (!sent) retry('no picture after 10 seconds'); }, 10000) : null;
    me.on('close', (c) => {
      clearTimeout(slow);
      if (closed || retried) return;
      if (c && !sent && canRetry) return retry('could not convert this file (' + (err.trim().split('\n').pop() || 'error ' + c) + ')');
      active.convert.delete(key); if (c && err) log('ffmpeg:', err.trim().split('\n').pop()); res.end();
    });
    me.on('error', () => { clearTimeout(slow); if (!closed && !retried) { active.convert.delete(key); res.end(); } });
  };
  res.on('close', () => { closed = true; try { proc?.kill('SIGKILL'); } catch {} active.convert.delete(key); });
  start(full && lib.hw?.type === 'rkmpp' && lib.hw.dec ? 0 : full && lib.hw ? 1 : 2);
}
// HLS for Safari / iPhone / iPad: Apple's players need a playlist of small files they can fetch in pieces,
// not one endless stream. Segments go to the data folder, a little ahead of playback, and are deleted when you stop.
const HLS_DIR = path.join(DATA, 'cache', 'hls');
const hlsSessions = new Map();   // session id -> { dir, profile, last, key }
try { fs.rmSync(HLS_DIR, { recursive: true, force: true }); } catch {}
function startHLS(req, res, input, opts) {
  const { full = false, live = false, profile } = opts;
  if (!convertAllowed(res, full, profile)) return;
  const sid = crypto.randomBytes(9).toString('hex'), dir = path.join(HLS_DIR, sid);
  fs.mkdirSync(dir, { recursive: true });
  const hlsArgs = (noHwDec, noHw = false) => [...convertArgs(input, { ...opts, ac: [], hls: true, noHwDec, noHw }),   // HLS: always AAC sound
    '-f', 'hls', '-hls_time', '4', '-hls_init_time', '1', '-hls_list_size', '0', '-hls_playlist_type', live ? 'event' : 'event',
    '-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', path.join(dir, 'seg%05d.m4s'), '-hls_flags', 'independent_segments', path.join(dir, 'index.m3u8')];
  let proc = spawn('nice', ['-n', full && !lib.hw ? '10' : '5', 'ffmpeg', ...hlsArgs(false)], { stdio: ['ignore', 'ignore', 'pipe'] });
  const key = {};
  const cleanup = () => { try { proc.kill('SIGKILL'); } catch {} active.convert.delete(key); hlsSessions.delete(sid); fs.rm(dir, { recursive: true, force: true }, () => {}); };
  active.convert.set(key, { proc, profile: profile?.id, full, live, cleanup });
  hlsSessions.set(sid, { dir, profile: profile?.id, last: Date.now(), key, proc, cleanup });
  const watch = (p, noHwDec) => {
    let err = ''; p.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
    p.on('close', (c) => {
      if (!hlsSessions.has(sid) || p !== proc) return;      // a replaced (stuck) attempt
      const made = fs.existsSync(path.join(dir, 'init.mp4'));
      // The video engine couldn't read this file: start again with the processor decoding (same playlist address)
      if (c && c !== 255 && !made && !noHwDec && full && lib.hw?.type === 'rkmpp') {
        log('video engine could not decode this file, decoding on the processor:', err.trim().split('\n').pop());
        proc = spawn('nice', ['-n', '5', 'ffmpeg', ...hlsArgs(true)], { stdio: ['ignore', 'ignore', 'pipe'] });
        active.convert.set(key, { proc, profile: profile?.id, full, live, cleanup }); const h = hlsSessions.get(sid); if (h) h.proc = proc;
        proc.on('error', cleanup); return watch(proc, true);
      }
      active.convert.delete(key); if (c && c !== 255 && err) log('ffmpeg (hls):', err.trim().split('\n').pop());
    });
  };
  watch(proc, false);
  proc.on('error', cleanup);
  // The video engine hangs on this file (nothing after 12 s): start again on the processor only.
  if (full && !live && lib.hw) setTimeout(() => {
    if (!hlsSessions.has(sid) || fs.existsSync(path.join(dir, 'init.mp4'))) return;
    log(`${lib.hw.name}: no picture after 12 seconds; converting on the processor only`);
    const old = proc; hlsSessions.delete(sid); try { old.kill('SIGKILL'); } catch {}
    hlsSessions.set(sid, { dir, profile: profile?.id, last: Date.now(), key, proc: null, cleanup });
    proc = spawn('nice', ['-n', '10', 'ffmpeg', ...hlsArgs(true, true)], { stdio: ['ignore', 'ignore', 'pipe'] });
    hlsSessions.get(sid).proc = proc; active.convert.set(key, { proc, profile: profile?.id, full, live, cleanup });
    proc.on('error', cleanup); watch(proc, true);
  }, 12000).unref();
  json(res, { url: `/hls/${sid}/index.m3u8` });
}
// Forget HLS sessions nobody has asked for in 90 seconds (stopped, closed the tab, or seeked elsewhere)
setInterval(() => { for (const [, h] of hlsSessions) if (Date.now() - h.last > 90000) h.cleanup(); }, 30000).unref();

// ---------------- live TV (M3U playlist, e.g. from an HDHomeRun tuner) ----------------
let liveCache = { at: 0, url: '', channels: [] };
async function liveChannels() {
  const url = store.get('settings').liveM3u;
  if (!url) return [];
  if (liveCache.url === url && Date.now() - liveCache.at < 10 * 60000) return liveCache.channels;
  try {
    if (!/^https?:/i.test(url) || !SEC.streamURLOK(url)) throw new Error('the channel list must be an http(s) address on your network');
    const r = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    const text = (await r.text()).slice(0, 2e6);
    const ch = []; let cur = null;
    for (const line of text.split(/\r?\n/)) {
      if (line.startsWith('#EXTINF')) { const name = line.split(',').slice(1).join(',').trim(); const num = (line.match(/tvg-chno="([^"]+)"/) || line.match(/channel-number="([^"]+)"/) || [])[1]; const logo = (line.match(/tvg-logo="([^"]+)"/) || [])[1]; cur = { name, num: num || '', logo: logo || '' }; }
      else if (line && !line.startsWith('#') && cur) { cur.url = line.trim(); if (SEC.streamURLOK(cur.url)) ch.push(cur); cur = null; }
    }
    liveCache = { at: Date.now(), url, channels: ch };
  } catch (e) { log('live playlist failed:', e.message); liveCache = { at: Date.now(), url, channels: [] }; }
  return liveCache.channels;
}

// ---------------- requests fulfilled by new files ----------------
const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|a|an)\b/g, '').trim();
lib.onScan = () => {
  prepare.afterScan();
  ident.afterScan();     // first: put back real titles found earlier, so posters are looked up under them
  online.afterScan();
  translator.afterScan();
  const reqs = store.get('requests'); let changed = false;
  for (const r of reqs) {
    if (r.status === 'arrived') continue;
    const n = norm(r.title);
    const hit = cat.shared({ maturity: 18 }).find((t) => norm(t.title) === n || (n.length > 4 && norm(t.title).includes(n)));
    if (hit) { r.status = 'arrived'; r.itemId = hit.id; r.arrivedAt = Date.now(); changed = true; log(`request arrived: ${r.title}`); }
  }
  if (changed) store.save('requests');
};

// ---------------- routes ----------------
const routes = [];
const route = (method, pattern, fn, opt = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), fn, opt });

route('GET', '/api/state', (req, res, { profile }) => json(res, {
  serverName: store.get('settings').serverName, profiles: store.get('profiles').map(pubProfile), profile: profile ? pubProfile(profile) : null,
  prefs: profile ? store.user(profile.id).prefs : null, hasFfmpeg: lib.hasFfmpeg, scanning: lib.scanning, lastScan: lib.lastScan,
  // Only admins learn that private sections exist, and only admins see folder paths.
  libraries: lib.libs.filter((l) => l.type !== 'private' || profile?.admin).map((l) => ({ name: l.name, type: l.type, path: profile?.admin ? l.path : '', ok: fs.existsSync(l.path), count: lib.all().filter((i) => i.lib === l.name && i.type !== 'episode').length })),
  live: !!store.get('settings').liveM3u, httpsPort: httpsOn ? HTTPS_PORT : null, translateOn: !!store.get('settings').translate?.on,
  house: !!PASSWORD,
  remoteAddress: profile?.admin ? store.get('settings').remoteAddress || '' : undefined,
  security: { password: !!PASSWORD, remote: SEC.isRemote(req), adminsWithoutPin: store.get('profiles').filter((p) => p.admin && !p.pin).map((p) => p.name), profilesWithoutPin: store.get('profiles').filter((p) => !p.pin && !p.kids).length },
  convert: { remux: !!store.get('settings').allowRemux && lib.hasFfmpeg, full: !!store.get('settings').allowFullConvert && lib.hasFfmpeg, hw: !!lib.hw, engine: lib.hw?.name || 'processor', engineFull: !!lib.hw?.dec || lib.hw?.type === 'vaapi', engineNote: profile?.admin && !lib.hw ? (lib.hwNotes || []).slice(-1)[0] || '' : '',
    prepare: profile?.admin ? { auto: !!store.get('settings').prepareAuto, limitGB: store.get('settings').prepareMaxGB || 500, usedGB: +(prepare.usedBytes() / 1e9).toFixed(1), queued: prepare.q.length, working: prepare.job ? { title: lib.get(prepare.job.id)?.title || '', pct: prepare.job.pct, paused: prepare.paused } : null, ready: Object.values(store.get('ready')).filter((r) => r.state === 'ready').length } : null }
}), { open: true });

route('POST', '/api/profiles', async (req, res, { profile }) => {
  const profiles = store.get('profiles'); const b = await body(req);
  if (profiles.length && !isAdmin(profile)) return fail(res, 403, 'Only a grown-up profile with admin rights can add profiles');
  if (!b.name?.trim()) return fail(res, 400, 'Name is required');
  const p = { id: crypto.randomBytes(6).toString('hex'), name: b.name.trim().slice(0, 30), color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#3B6E8F', maturity: [7, 13, 16, 18].includes(+b.maturity) ? +b.maturity : 18, kids: !!b.kids, admin: profiles.length === 0 || (!!b.admin && !b.kids), pin: b.pin ? hashPin(String(b.pin)) : null };
  if (p.kids) p.maturity = Math.min(p.maturity, 7);
  profiles.push(p); store.save('profiles');
  const extra = profiles.length === 1 ? { 'Set-Cookie': `lf_profile=${sign(p.id)}; ${SEC.cookieFlags(req)}` } : {};
  send(res, 200, JSON.stringify(pubProfile(p)), 'application/json', extra);
}, { open: true });

route('PUT', '/api/profiles/:id', async (req, res, { profile, params }) => {
  const p = store.get('profiles').find((x) => x.id === params.id); if (!p) return fail(res, 404, 'No such profile');
  if (!isAdmin(profile) && profile?.id !== p.id) return fail(res, 403, 'Not allowed');
  const b = await body(req);
  if (b.name) p.name = String(b.name).slice(0, 30);
  if (/^#[0-9a-f]{6}$/i.test(b.color || '')) p.color = b.color;
  if (isAdmin(profile)) {
    if ([7, 13, 16, 18].includes(+b.maturity)) p.maturity = +b.maturity;
    if ('kids' in b) p.kids = !!b.kids;
    if ('admin' in b && p.id !== profile.id) p.admin = !!b.admin && !p.kids;
    if (p.kids) p.maturity = Math.min(p.maturity, 7);
  }
  if ('pin' in b) p.pin = b.pin ? hashPin(String(b.pin)) : null;
  store.save('profiles'); json(res, pubProfile(p));
});
route('DELETE', '/api/profiles/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Only admins can remove profiles');
  if (params.id === profile.id) return fail(res, 400, 'You can\u2019t remove the profile you are using');
  store.set('profiles', store.get('profiles').filter((p) => p.id !== params.id));
  delete store.get('userdata')[params.id]; store.save('userdata'); json(res, { ok: true });
});
const pinThrottle = new SEC.Throttle(5);
const pwThrottle = new SEC.Throttle(5);
route('POST', '/api/select', async (req, res) => {
  const b = await body(req); const p = store.get('profiles').find((x) => x.id === b.id);
  if (!p) return fail(res, 404, 'No such profile');
  if (p.pin) {
    const wait = pinThrottle.blocked(p.id + '|' + SEC.clientIP(req));
    if (wait) return fail(res, 429, `Too many wrong PINs. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? 's' : ''}.`);
    if (!SEC.sameSecret(hashPin(String(b.pin || '')), p.pin, secret())) { pinThrottle.fail(p.id + '|' + SEC.clientIP(req)); log(`wrong PIN for profile ${p.name} from ${SEC.clientIP(req)}`); return fail(res, 401, 'Wrong PIN'); }
    pinThrottle.ok(p.id + '|' + SEC.clientIP(req));
  }
  send(res, 200, JSON.stringify(pubProfile(p)), 'application/json', { 'Set-Cookie': `lf_profile=${sign(p.id)}; ${SEC.cookieFlags(req)}` });
}, { open: true });

route('GET', '/api/home', (req, res, { profile }) => {
  const h = cat.home(profile); const u = store.user(profile.id);
  h.notices = store.get('requests').filter((r) => r.status === 'arrived' && u.reminders.includes(r.id)).map((r) => ({ id: r.id, title: r.title, itemId: r.itemId }));
  json(res, h);
});
route('GET', '/api/folder/:id', (req, res, { profile, params }) => {
  const n = lib.nodes.get(params.id); if (!n || !privateOk(profile, n)) return fail(res, 404, 'Not found');
  json(res, { ...cat.folderView(n.id, profile), profile: folderProfile(n, profile) });
});
// ---- a model's profile on her folder in a private section: her own pages (you add them), a photo, a short note ----
// Kept per folder (by its path), only on this server. Lumenflix never looks people up on social media by itself.
if (!store.get('socials')) store.set('socials', {});
const socialKey = (n) => { const show = lib.get(n.showId); return (show?.lib || '') + ':' + path.relative(lib.libs.find((l) => l.name === show?.lib)?.path || '', n.dir); };
function folderProfile(n, profile) {
  const saved = store.get('socials')[socialKey(n)] || null;
  const name = personName(n.name);
  if (!saved && !name) return null;                       // "Favorites", "2024"...: not a person
  const links = (saved?.links || []).map((url) => ({ url, site: socialKind(url) })).filter((l) => l.site);
  const have = new Set(links.map((l) => l.url));
  const suggested = profile?.admin && name ? ident.linksOf(name).filter((u) => !have.has(u)).map((url) => ({ url, site: socialKind(url) })).filter((l) => l.site) : [];
  const pic = saved?.photo && lib.pics.get(saved.photo) ? saved.photo : null;
  return { name: saved?.name || name || n.name, bio: saved?.bio || '', links, suggested,
    photo: pic ? `/img/${pic}/thumb` : name && ident.photoOf(name) ? `/img/${n.id}/profile` : null, photoId: pic };
}
route('PUT', '/api/folder/:id/profile', async (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const n = lib.nodes.get(params.id); if (!n || !privateOk(profile, n)) return fail(res, 404, 'Not found');
  const b = await body(req);
  const links = [...new Set((Array.isArray(b.links) ? b.links : []).map((u) => String(u || '').trim()).filter(Boolean))].slice(0, 12);
  for (const u of links) if (u.length > 300 || !socialKind(u)) return fail(res, 400, `Use full https addresses, like https://www.instagram.com/name (this one isn\u2019t: ${u.slice(0, 60)})`);
  const photo = b.photo && lib.pics.get(b.photo)?.showId === n.showId ? b.photo : null;
  const rec = { name: String(b.name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60), bio: String(b.bio || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 600), links, photo };
  const all = store.get('socials'), k = socialKey(n);
  if (!rec.links.length && !rec.bio && !rec.photo && !rec.name) delete all[k]; else all[k] = rec;
  store.save('socials');
  json(res, folderProfile(n, profile));
});
// Her profile photo from ThePornDB (memory only, like every private picture)
route('GET', '/img/:id/profile', async (req, res, { profile, params }) => {
  const n = lib.nodes.get(params.id); if (!n || !privateOk(profile, n)) return fail(res, 404, 'Not found');
  const name = personName(n.name); const url = name && ident.photoOf(name); if (!url) return fail(res, 404, 'No image');
  const k = 'person:' + url; let buf = memThumbs.get(k);
  if (!buf) { buf = await online.fetchImage(url); if (buf) memThumbs.set(k, buf); }
  return buf ? send(res, 200, buf, 'image/jpeg', { 'Cache-Control': 'private, no-store' }) : fail(res, 404, 'No image');
});
route('GET', '/pic/:id', (req, res, { profile, params }) => {
  const p = lib.pics.get(params.id); if (!p || !privateOk(profile, p)) return fail(res, 404, 'Not found');
  serveFile(req, res, p.path, null, { cache: 'private, no-store' });
});
route('GET', '/api/libhome', (req, res, { profile, q }) => json(res, cat.libHome(profile, q.get('lib'))));
route('GET', '/api/browse', (req, res, { profile, q }) => json(res, cat.browse(profile, q.get('type'), q.get('genre'), q.get('sort'), q.get('lib'))));
route('GET', '/api/item/:id', (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it) return fail(res, 404, 'Not found');
  const check = it.type === 'episode' ? lib.get(it.showId) || it : it;
  if (check.private && !profile?.admin) return fail(res, 404, 'Not found');      // don't even say a private video exists
  if (!cat.canSee(check, profile)) return fail(res, 403, 'Not available on this profile');
  const o = cat.pub(it, profile, undefined, true);
  if (it.type === 'show' && it.private && o.folder && lib.nodes.get(it.root)) o.folder.profile = folderProfile(lib.nodes.get(it.root), profile);
  json(res, o);
});
route('GET', '/api/search', (req, res, { profile, q }) => json(res, cat.search(profile, q.get('q'), Object.fromEntries(['type', 'audio', 'subs', 'access', 'maxRating', 'maxMin', 'genre'].map((k) => [k, q.get(k) || null])))));
route('GET', '/api/facets', (req, res, { profile }) => json(res, cat.facets(profile)));

route('POST', '/api/progress', async (req, res, { profile }) => {
  const b = await body(req); const it = lib.get(b.id); if (!it?.file) return fail(res, 404, 'Not found');
  const u = store.user(profile.id); const pos = Math.max(0, +b.pos || 0), dur = Math.max(0, +b.dur || 0);
  const prev = u.progress[it.id];
  const done = dur > 0 && (pos / dur > 0.92 || dur - pos < 120 && dur > 600);
  u.progress[it.id] = { pos: done ? 0 : pos, dur, done, updated: Date.now() };
  if (done && !prev?.done) store.get('plays').push({ id: it.id, showId: it.showId || null, profile: profile.id, at: Date.now() });
  if (!it.runtime && dur) it.runtime = Math.round(dur / 60);
  const plays = store.get('plays'); if (plays.length > 5000) plays.splice(0, plays.length - 5000);
  store.save('plays'); store.touchUser(); json(res, { ok: true, done });
});
route('POST', '/api/admin/playcheck/:id', async (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const it = lib.get(params.id); if (!it?.file) return fail(res, 404, 'Not found');
  if (!lib.hasFfmpeg) return json(res, { error: 'ffmpeg is missing from this container' });
  const base = { src: it.probe?.v, srcA: it.probe?.a?.[0], audio: 0, maxW: 1920, t: Math.min(60, Math.floor((it.probe?.dur || 0) / 3)) };
  const out = { file: path.basename(it.file.path), size: it.file.size, probe: { video: it.probe?.v || null, audio: (it.probe?.a || []).map((a) => `${a.codec} ${a.ch}ch`), length: it.probe?.dur || 0 },
    plan: cat.playbackPlan(it), engine: lib.hw ? `${lib.hw.name}${lib.hw.dec ? ' (decode + encode)' : ' (encode)'}` : 'none (processor)', engineNote: lib.hwNotes?.slice(-1)[0] || '', tests: [] };
  try { fs.accessSync(it.file.path, fs.constants.R_OK); } catch (e) { out.tests.push({ name: 'Read the file', ok: false, error: e.message }); return json(res, out); }
  out.tests.push({ name: 'Repackage (picture copied, sound converted)', ...await tryConvert(it.file.path, { ...base }) });
  if (lib.hw?.type === 'rkmpp' && lib.hw.dec) out.tests.push({ name: 'Convert on the video engine', ...await tryConvert(it.file.path, { ...base, full: true }) });
  if (lib.hw) out.tests.push({ name: 'Convert: processor decodes, video engine encodes', ...await tryConvert(it.file.path, { ...base, full: true, noHwDec: true }) });
  out.tests.push({ name: 'Convert on the processor only', ...await tryConvert(it.file.path, { ...base, full: true, noHw: true }) });
  log('playback check', out.file, out.tests.map((t) => `${t.name}: ${t.ok ? t.speed + 'x' : 'FAILED ' + t.error}`).join(' | '));
  json(res, out);
});
route('POST', '/api/watched/:id', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const b = await body(req); const u = store.user(profile.id);
  const ids = it.type === 'show' ? it.episodeIds : [it.id];
  for (const x of ids) { if (b.watched === false) delete u.progress[x]; else u.progress[x] = { pos: 0, dur: lib.get(x).probe?.dur || 0, done: true, updated: Date.now() }; }
  store.touchUser(); json(res, { ok: true });
});
route('POST', '/api/continue/:id/remove', (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const u = store.user(profile.id); const key = it.showId || it.id;
  u.dismissed[key] = Date.now(); store.touchUser(); json(res, { ok: true, key });
});
route('POST', '/api/continue/:id/restore', (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const u = store.user(profile.id); delete u.dismissed[it.showId || it.id]; store.touchUser(); json(res, { ok: true });
});
route('POST', '/api/list/:id', (req, res, { profile, params }) => {
  const u = store.user(profile.id); const i = u.list.indexOf(params.id);
  if (i > -1) u.list.splice(i, 1); else if (seesId(profile, params.id)) u.list.unshift(params.id); else return fail(res, 404, 'Not found');
  store.touchUser(); json(res, { inList: i === -1 });
});
route('POST', '/api/rate/:id', async (req, res, { profile, params }) => {
  if (!seesId(profile, params.id)) return fail(res, 404, 'Not found');
  const b = await body(req); const u = store.user(profile.id); const r = [-1, 1, 2].includes(+b.r) ? +b.r : 0;
  if (r && u.ratings[params.id] !== r) u.ratings[params.id] = r; else delete u.ratings[params.id];
  store.touchUser(); json(res, { myRating: u.ratings[params.id] || 0 });
});
route('POST', '/api/moments', async (req, res, { profile }) => {
  const b = await body(req); if (!lib.get(b.id)) return fail(res, 404, 'Not found');
  const u = store.user(profile.id); u.moments.unshift({ id: b.id, t: Math.floor(+b.t || 0), at: Date.now(), mid: crypto.randomBytes(4).toString('hex') });
  u.moments = u.moments.slice(0, 200); store.touchUser(); json(res, { ok: true });
});
route('DELETE', '/api/moments/:mid', (req, res, { profile, params }) => { const u = store.user(profile.id); u.moments = u.moments.filter((m) => m.mid !== params.mid); store.touchUser(); json(res, { ok: true }); });
route('PUT', '/api/prefs', async (req, res, { profile }) => { const b = await body(req); const u = store.user(profile.id); if ('autoplayNext' in b) u.prefs.autoplayNext = !!b.autoplayNext; if ('forcedSubs' in b) u.prefs.forcedSubs = !!b.forcedSubs; if (b.subLang !== undefined) u.prefs.subLang = String(b.subLang || ''); if (b.subSize) u.prefs.subSize = String(b.subSize); store.touchUser(); json(res, u.prefs); });

// Remove something from your viewing history (and Continue watching); for a show, all of its episodes.
route('DELETE', '/api/history/:id', (req, res, { profile, params }) => {
  const u = store.user(profile.id), it = lib.get(params.id); if (!it || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const ids = it.type === 'show' ? [it.id, ...(it.episodeIds || [])] : [it.id];
  for (const id of ids) delete u.progress[id];
  store.touchUser(); json(res, { ok: true });
});
// "Play something": a random pick you haven't finished, leaning towards genres you've liked.
route('GET', '/api/surprise', (req, res, { profile }) => {
  const u = store.user(profile.id);
  const liked = new Map();
  for (const [id, r] of Object.entries(u.ratings)) { const i = lib.get(id); if (i && r > 0) for (const g of i.genres || []) liked.set(g, (liked.get(g) || 0) + r); }
  const pool = cat.shared(profile).filter((i) => (i.type === 'movie' || i.type === 'show') && u.ratings[i.id] !== -1 && !u.progress[i.id]?.done);
  if (!pool.length) return fail(res, 404, 'Nothing to pick from yet');
  const w = pool.map((i) => 1 + (i.genres || []).reduce((a, g) => a + (liked.get(g) || 0), 0));
  let r = Math.random() * w.reduce((a, b) => a + b, 0), pick = pool[0];
  for (let k = 0; k < pool.length; k++) { r -= w[k]; if (r <= 0) { pick = pool[k]; break; } }
  json(res, { id: pick.id, title: pick.title });
});
// Hide a title from chosen profiles (like Netflix's title restrictions). Admins only.
route('GET', '/api/block/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  json(res, { profiles: store.get('profiles').filter((p) => p.id !== profile.id).map((p) => ({ id: p.id, name: p.name, kids: !!p.kids, hidden: !!p.blocked?.includes(params.id) })) });
});
route('PUT', '/api/block/:id', async (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  if (!lib.get(params.id)) return fail(res, 404, 'Not found');
  const b = await body(req), hide = new Set(Array.isArray(b.profiles) ? b.profiles.map(String) : []);
  for (const p of store.get('profiles')) {
    if (p.id === profile.id) continue;
    p.blocked = (p.blocked || []).filter((x) => x !== params.id);
    if (hide.has(p.id)) p.blocked.push(params.id);
  }
  store.save('profiles'); json(res, { ok: true, hidden: hide.size });
});
// Muted preview for the home page's top banner: only files the browser plays as they are (no NAS work).
route('GET', '/api/preview/:id', (req, res, { profile, params }) => {
  let it = lib.get(params.id); if (!it || !canPlay(profile, it) || it.private) return fail(res, 404, 'Not found');
  if (it.type === 'show') it = cat.episodesOf(it)[0];
  if (!it?.file || cat.playbackPlan(it).mode !== 'direct') return fail(res, 404, 'No preview');
  const dur = it.probe?.dur || 0;
  json(res, { src: `/stream/${it.id}`, start: dur > 600 ? Math.round(dur * 0.22) : Math.round(dur * 0.1) });
});
route('GET', '/api/my', (req, res, { profile }) => {
  const u = store.user(profile.id), top = cat.top10();
  const P = (i) => cat.pub(i, profile, top);
  const ok = (i) => i && cat.canSee(i.type === 'episode' ? lib.get(i.showId) || i : i, profile);
  const history = Object.entries(u.progress).filter(([, p]) => p.done).sort((a, b) => b[1].updated - a[1].updated).map(([id, p]) => ({ it: lib.get(id), at: p.updated })).filter((x) => ok(x.it)).slice(0, 20).map((x) => ({ ...P(x.it), watchedAt: x.at }));
  const reqs = store.get('requests');
  json(res, {
    list: u.list.map((id) => lib.get(id)).filter(ok).map(P),
    continue: cat.continueWatching(profile).map((id) => P(lib.get(id))),
    moments: u.moments.map((m) => ({ ...m, item: ok(lib.get(m.id)) ? P(lib.get(m.id)) : null })).filter((m) => m.item),
    reminders: reqs.filter((r) => u.reminders.includes(r.id)),
    history
  });
});
route('GET', '/api/newhot', async (req, res, { profile }) => {
  const top = cat.top10(), u = store.user(profile.id); const P = (i) => cat.pub(i, profile, top);
  const week = Date.now() - 7 * 86400000;
  const arrived = cat.shared(profile).filter((t) => t.added > week).sort((a, b) => b.added - a.added).slice(0, 30).map(P);
  const newEps = lib.all('episode').filter((e) => !e.private && e.added > week && lib.get(e.showId) && cat.canSee(lib.get(e.showId), profile) && lib.get(e.showId).firstAdded < e.added - 3600000).sort((a, b) => b.added - a.added).slice(0, 20).map(P);
  const requests = store.get('requests').filter((r) => r.status !== 'arrived' || r.arrivedAt > week).map((r) => ({ ...r, remind: u.reminders.includes(r.id), byName: store.get('profiles').find((p) => p.id === r.by)?.name || '' }));
  json(res, { arrived, newEpisodes: newEps, requests, top10: top.map((id) => lib.get(id)).filter((i) => i && cat.canSee(i, profile)).map(P), live: profile.kids ? [] : (await liveChannels()).map((c, i) => ({ i, name: c.name, num: c.num, logo: c.logo })) });
});
route('POST', '/api/requests', async (req, res, { profile }) => {
  const b = await body(req); if (!b.title?.trim()) return fail(res, 400, 'Title is required');
  const r = { id: crypto.randomBytes(5).toString('hex'), title: b.title.trim().slice(0, 120), type: ['movie', 'show'].includes(b.type) ? b.type : 'movie', note: String(b.note || '').slice(0, 300), by: profile.id, at: Date.now(), status: 'waiting', expected: /^\d{4}-\d{2}-\d{2}$/.test(b.expected || '') ? b.expected : '' };
  store.get('requests').push(r); store.save('requests');
  const u = store.user(profile.id); u.reminders.push(r.id); store.touchUser();
  lib.onScan(); json(res, r);
});
route('DELETE', '/api/requests/:id', (req, res, { profile, params }) => {
  const r = store.get('requests').find((x) => x.id === params.id); if (!r) return fail(res, 404, 'Not found');
  if (!isAdmin(profile) && r.by !== profile.id) return fail(res, 403, 'Not allowed');
  store.set('requests', store.get('requests').filter((x) => x.id !== params.id)); json(res, { ok: true });
});
route('POST', '/api/remind/:id', (req, res, { profile, params }) => {
  const u = store.user(profile.id); const i = u.reminders.indexOf(params.id);
  if (i > -1) u.reminders.splice(i, 1); else u.reminders.push(params.id);
  store.touchUser(); json(res, { remind: i === -1 });
});
route('GET', '/api/clips', (req, res, { profile, q }) => {
  const scope = q.get('scope');
  let pool = lib.all().filter((i) => i.file && (i.probe?.dur || (i.runtime || 0) * 60) > 120);
  pool = pool.filter((i) => !i.private && cat.canSee(i.type === 'episode' ? lib.get(i.showId) || i : i, profile));
  if (scope === 'home') pool = pool.filter((i) => i.type === 'video');
  else if (scope === 'list') { const l = new Set(store.user(profile.id).list); pool = pool.filter((i) => l.has(i.id) || l.has(i.showId)); }
  else pool = pool.filter((i) => i.type !== 'video');
  // one clip per show, shuffled
  const seen = new Set(); pool.sort(() => Math.random() - 0.5);
  const top = cat.top10();
  const out = pool.filter((i) => { const k = i.showId || i.id; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 20).map((i) => {
    const d = i.probe?.dur || i.runtime * 60; const start = Math.floor(d * (0.15 + Math.random() * 0.6));
    return { item: cat.pub(i, profile, top), start, len: 30, playback: cat.playbackPlan(i) };
  });
  json(res, out);
});
route('POST', '/api/format/:id', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  if (profile.kids) return fail(res, 403, 'Not allowed');
  const b = await body(req); const f = store.get('formats');
  if (b.clear) delete f[it.id];
  else if (['flat', 'equi360', 'equi180', 'fisheye180'].includes(b.projection) && ['mono', 'sbs', 'tb'].includes(b.stereo)) f[it.id] = { projection: b.projection, stereo: b.stereo, swap: !!b.swap };
  else return fail(res, 400, 'Unknown format');
  store.save('formats'); json(res, cat.vrInfo(it));
});
route('POST', '/api/markers/:id', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  if (profile.kids) return fail(res, 403, 'Not allowed');
  const key = it.type === 'episode' ? it.showId : it.id; const b = await body(req);
  const m = store.get('markers');
  if (b.clear) delete m[key]; else m[key] = { introStart: Math.max(0, +b.introStart || 0), introEnd: Math.max(0, +b.introEnd || 0) };
  store.save('markers'); json(res, m[key] || {});
});

const mask = (k) => (k ? '••••' + k.slice(-4) : '');
const pubSettings = () => { const { secret: _, tmdbKey, osKey, tpdbKey, ...s } = store.get('settings'); return { ...s, tmdbKey: mask(tmdbKey), osKey: mask(osKey), tpdbKey: mask(tpdbKey), ocrAvailable: ident.ocr }; };
route('GET', '/api/settings', (req, res, { profile }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); json(res, pubSettings()); });
route('PUT', '/api/settings', async (req, res, { profile }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const b = await body(req); const s = store.get('settings');
  for (const k of ['allowRemux', 'allowFullConvert']) if (k in b) s[k] = !!b[k];
  if ('maxConverting' in b) s.maxConverting = Math.max(0, Math.min(4, +b.maxConverting || 0));
  if ('scanMinutes' in b) { s.scanMinutes = Math.max(0, Math.min(1440, +b.scanMinutes || 0)); schedule(); }
  if ('liveM3u' in b) { const v = String(b.liveM3u || '').trim(); if (v && (!/^https?:\/\//i.test(v) || !SEC.streamURLOK(v))) return fail(res, 400, 'Use the http address of your tuner\u2019s channel list, e.g. http://192.168.1.50/lineup.m3u'); s.liveM3u = v; liveCache.at = 0; }
  if (b.serverName) s.serverName = String(b.serverName).slice(0, 40);
  if ('onlineMeta' in b) s.onlineMeta = !!b.onlineMeta;
  if ('remoteAddress' in b) { const v = String(b.remoteAddress || '').trim().replace(/\/+$/, ''); if (v && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(v)) return fail(res, 400, 'Use an https address, e.g. https://app-8787-yourname.us14.ugdocker.link'); s.remoteAddress = v; }
  // Keys are kept only in the server's settings file and are never sent back in full.
  for (const k of ['tmdbKey', 'osKey', 'tpdbKey']) if (k in b && !String(b[k]).startsWith('••••')) { const v = String(b[k] || '').trim(); if (/[^\x21-\x7e]/.test(v)) return fail(res, 400, 'That key has characters a key never has'); s[k] = v.slice(0, 400); }
  for (const k of ['adultLookup', 'ocrTitles', 'folderCast', 'prepareAuto']) if (k in b) s[k] = !!b[k];
  if ('prepareMaxGB' in b) s.prepareMaxGB = Math.max(10, Math.min(100000, Math.round(+b.prepareMaxGB) || 500));
  store.save('settings');
  if ('onlineMeta' in b || 'tmdbKey' in b) online.afterScan();
  if (['osKey', 'tpdbKey', 'adultLookup', 'ocrTitles', 'folderCast', 'prepareAuto'].some((k) => k in b)) lib.scan();
  json(res, pubSettings());
});
// ---- foreign-language subtitles made on the NAS (admins) ----
route('GET', '/api/translate', (req, res, { profile }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); json(res, translator.state()); });
route('PUT', '/api/translate', async (req, res, { profile }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const b = await body(req), s = store.get('settings'), t = { ...(s.translate || {}) };
  if ('model' in b) { if (!['tiny', 'base', 'small'].includes(b.model)) return fail(res, 400, 'Unknown model'); t.model = b.model; }
  if ('auto' in b) t.auto = !!b.auto;
  if ('on' in b) t.on = !!b.on;
  if (t.on && !translator.state().available) return fail(res, 400, 'This Lumenflix image doesn’t include the speech tool. Update Lumenflix (redeploy) and try again.');
  s.translate = t; store.save('settings');
  if (!t.on) translator.stop();
  else { translator.ensureModel(t.model); if (t.auto) translator.enqueueAll(); }
  json(res, translator.state());
});
route('POST', '/api/translate-all', (req, res, { profile }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  if (!translator.cfg().on) return fail(res, 400, 'Turn on foreign-language subtitles first');
  json(res, { added: translator.enqueueAll(), ...translator.state() });
});
route('GET', '/api/translate/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const it = lib.get(params.id); if (!it?.file) return fail(res, 404, 'Not found');
  json(res, { ...translator.statusFor(it), on: !!translator.cfg().on, english: translator.audioIndex(it) != null, hasForced: translator.hasForcedEnglish(it) });
});
route('POST', '/api/translate/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  if (!translator.cfg().on) return fail(res, 400, 'Turn on foreign-language subtitles in Settings first');
  const it = lib.get(params.id); if (!it?.file) return fail(res, 404, 'Not found');
  const why = translator.enqueue(it, true); if (why) return fail(res, 400, why);
  json(res, translator.statusFor(it));
});
route('DELETE', '/api/translate/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const it = lib.get(params.id); if (!it?.file) return fail(res, 404, 'Not found');
  translator.remove(it); json(res, translator.statusFor(it));
});
route('POST', '/api/refresh/:id', (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  let it = lib.get(params.id); if (it?.type === 'episode') it = lib.get(it.showId);
  if (!it || !['movie', 'show'].includes(it.type)) return fail(res, 404, 'Not found');
  if (it.type === 'movie') { delete store.get('idents')[ident.fkey(it)]; store.save('idents'); delete it.ident; }
  online.refresh(it); lib.scan(); json(res, { ok: true });
});
// Set the right title by hand when nothing could find it. Kept per file, like a found title.
route('POST', '/api/identify/:id', async (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const it = lib.get(params.id); if (!it?.file || !['movie', 'episode'].includes(it.type) || (it.type === 'episode' && !it.private)) return fail(res, 404, 'Not found');
  const b = await body(req); const title = String(b.title || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 200);
  if (!title) return fail(res, 400, 'Type a title');
  const year = /^(19|20)\d{2}$/.test(String(b.year || '')) ? +b.year : null;
  const r = it.private ? { kind: 'adult', src: 'set by you', title, performers: String(b.cast || '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 12), studio: String(b.studio || '').slice(0, 80), adultTried: true }
    : { kind: 'movie', src: 'set by you', title, year, osTried: true, ocrTried: true };
  store.get('idents')[ident.fkey(it)] = { ...r, at: Date.now() }; store.save('idents');
  ident.apply(it, r); if (!it.private) online.refresh(it);
  json(res, { ok: true });
});
route('POST', '/api/refresh-all', (req, res, { profile }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); online.refreshAll(); json(res, { ok: true }); });
route('POST', '/api/scan', (req, res, { profile }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); setImmediate(() => lib.scan()); json(res, { ok: true }); });
let cpuPrev = os.cpus().map((c) => c.times);
route('GET', '/api/server', (req, res) => {
  const now = os.cpus().map((c) => c.times); let idle = 0, total = 0;
  now.forEach((t, i) => { const p = cpuPrev[i] || t; const d = Object.keys(t).reduce((s, k) => s + t[k] - p[k], 0); total += d; idle += t.idle - p.idle; });
  cpuPrev = now;
  json(res, {
    cpu: total ? Math.round(100 * (1 - idle / total)) : 0, memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem(), appMem: process.memoryUsage().rss,
    streams: active.direct.size, converting: [...active.convert.values()].map((c) => (c.full ? 'full' : 'audio')),
    queue: { probe: lib.probeQ.length, thumbs: lib.thumbQ.length, online: online.q.length, identify: ident.q.length }, online: { ...online.stats, on: online.on }, identify: { ...ident.stats, ocr: ident.ocrOn, fingerprint: !!ident.osKey, adult: ident.adultOn }, items: lib.items.size, scanning: lib.scanning, lastScan: lib.lastScan
  });
});
route('GET', '/api/live', async (req, res, { profile }) => json(res, profile.kids ? [] : (await liveChannels()).map((c, i) => ({ i, name: c.name, num: c.num, logo: c.logo }))));

// media
const canPlay = (profile, it) => it && cat.canSee(it.type === 'episode' ? lib.get(it.showId) || it : it, profile);
// Private libraries: thumbnails are cut from the video when asked for and kept only in memory, never written to disk.
const memThumbs = new Map(); let memBusy = 0; const memWait = [];
// What a thumbnail is cut from: a picture (folders with pictures, or a picture itself) or a frame of a video.
function thumbSource(x) {
  if (x.path && x.folderId) return { image: x.path, key: 'pic:' + x.path + ':' + x.mtime };          // a picture
  if (x.dir && x.videos) {                                                                        // a folder
    if (x.cover && x.parent) { const p = lib.pics.get(x.cover); if (p) return { image: p.path, key: 'pic:' + p.path + ':' + p.mtime }; }
    const firstVid = (f) => f.videos[0] || f.folders.map(firstVid).find(Boolean);
    const v = lib.get(firstVid(x)); if (v) return thumbSource(v);
    const anyPic = (f) => f.pictures[0] || f.folders.map(anyPic).find(Boolean);
    const p = lib.pics.get(anyPic(x)); return p ? thumbSource(p) : null;
  }
  const src = x.type === 'show' ? lib.get(x.episodeIds[0]) : x;
  return src?.file ? { video: src.file.path, dur: src.probe?.dur || 0, key: src.file.key + ':' + src.file.mtime } : null;
}
async function memThumb(it) {
  const src = thumbSource(it);
  const remote = (it.type === 'episode' && it.remoteThumb) || (it.type === 'show' && lib.get(it.episodeIds?.[0])?.remoteThumb) || null;
  if (remote) {                                  // the studio's own cover picture, kept in memory only
    const rk = 'remote:' + remote;
    if (memThumbs.has(rk)) return memThumbs.get(rk);
    const b = await online.fetchImage(remote);
    if (b) { memThumbs.set(rk, b); while (memThumbs.size > 300) memThumbs.delete(memThumbs.keys().next().value); return b; }
  }
  if (!src || !lib.hasFfmpeg) return null;
  const key = src.key;
  if (memThumbs.has(key)) { const b = memThumbs.get(key); memThumbs.delete(key); memThumbs.set(key, b); return b; }
  if (memBusy >= 2) await new Promise((r) => memWait.push(r));
  memBusy++;
  try {
    const dur = src.dur || 0;
    const grab = (t) => new Promise((resolve) => {
      const input = src.image ? ['-i', src.image] : ['-ss', String(t), '-i', src.video];
      const p = spawn('nice', ['-n', '15', 'ffmpeg', '-v', 'quiet', ...input, '-frames:v', '1', '-vf', src.image ? "scale='min(640,iw)':-2" : THUMB_VF, '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      const chunks = []; p.stdout.on('data', (d) => chunks.push(d));
      const timer = setTimeout(() => p.kill('SIGKILL'), 20000);
      p.on('error', () => { clearTimeout(timer); resolve(null); });
      p.on('close', () => { clearTimeout(timer); const b = Buffer.concat(chunks); resolve(b.length > 500 ? b : null); });
    });
    const buf = src.image ? await grab(0) : (await grab(dur ? Math.floor(dur * 0.15) : 60)) || (await grab(3));
    if (buf) { memThumbs.set(key, buf); while (memThumbs.size > 300) memThumbs.delete(memThumbs.keys().next().value); }
    return buf;
  } finally { memBusy--; memWait.shift()?.(); }
}
// An id this profile may see: a title or video, or a private folder or picture (admins only).
const seesId = (profile, id) => { const it = lib.get(id); if (it) return canPlay(profile, it); const n = lib.nodes.get(id) || lib.pics.get(id); return !!n && privateOk(profile, n); };
const privateOk = (profile, x) => { if (!profile?.admin && (x.private || lib.nodes.has(x.id) || lib.pics.has(x.id))) return false; const show = lib.get(x.showId || (x.type === 'show' ? x.id : null)); return show ? cat.canSee(show, profile) : canPlay(profile, x); };
// Preview pictures for the time bar: a small frame at a moment of the video, made when asked and kept only in
// memory (nothing written to disk). Uses only keyframes, so it's quick even for 4K files.
const atCache = new Map(); let atBusy = 0;
route('GET', '/img/:id/at', async (req, res, { profile, params, q }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it) || !lib.hasFfmpeg) return fail(res, 404, 'Not found');
  const t = Math.max(0, Math.round((+q.get('t') || 0) / 10) * 10);
  const ck = it.id + '|' + it.file.mtime + '|' + t;
  if (atCache.has(ck)) return send(res, 200, atCache.get(ck), 'image/jpeg', { 'Cache-Control': 'private, max-age=86400' });
  if (atBusy >= 2) return fail(res, 503, 'Busy');   // the player simply asks again a moment later
  atBusy++;
  try {
    const buf = await new Promise((resolve) => {
      const p = spawn('nice', ['-n', '5', 'ffmpeg', '-v', 'quiet', '-skip_frame', 'nokey', '-ss', String(t), '-i', it.file.path, '-frames:v', '1', '-vf', 'scale=240:-2', '-q:v', '6', '-f', 'image2', '-c:v', 'mjpeg', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
      const parts = []; p.stdout.on('data', (d) => parts.push(d));
      const k = setTimeout(() => p.kill('SIGKILL'), 8000);
      p.on('close', () => { clearTimeout(k); resolve(parts.length ? Buffer.concat(parts) : null); });
      p.on('error', () => { clearTimeout(k); resolve(null); });
    });
    if (!buf) return fail(res, 404, 'No picture');
    atCache.set(ck, buf); if (atCache.size > 400) atCache.delete(atCache.keys().next().value);
    send(res, 200, buf, 'image/jpeg', { 'Cache-Control': 'private, max-age=86400' });
  } finally { atBusy--; }
});
// Cast photos: movies' from TMDB/TVmaze (saved like posters); private sections' from ThePornDB (memory only).
route('GET', '/img/:id/cast/:n', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); const c = it?.cast?.[+params.n];
  if (!it || !c || !(it.private ? privateOk(profile, it) : canPlay(profile, it) || cat.canSee(it, profile))) return fail(res, 404, 'Not found');
  const url = it.private ? ident.photoOf(c.name) : c.img; if (!url) return fail(res, 404, 'No image');
  if (it.private) {
    const k = 'person:' + url; let b = memThumbs.get(k);
    if (!b) { b = await online.fetchImage(url); if (b) { memThumbs.set(k, b); while (memThumbs.size > 300) memThumbs.delete(memThumbs.keys().next().value); } }
    return b ? send(res, 200, b, 'image/jpeg', { 'Cache-Control': 'private, no-store' }) : fail(res, 404, 'No image');
  }
  const p = await online.ensureImage(online.local(url));
  if (!p || !fs.existsSync(p)) return fail(res, 404, 'No image');
  serveFile(req, res, p, null, { cache: 'private, max-age=86400' });
});
route('GET', '/img/:id/:kind', async (req, res, { profile, params }) => {
  const it = lib.get(params.id) || lib.nodes.get(params.id) || lib.pics.get(params.id); if (!it) return fail(res, 404, 'Not found');
  if (it.private || lib.nodes.has(params.id) || lib.pics.has(params.id)) {
    if (!privateOk(profile, it)) return fail(res, 404, 'Not found');
    const buf = await memThumb(it);
    return buf ? send(res, 200, buf, 'image/jpeg', { 'Cache-Control': 'private, no-store' }) : fail(res, 404, 'No image');
  }
  let p = params.kind === 'poster' ? it.poster : params.kind === 'backdrop' ? it.backdrop : it.thumb;
  if (p && p.includes('#')) p = await online.ensureImage(p);   // web artwork: download once, then cached
  if ((!p || !fs.existsSync(p)) && params.kind === 'thumb' && it.file) p = lib.thumbPath(it);
  if (!p || !fs.existsSync(p)) return fail(res, 404, 'No image');
  serveFile(req, res, p, null, { cache: 'private, max-age=86400' });
});
// The phone-ready copy (see prepare.js): an ordinary seekable MP4, so it plays like any file, also in small pieces over the remote link.
route('GET', '/stream/:id/ready', (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it) || !prepare.ready(it)) return fail(res, 404, 'Not found');
  serveFile(req, res, prepare.out(it), 'video/mp4', { track: true });
});
route('POST', '/api/prepare/:id', async (req, res, { profile, params }) => {
  if (!isAdmin(profile)) return fail(res, 403, 'Admins only');
  const it = lib.get(params.id); if (!it?.file) return fail(res, 404, 'Not found');
  const b = await body(req);
  if (b.action === 'remove') prepare.remove(it);
  else { if (!lib.hasFfmpeg) return fail(res, 400, 'ffmpeg is missing'); store.get('ready')[prepare.key(it)] = { state: 'asked', at: Date.now() }; prepare.enqueue(it.id, true); }
  json(res, prepare.status(it));
});
route('GET', '/stream/:id', (req, res, { profile, params, q }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const headers = q.get('dl') ? { 'Content-Disposition': `attachment; filename="${encodeURIComponent(path.basename(it.file.path))}"` } : {};
  serveFile(req, res, it.file.path, MIME['.' + it.file.ext] === 'video/x-matroska' ? 'video/webm' : null, { track: true, headers });
});
// When the picture is copied as-is (only the sound converted), a stream can only start at a keyframe (a full picture,
// often a few seconds apart). Starting the sound at the exact second you picked while the picture started at the
// keyframe before it put the sound ahead of the picture after every jump. So both start at that keyframe, and the
// player asks where it is so its clock and subtitles match.
const seekCache = new Map();
async function keyframeAt(it, t) {
  if (!(t > 0) || !lib.hasFfmpeg) return Math.max(0, t || 0);
  const ck = it.file.key + '|' + it.file.mtime + '|' + Math.round(t * 100);
  if (seekCache.has(ck)) return seekCache.get(ck);
  const out = await lib.run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', `${Math.max(0, t - 30)}%${t + 0.05}`, '-show_entries', 'packet=pts_time,flags:format=start_time', '-of', 'json', it.file.path], 10000, { fast: true });
  let k = t;
  try {
    const j = JSON.parse(out), st = parseFloat(j.format?.start_time) || 0; let best = null;
    for (const p of j.packets || []) { const x = parseFloat(p.pts_time) - st; if (String(p.flags || '').includes('K') && x <= t + 0.01 && (best == null || x > best)) best = x; }
    if (best != null) k = Math.max(0, Math.round(best * 1000) / 1000);
  } catch {}
  seekCache.set(ck, k); if (seekCache.size > 1000) seekCache.delete(seekCache.keys().next().value);
  return k;
}
route('GET', '/api/seekpoint/:id', async (req, res, { profile, params, q }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  json(res, { t: await keyframeAt(it, Math.max(0, +q.get('t') || 0)) });
});
route('GET', '/stream/:id/convert', async (req, res, { profile, params, q }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const full = q.get('full') === '1', t0 = Math.max(0, +q.get('t') || 0);
  convert(req, res, it.file.path, { adaptive: full && q.get('auto') === '1' && ['854', '1280'].includes(q.get('w')), t: full ? t0 : await keyframeAt(it, t0), audio: +q.get('a') || 0, full: q.get('full') === '1', profile, maxW: Math.max(640, Math.min(3840, +q.get('w') || 1280)), src: it.probe?.v, srcA: it.probe?.a?.[+q.get('a') || 0], ac: soundOk(q.get('ac')) });
});
route('POST', '/stream/:id/hls', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const b = await body(req);
  const t0 = Math.max(0, +b.t || 0);
  startHLS(req, res, it.file.path, { t: b.full ? t0 : await keyframeAt(it, t0), audio: Math.max(0, +b.a || 0), full: !!b.full, profile, maxW: Math.max(640, Math.min(3840, +b.w || 1280)), src: it.probe?.v, srcA: it.probe?.a?.[Math.max(0, +b.a || 0)], ac: soundOk(b.ac) });
});
route('GET', '/hls/:sid/:file', async (req, res, { profile, params }) => {
  const h = hlsSessions.get(params.sid); if (!h || h.profile !== profile.id) return fail(res, 404, 'This stream has ended');
  if (!/^(index\.m3u8|init\.mp4|seg\d{5}\.m4s)$/.test(params.file)) return fail(res, 404, 'Not found');
  h.last = Date.now();
  const f = path.join(h.dir, params.file);
  // The first time, wait (up to 25 s) for ffmpeg to write the playlist and its first piece
  for (let i = 0; i < 125 && !(fs.existsSync(f) && (params.file !== 'index.m3u8' || fs.readFileSync(f, 'utf8').includes('.m4s'))); i++) await new Promise((r) => setTimeout(r, 200));
  if (!fs.existsSync(f)) return fail(res, 404, 'Not ready');
  if (params.file === 'index.m3u8') return send(res, 200, fs.readFileSync(f), 'application/vnd.apple.mpegurl', { 'Cache-Control': 'no-store' });
  serveFile(req, res, f, 'video/mp4', { cache: 'no-store' });
});
route('POST', '/hls/:sid/stop', (req, res, { profile, params }) => { const h = hlsSessions.get(params.sid); if (h && h.profile === profile.id) h.cleanup(); json(res, { ok: true }); });
route('GET', '/trailer/:id', (req, res, { profile, params }) => { const it = lib.get(params.id); if (!it?._trailerPath || !canPlay(profile, it)) return fail(res, 404, 'Not found'); serveFile(req, res, it._trailerPath, null, { track: true }); });
route('GET', '/subs/:id/:key', async (req, res, { profile, params }) => {
  const it = lib.get(params.id); if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Not found');
  const key = params.key.replace(/\.vtt$/, '');
  if (key[0] === 'f') {
    const s = it.subs[+key.slice(1)]; if (!s) return fail(res, 404, 'Not found');
    const txt = fs.readFileSync(s.file, 'utf8');
    return send(res, 200, s.file.endsWith('.vtt') ? txt : srtToVtt(txt), MIME['.vtt'], { 'Cache-Control': 'private, max-age=3600' });
  }
  if (key === 'a0') {   // made on the NAS: English for the foreign-language parts
    const f = translator.subFor(it); if (!f) return fail(res, 404, 'Not found');
    return send(res, 200, srtToVtt(fs.readFileSync(f, 'utf8')), MIME['.vtt'], { 'Cache-Control': 'private, no-cache' });
  }
  if (key[0] === 'e' && lib.hasFfmpeg) {
    const cache = path.join(store.dir, 'cache', 'subs', hid(it.file.key + it.file.mtime + key) + '.vtt');
    if (!fs.existsSync(cache)) {
      const out = await lib.run('ffmpeg', ['-v', 'quiet', '-y', '-i', it.file.path, '-map', `0:s:${+key.slice(1)}`, '-f', 'webvtt', cache], 180000);
      if (out == null || !fs.existsSync(cache)) return fail(res, 500, 'Could not read subtitles');
    }
    return serveFile(req, res, cache, MIME['.vtt']);
  }
  fail(res, 404, 'Not found');
});
route('POST', '/live/:i/hls', async (req, res, { profile, params }) => {
  if (profile.kids) return fail(res, 403, 'Not available');
  const ch = (await liveChannels())[+params.i]; if (!ch) return fail(res, 404, 'No such channel');
  startHLS(req, res, ch.url, { live: true, full: store.get('settings').allowFullConvert, profile });
});
route('GET', '/live/:i', async (req, res, { profile, params }) => {
  if (profile.kids) return fail(res, 403, 'Not available');
  const ch = (await liveChannels())[+params.i]; if (!ch) return fail(res, 404, 'No such channel');
  convert(req, res, ch.url, { live: true, full: store.get('settings').allowFullConvert, profile });
});

// ---------------- the Lumenflix app (Android) ----------------
async function appPair(req, res) {
  if (!SEC.sameOrigin(req)) return fail(res, 403, 'Refused');
  const who = SEC.clientIP(req), wait = pwThrottle.blocked(who) || (pwThrottle.lockdown && SEC.isRemote(req) ? 300 : 0);
  if (wait) return fail(res, 429, `Too many wrong tries. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? 's' : ''}.`);
  const b = await body(req);
  let ok = false;
  if (b.code) ok = devices.useCode(b.code);
  else if (PASSWORD) ok = typeof b.password === 'string' && SEC.sameSecret(b.password, PASSWORD, secret());
  else ok = !SEC.isRemote(req);   // no house password set: phones can only be connected at home
  if (!ok) {
    const locked = pwThrottle.fail(who); log(`app connection refused from ${who}${locked ? `, locked for ${locked}s` : ''}`);
    return fail(res, 401, b.code ? 'That link has expired or was already used. Make a new one in Settings.' : PASSWORD ? 'That password isn’t right.' : 'Connect the app at home the first time.');
  }
  pwThrottle.ok(who);
  devices.learn(req);
  const { token, device } = devices.issue(b.device, who);
  log(`app connected: ${device.name} from ${who}`);
  send(res, 200, JSON.stringify({ token, ...appInfo() }), 'application/json; charset=utf-8', { 'Set-Cookie': `lf_dev=${token}; ${SEC.cookieFlags(req).replace('Max-Age=31536000', 'Max-Age=315360000')}` });
}
const appInfo = () => ({ id: devices.serverId(), name: store.get('settings').serverName, addresses: devices.addresses(), https: httpsOn ? HTTPS_PORT : null, http: PORT, cert: certFp });
route('GET', '/api/app/info', (req, res) => json(res, { ...appInfo(), download: APP_URL, inApp: !!req.device }), { open: true });   // the app checks this before a profile is picked
route('POST', '/api/app/code', (req, res, { profile }) => {
  if (profile.kids) return fail(res, 403, 'Ask a grown-up to connect the app.');
  const code = devices.newCode(); const i = appInfo();
  const q = new URLSearchParams({ code, id: i.id, l: i.addresses.local.join(','), r: i.addresses.remote.join(','), hp: String(i.https || ''), p: String(i.http) });
  json(res, { link: `lumenflix://pair?${q}`, expires: Date.now() + 600000 });
});
route('POST', '/api/app/signout', (req, res) => { if (req.device) devices.revoke(req.device.id); send(res, 200, '{"ok":true}', 'application/json', { 'Set-Cookie': `lf_dev=; ${SEC.cookieFlags(req).replace('Max-Age=31536000', 'Max-Age=0')}` }); });
route('GET', '/api/devices', (req, res, { profile }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); json(res, devices.list.map((d) => ({ ...devices.pub(d), current: req.device?.id === d.id }))); });
route('DELETE', '/api/devices/:id', (req, res, { profile, params }) => { if (!isAdmin(profile)) return fail(res, 403, 'Admins only'); devices.revoke(params.id); log(`app signed out by ${profile.name}: ${params.id}`); json(res, { ok: true }); });

// ---------------- house password sign-in page ----------------
// Signing in gives this browser a cookie derived from the password, so changing LUMENFLIX_PASSWORD signs every browser out.
const houseKey = () => crypto.createHmac('sha256', secret()).update('house-session:' + PASSWORD).digest('base64url');
const houseOK = (req) => {
  const c = cookies(req).lf_auth;
  return !!c && SEC.sameSecret(c, houseKey(), secret());   // only the sign-in page can sign you in, so every try goes through the guessing protection
};
const htmlEsc = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function loginPage(err, wait) {
  const msg = err === 'wrong' ? 'That password isn’t right. Check capital letters and try again.'
    : err === 'wait' ? `Too many wrong tries. Try again in ${Math.max(1, Math.ceil((+wait || 60) / 60))} minute${(+wait || 60) > 60 ? 's' : ''}.`
    : err === 'out' ? 'You’re signed out.' : '';
  const name = htmlEsc(store.get('settings').serverName || 'Lumenflix');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="theme-color" content="#0C0C0E"><meta name="robots" content="noindex"><title>Sign in · ${name}</title><link rel="icon" href="/icon.svg">
<style>*{box-sizing:border-box}html,body{height:100%}body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px max(16px,env(safe-area-inset-right)) 24px max(16px,env(safe-area-inset-left));background:radial-gradient(ellipse at top,#1d1a14 0%,#0C0C0E 60%);color:#EDEAE4;font:16px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
form{width:100%;max-width:400px;display:flex;flex-direction:column;gap:18px;padding:36px 32px;border-radius:20px;background:#141417;border:1px solid #2A2A30;box-shadow:0 30px 80px rgba(0,0,0,.5)}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.2em;color:#F5B544;font-size:15px}h1{margin:0;font-size:26px;font-weight:700}.sub{margin:-8px 0 0;color:#A8A49C;font-size:15px}
label{font-size:14px;color:#A8A49C}.pw{position:relative;margin-top:6px}input{width:100%;min-height:52px;padding:0 54px 0 16px;border-radius:12px;border:1px solid #33333A;background:#0C0C0E;color:#EDEAE4;font-size:17px}
input:focus-visible,button:focus-visible{outline:3px solid #F5B544;outline-offset:2px}.eye{position:absolute;right:4px;top:4px;width:44px;height:44px;display:grid;place-items:center;border:0;border-radius:10px;background:transparent;color:#A8A49C;cursor:pointer}.eye:hover{color:#EDEAE4;background:#1F1F24}
.go{min-height:52px;border:0;border-radius:26px;background:#F5B544;color:#141210;font-size:17px;font-weight:700;cursor:pointer}.go:hover{filter:brightness(1.07)}.err{margin:0;color:#FF8A7A;font-size:14px}.note{margin:0;color:#7E7A73;font-size:13px;line-height:1.5}
.off{display:none}.shown .on{display:none}.shown .off{display:block}@media (max-width:480px){form{padding:28px 22px;border-radius:16px}h1{font-size:23px}}</style></head>
<body><form method="post" action="/login" autocomplete="on">
<div class="brand"><svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="12" fill="none" stroke="#F5B544" stroke-width="2"/><path d="M10 8.5v9l7.5-4.5z" fill="#F5B544"/></svg>LUMENFLIX</div>
<h1>Sign in</h1><p class="sub">to ${name}</p>
<input type="text" name="username" value="lumenflix" autocomplete="username" hidden aria-hidden="true" tabindex="-1">
<div><label for="pw">Password</label><div class="pw" id="pwbox"><input id="pw" type="password" name="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus maxlength="200">
<button type="button" class="eye" id="eye" aria-label="Show password" aria-pressed="false" aria-controls="pw"><svg class="on" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><svg class="off" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg></button></div></div>
${msg ? `<p class="err" role="alert">${msg}</p>` : ''}<button class="go" type="submit">Sign in</button>
<p class="note">You’ll stay signed in on this device. On a shared computer, sign out from Settings when you’re done.</p></form><script src="/login.js"></script></body></html>`;
}
function readForm(req) {
  return new Promise((resolve) => {
    let b = ''; req.on('data', (d) => { b += d; if (b.length > 4096) { req.destroy(); resolve(new URLSearchParams()); } });
    req.on('end', () => resolve(new URLSearchParams(b)));
  });
}
async function houseLogin(req, res) {
  const back = (q) => { res.writeHead(303, { Location: '/login' + q, 'Cache-Control': 'no-store' }); res.end(); };
  if (req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, 'Refused', 'text/plain');   // another website can't sign you in
  const who = SEC.clientIP(req), wait = pwThrottle.blocked(who) || (pwThrottle.lockdown && SEC.isRemote(req) ? 300 : 0);
  if (wait) return back(`?e=wait&w=${wait}`);
  const pw = (await readForm(req)).get('password') || '';
  if (!SEC.sameSecret(pw, PASSWORD, secret())) {
    const locked = pwThrottle.fail(who); log(`wrong password from ${who}${locked ? `, locked for ${locked}s` : ''}`);
    if (pwThrottle.underAttack) await new Promise((r) => setTimeout(r, 2000));
    return back(locked ? `?e=wait&w=${locked}` : '?e=wrong');
  }
  pwThrottle.ok(who);
  log(`signed in from ${who}`);
  res.writeHead(303, { Location: '/', 'Cache-Control': 'no-store', 'Set-Cookie': `lf_auth=${houseKey()}; ${SEC.cookieFlags(req)}` });
  res.end();
}
route('POST', '/api/logout', (req, res) => send(res, 200, '{"ok":true}', 'application/json', { 'Set-Cookie': [`lf_auth=; ${SEC.cookieFlags(req).replace('Max-Age=31536000', 'Max-Age=0')}`, `lf_profile=; ${SEC.cookieFlags(req).replace('Max-Age=31536000', 'Max-Age=0')}`] }), { open: true });

// ---------------- server ----------------
// Public target IDs are independent of both the PIN and the TV's polling secret.
const dlna = require('./dlna');
const screens = new Map();
const available = (tv, profile) => tv.profile === profile.id && !tv.pending &&
  tv.expires > Date.now() && Date.now() - tv.seen < 7000;
setInterval(() => {
  for (const [code, tv] of screens) if (tv.expires <= Date.now() || Date.now() - tv.seen > 30000) screens.delete(code);
}, 15000).unref();

route('GET', '/api/cast/devices', (req, res, { profile }) => {
  res.setHeader('Cache-Control', 'no-store');
  const devices = [...screens.values()].filter(tv => available(tv, profile))
    .map(({ target, name, locked }) => ({ target, name, locked }));
  if (!SEC.isRemote(req)) devices.push(...dlna.list());
  json(res, { devices });
});

route('POST', '/api/cast/screen', async (req, res, { profile }) => {
  const { code, key, name, locked, ack, leave } = await body(req);
  if (!code) {
    if (screens.size >= 128) return fail(res, 429, 'Too many screens. Try again later.');
    let number;
    do { number = String(crypto.randomInt(100000, 1000000)); } while (screens.has(number));
    const secret = crypto.randomBytes(24).toString('hex');
    const target = crypto.randomBytes(16).toString('hex');
    const label = typeof name === 'string' && name.trim().slice(0, 40);
    screens.set(number, { code: number, key: secret, target, name: label || 'TV browser', locked: locked !== false,
      confirm: !!label, profile: profile.id, seen: Date.now(), expires: Date.now() + 300000 });
    return json(res, { code: number, key: secret, target });
  }
  const tv = screens.get(code);
  if (!tv || tv.profile !== profile.id || tv.key !== key || tv.expires <= Date.now())
    return fail(res, 410, 'Screen expired. Reopen Cast on the TV.');
  if (leave) {
    screens.delete(code);
    tv.pending?.finish(false);
    return json(res, {});
  }
  tv.seen = Date.now();
  if (ack && ack !== tv.pending?.ticket) return fail(res, 409, 'Request expired. Try casting again.');
  if (!tv.pending) return json(res, {});
  const { id, t, ticket, finish } = tv.pending;
  // Retry delivery until the receiver confirms it could load this library item.
  if (tv.confirm && !ack) return json(res, { id, t, ticket });
  screens.delete(code);
  finish(true);
  json(res, { id, t });
});

route('POST', '/api/cast/send', async (req, res, { profile }) => {
  const { target, code, id, t } = await body(req);
  const it = typeof id === 'string' && lib.get(id);
  if (!it?.file || !canPlay(profile, it)) return fail(res, 404, 'Video unavailable');
  if (!Number.isFinite(t) || t < 0 || t > 2147483647) return fail(res, 400, 'Invalid position');
  if (typeof target === 'string' && target.startsWith('lan-')) {
    if (SEC.isRemote(req)) return fail(res, 403, 'Connect to home Wi-Fi to use this TV.');
    const host = req.headers.host.split(':')[0];
    if (!dlna.privateHost(host)) return fail(res, 400, 'Open Lumenflix using the NAS local IPv4 address.');
    const port = req.socket.encrypted ? PORT : Number(req.headers.host.split(':')[1] || 80);
    const mime = MIME['.' + it.file.ext];
    if (!mime?.startsWith('video/')) return fail(res, 415, 'Unsupported TV format. Try screen mirroring.');
    try {
      await dlna.play(target, 'http://' + host + ':' + port, it, t, mime);
      return json(res, { ok: true });
    } catch { return fail(res, 502, 'TV did not start the video. Check TV permissions or try mirroring.'); }
  }
  // Older APKs address the receiver by PIN alone.
  const tv = target ? [...screens.values()].find(s => s.target === target) : screens.get(code);
  if (!tv || !available(tv, profile)) return fail(res, 409, 'Screen unavailable. Refresh the list.');
  if (tv.locked && screens.get(code) !== tv) {
    tv.misses = (tv.misses || 0) + 1;
    if (tv.misses >= 5) screens.delete(tv.code);
    return fail(res, 403, 'Check the code shown on the TV.');
  }
  const timer = setTimeout(() => finish(false), 6000);
  function clear() {
    clearTimeout(timer);
    if (tv.pending?.finish === finish) delete tv.pending;
  }
  function finish(ok) {
    clear();
    if (ok) json(res, { ok: true });
    else fail(res, 408, 'TV did not respond. Reopen Cast on the TV.');
  }
  tv.pending = { id, t, ticket: crypto.randomUUID(), finish };
  res.once('close', clear);
});

const server = http.createServer(async (req, res) => {
  try {
    for (const [k, v] of Object.entries(SEC.securityHeaders(req))) res.setHeader(k, v);
    // 1. Only answer to this server's own names (stops DNS-rebinding attacks from websites you visit)
    if (!SEC.hostAllowed(req)) { log(`refused unknown host name "${req.headers.host}" from ${SEC.clientIP(req)}`); return send(res, 421, `This address (${String(req.headers.host || '').replace(/[^\w.:-]/g, '')}) isn\u2019t allowed. If it\u2019s yours, add it to ALLOWED_HOSTS in the compose file.`, 'text/plain; charset=utf-8'); }
    const path0 = req.url.split('?')[0];
    // App: "are you Lumenflix?" (no secrets; lets the app find this server on your Wi-Fi)
    if (path0 === '/api/hello' && req.method === 'GET') return json(res, { app: 'lumenflix', id: devices.serverId(), name: store.get('settings').serverName, v: 1, https: httpsOn ? HTTPS_PORT : null, http: PORT });
    // App: connect a phone with the house password or a one-time link from Settings
    if (path0 === '/api/app/pair' && req.method === 'POST') return appPair(req, res);
    // A connected phone carries its own device key instead of the password
    const devTok = cookies(req).lf_dev || req.headers['x-lumenflix-device'];
    const device = devTok ? devices.check(devTok) : null;
    if (device) { device.lastIP = SEC.clientIP(req); req.device = device; }
    // A DLNA renderer has no profile cookie. Only its socket IP and single-file grant work.
    if (path0.startsWith('/tv-stream/')) {
      const match = path0.match(/^\/tv-stream\/([0-9a-f]{64})\.[a-z0-9]+$/);
      const ip = String(req.socket.remoteAddress).replace(/^::ffff:/, '');
      const item = match && ['GET', 'HEAD'].includes(req.method) && dlna.media(match[1], ip, req.method);
      if (!item) return fail(res, 404, 'Stream unavailable');
      return serveFile(req, res, item.file.path, null, { track: true, cache: 'no-store',
        headers: { 'transferMode.dlna.org': 'Streaming', 'contentFeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000' } });
    }
    // 2. From outside your home network, a house password is required
    if (!PASSWORD && !device && SEC.isRemote(req)) return send(res, 403, 'Lumenflix is being reached from outside your home network, but no password is set. Add LUMENFLIX_PASSWORD to the compose file and redeploy.', 'text/plain; charset=utf-8');
    // 3. The house password: Lumenflix's own sign-in page (works on desktop, phones, TVs and through relays)
    if (PASSWORD && !device) {
      if (path0 === '/login.js' || path0 === '/icon.svg') return serveFile(req, res, path.join(PUBLIC, path0.slice(1)), null, { cache: 'no-cache' });
      if (path0 === '/login' && req.method === 'POST') return houseLogin(req, res);
      if (!houseOK(req)) {
        if (/^\/(api|stream|img|subs|pic|live|hls|trailer|thumb|vr)(\/|$)/.test(path0) || req.method !== 'GET') {
          res.writeHead(401, { 'WWW-Authenticate': 'Lumenflix', 'Content-Type': 'application/json; charset=utf-8' }); return res.end('{"error":"Sign in first","signin":true}');
        }
        const q = new URL(req.url, 'http://x').searchParams;
        return send(res, 401, loginPage(q.get('e'), q.get('w')), 'text/html; charset=utf-8', { 'Cache-Control': 'no-store', 'WWW-Authenticate': 'Lumenflix' });
      }
      if (path0 === '/login') { res.writeHead(303, { Location: '/' }); return res.end(); }
    }
    devices.learn(req);   // remember the addresses this server is reached on (for the app)
    // 4. Changes must come from Lumenflix's own pages
    if (!SEC.sameOrigin(req)) { log(`refused cross-site ${req.method} ${req.url} from ${req.headers.origin || req.headers.referer}`); return send(res, 403, 'Refused: this request came from another website.', 'text/plain; charset=utf-8'); }
    const u = new URL(req.url, 'http://x'); const pathname = decodeURIComponent(u.pathname);
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = pathname.match(r.re); if (!m) continue;
      const profile = currentProfile(req);
      if (!r.opt.open && !profile) return fail(res, 401, 'Pick a profile first');
      return await r.fn(req, res, { profile, params: m.groups || {}, q: u.searchParams });
    }
    if (pathname.startsWith('/api/')) return fail(res, 404, 'Unknown endpoint');
    // static files; anything else is the app shell
    const f = path.normalize(path.join(PUBLIC, pathname));
    if (f.startsWith(PUBLIC + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) return serveFile(req, res, f, null, { cache: 'no-cache' });
    serveFile(req, res, path.join(PUBLIC, 'index.html'), null, { cache: 'no-cache' });
  } catch (e) {
    log('error', req.url, e.stack);
    if (!res.headersSent) fail(res, 500, 'Something went wrong'); else res.end();
  }
});

let scanTimer; let httpsOn = false;
function schedule() { clearInterval(scanTimer); const m = store.get('settings').scanMinutes; if (m > 0) scanTimer = setInterval(() => lib.scan(), m * 60000); }

(async () => {
  await lib.init();
  lib.scan(); schedule();
  // Keep connections open between requests (no new handshake for every poster and list) and send small
  // packets straight away (lower latency for the player's requests).
  server.keepAliveTimeout = 65000; server.headersTimeout = 70000;
  server.on('connection', (sock) => sock.setNoDelay(true));
  server.listen(PORT, () => log(`Lumenflix running on http://0.0.0.0:${PORT}  (libraries: ${lib.libs.map((l) => `${l.name} -> ${l.path}`).join(', ')})`));
  if (HTTPS_PORT) {
    try {
      const dir = path.join(DATA, 'cert'); fs.mkdirSync(dir, { recursive: true });
      const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
      if (!fs.existsSync(key) || !fs.existsSync(cert)) {
        log('creating a self-signed certificate for the secure address');
        execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '3650', '-subj', '/CN=Lumenflix', '-keyout', key, '-out', cert], { stdio: 'ignore' });
        fs.chmodSync(key, 0o600);
      }
      // One port, both kinds of connection: https from browsers on your network, plain http from
      // relays such as UGREEN's remote links (…ugdocker.link), which add their own https in front.
      const tlsServer = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, server.listeners('request')[0]);
      try { certFp = new crypto.X509Certificate(fs.readFileSync(cert)).fingerprint256.replace(/:/g, '').toLowerCase(); } catch {}
      tlsServer.keepAliveTimeout = 65000; tlsServer.headersTimeout = 70000;
      require('net').createServer((sock) => {
        sock.setNoDelay(true);
        sock.once('data', (buf) => { sock.pause(); sock.unshift(buf); (buf[0] === 0x16 ? tlsServer : server).emit('connection', sock); process.nextTick(() => sock.resume()); });
        sock.on('error', () => sock.destroy());
      }).listen(HTTPS_PORT, () => { httpsOn = true; log(`secure address (VR headsets, phone motion): https://0.0.0.0:${HTTPS_PORT} (also answers plain http for remote-access relays)`); });
    } catch (e) { log('secure address not started:', e.message); }
  }
})();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.flushAll(); for (const c of active.convert.values()) c.proc.kill('SIGKILL'); process.exit(0); });
