'use strict';
// Online posters + info, looked up by title (and year when known).
// Results are cached under a key built from the title, so renaming a file to the right
// name produces a new key, a new lookup, and new artwork on the next scan.
//
// Sources (tried in order, all free):
//   with a TMDB key: TMDB for movies and shows (best posters, backdrops, cast, ratings, episode stills)
//   no key:   movies -> iTunes Search · shows -> TVmaze · anime -> Jikan (MyAnimeList), then TVmaze
// Lookups run one at a time in the background. Images are downloaded only when first shown, then cached.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { imageHostOK } = require('./security');

const UA = 'Lumenflix/1.0 (self-hosted media server)';
const RETRY_MISS = 7 * 86400000;   // title not found anywhere: look again in a week (or after a rename)
const RETRY_ERR = 30 * 60000;       // a service was down or refused: try again in 30 minutes
const META_V = 4;                   // bump to re-check old results (3: IMDb ids and ratings, 4: cast photos)
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim();
const strip = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// How well a found title matches ours (0..1). Handles subtitles ("Frieren: Beyond Journey's End") and leading "The".
const sim = (found, ours) => {
  const f = norm(found).replace(/^(the|a|an) /, ''), o = norm(ours).replace(/^(the|a|an) /, '');
  if (!f || !o) return 0;
  if (f === o) return 1;
  const main = norm(String(found).split(/:| - | – /)[0]).replace(/^(the|a|an) /, '');
  if (main === o) return 0.9;
  const F = new Set(f.split(' ')), O = o.split(' ');
  const hit = O.filter((w) => F.has(w)).length;
  if (hit === O.length && O.join('').length >= 4) return 0.6 + 0.3 * (O.length / F.size); // all our words are in theirs
  return hit / Math.max(F.size, O.length);
};

class Online {
  constructor(store, lib, log) {
    this.store = store; this.lib = lib; this.log = log;
    this.q = []; this.busy = false; this.queued = new Set();
    this.stats = { found: 0, missed: 0, failed: 0, lastError: '' };
    this.artDir = path.join(store.dir, 'cache', 'art');
  }
  get on() { return this.store.get('settings').onlineMeta !== false; }
  get tmdb() { return (this.store.get('settings').tmdbKey || '').trim(); }
  isAnime(it) { return /anime/i.test(it.lib) || (it.genres || []).some((g) => /anime/i.test(g)); }
  key(it) { return `${it.type}|${norm(it.title)}|${it.year || ''}`; }

  // Called after every scan: attach cached results, queue anything not looked up yet.
  afterScan() {
    const meta = this.store.get('meta');
    for (const it of this.lib.items.values()) {
      if ((it.type !== 'movie' && it.type !== 'show') || it.private) continue; // private libraries are never looked up online
      const m = meta[this.key(it)];
      if (m && !m.miss) this.apply(it, m);
      if (!this.on) continue;
      if (!m || m.v !== META_V || (m.miss && Date.now() - m.at > (m.err ? RETRY_ERR : RETRY_MISS)) || (m.src !== 'tmdb' && this.tmdb && !m.triedTmdb)) this.enqueue(it.id);
    }
    this.pump();
  }
  enqueue(id) { if (!this.queued.has(id)) { this.queued.add(id); this.q.push(id); } }
  refresh(it) { delete this.store.get('meta')[this.key(it)]; this.store.save('meta'); this.clear(it); this.enqueue(it.id); this.pump(); }
  refreshAll() { this.store.set('meta', {}); for (const it of this.lib.items.values()) this.clear(it); this.afterScan(); }
  clear(it) {
    for (const k of ['poster', 'backdrop']) if (it['_online_' + k]) { it[k] = null; delete it['_online_' + k]; }
    if (!it.ident) delete it.imdb; delete it.imdbRating;
    for (const k of it._onlineFields || []) it[k] = Array.isArray(it[k]) ? [] : (k === 'runtime' || k === 'year' ? null : '');
    it._onlineFields = [];
  }

  // Fill only what the file/NFO didn't provide. Local artwork always wins.
  apply(it, m) {
    const filled = [];
    const fill = (k, v) => { if (v == null || (Array.isArray(v) && !v.length) || v === '') return; const cur = it[k]; if (cur == null || cur === '' || (Array.isArray(cur) && !cur.length)) { it[k] = v; filled.push(k); } };
    fill('plot', m.plot); fill('genres', m.genres); fill('rating', m.rating); fill('runtime', m.runtime); fill('cast', m.cast); fill('year', m.year); fill('tagline', m.tagline);
    if (m.imdb) it.imdb = m.imdb; if (m.imdbRating) it.imdbRating = m.imdbRating;
    it._onlineFields = filled;
    if (!it.poster && m.poster) { it.poster = this.local(m.poster); it._online_poster = true; }
    if (!it.backdrop && m.backdrop) { it.backdrop = this.local(m.backdrop); it._online_backdrop = true; }
    if (it.type === 'show' && m.episodes) {
      for (const eid of it.episodeIds) {
        const e = this.lib.get(eid); const em = m.episodes[`${e.season}x${e.episode}`]; if (!em) continue;
        if (/^Episode \d+$/.test(e.title) && em.title) e.title = em.title;
        if (!e.plot && em.plot) e.plot = em.plot;
        if (!e.thumb && em.still) e.thumb = this.local(em.still);
      }
    }
  }
  // Remote image URL -> path in our cache (downloaded on first view by ensureImage)
  local(url) { return path.join(this.artDir, crypto.createHash('sha1').update(url).digest('hex').slice(0, 20) + '.jpg') + '#' + url; }
  async ensureImage(p) {
    const i = p.indexOf('#'); if (i < 0) return p;
    const file = p.slice(0, i), url = p.slice(i + 1);
    if (fs.existsSync(file)) return file;
    const buf = await this.fetchImage(url); if (!buf) return null;
    fs.writeFileSync(file + '.tmp', buf); fs.renameSync(file + '.tmp', file);
    return file;
  }
  // Download a picture into memory (private sections use this so nothing about them is written to disk).
  async fetchImage(url) {
    if (!this.on) return null;
    try {
      // Only download pictures from the known poster services, over https, following redirects only to them too
      let u = url, r = null;
      for (let hop = 0; hop < 4; hop++) {
        if (!imageHostOK(u)) return null;
        r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000), redirect: 'manual' });
        if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = new URL(r.headers.get('location'), u).toString(); continue; }
        break;
      }
      if (!r || !r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 500 || buf.length > 15e6) return null;
      return buf;
    } catch { return null; }
  }

  async pump() {
    if (this.busy || !this.on) return;
    this.busy = true;
    let n = 0;
    while (this.q.length && this.on) {
      const id = this.q.shift(); this.queued.delete(id);
      const it = this.lib.get(id); if (!it) continue;
      const key = this.key(it);
      let m = null, err = null;
      try { m = await this.lookup(it); } catch (e) { err = e.message; this.log('online lookup failed:', it.title, '-', e.message); }
      const meta = this.store.get('meta');
      meta[key] = m ? { ...m, v: META_V, at: Date.now(), triedTmdb: !!this.tmdb } : { miss: true, v: META_V, err, at: Date.now(), triedTmdb: !!this.tmdb };
      this.stats[m ? 'found' : err ? 'failed' : 'missed']++; if (err) this.stats.lastError = `${it.title}: ${err}`;
      if (err) setTimeout(() => this.afterScan(), RETRY_ERR + 1000).unref?.();
      this.store.save('meta');
      if (m) { this.clear(it); this.apply(it, m); n++; }
      await sleep(400); // be polite to free services
    }
    if (n) this.log(`online info found for ${n} title(s)`);
    this.busy = false;
  }

  async get(url, headers = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(10000) });
      if (r.status === 429) { await sleep(2000); continue; }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status} from ${new URL(url).host}`);
      return r.json();
    }
    return null;
  }

  async lookup(it) {
    const anime = this.isAnime(it), movie = it.type === 'movie';
    const sources = [
      this.tmdb && (() => (movie ? this.tmdbMovie(it) : this.tmdbShow(it))),
      anime && (() => this.jikan(it, movie ? 'movie' : 'tv')),
      movie ? () => this.itunes(it) : () => this.tvmaze(it),
      () => this.cinemeta(it, movie ? 'movie' : 'series'),
      !movie && !anime && (() => this.jikan(it, 'tv'))
    ].filter(Boolean);
    const errors = [];
    for (const src of sources) {
      try { const m = await src(); if (m && (m.poster || m.plot)) { if (movie && !m.rating && m.src !== 'itunes' && !errors.length) { const r = await this.itunes(it).catch(() => null); if (r?.rating) m.rating = r.rating; } await this.addImdb(m, it, movie ? 'movie' : 'series'); return m; } }
      catch (e) { errors.push(e.message); }
    }
    if (errors.length) throw new Error(errors.join('; '));   // a source was down: try again later rather than "not found"
    return null;
  }
  // ---- Cinemeta (IMDb-based catalogue used by Stremio; free, no key): movies and shows iTunes/TVmaze miss ----
  async cinemeta(it, kind) {
    const base = 'https://v3-cinemeta.strem.io';
    const j = await this.get(`${base}/catalog/${kind}/top/search=${encodeURIComponent(it.title)}.json`);
    const yr = (m) => +String(m.releaseInfo || m.year || m.released || '').slice(0, 4) || null;
    const x = this.best(j?.metas, it, (m) => m.name, yr);
    if (!x) return null;
    const d = (x.id ? (await this.get(`${base}/meta/${kind}/${encodeURIComponent(x.id)}.json`).catch(() => null))?.meta : null) || x;
    const big = (u) => (u ? String(u).replace('/poster/small/', '/poster/medium/') : null);
    return {
      src: 'cinemeta', imdb: /^tt\d+$/.test(x.id || '') ? x.id : null, imdbRating: d.imdbRating || '', title: d.name || x.name, year: yr(d) || yr(x), plot: strip(d.description || ''),
      genres: (d.genres || d.genre || []).filter((g) => typeof g === 'string'), rating: '',
      runtime: parseInt(d.runtime, 10) || null,
      cast: (d.cast || []).filter((c) => typeof c === 'string').slice(0, 12).map((name) => ({ name })),
      poster: big(d.poster || x.poster), backdrop: d.background || null
    };
  }
  best(list, it, titleOf, yearOf) {
    let best = null, score = 0;
    for (const x of list || []) {
      let s = Math.max(0, ...[].concat(titleOf(x)).filter(Boolean).map((t) => sim(t, it.title)));
      const y = yearOf(x);
      if (it.year && y) s += y === it.year ? 0.5 : Math.abs(y - it.year) === 1 ? 0.2 : -0.4;
      if (s > score) { score = s; best = x; }
    }
    return score >= 0.6 ? best : null;
  }

  // ---- iTunes (movies, no key) ----
  async itunes(it) {
    const j = await this.get(`https://itunes.apple.com/search?media=movie&entity=movie&limit=15&term=${encodeURIComponent(it.title)}`);
    const x = this.best(j?.results, it, (r) => r.trackName, (r) => +String(r.releaseDate || '').slice(0, 4) || null);
    if (!x) return null;
    return {
      src: 'itunes', title: x.trackName, year: +String(x.releaseDate || '').slice(0, 4) || null,
      plot: strip(x.longDescription || x.shortDescription), genres: x.primaryGenreName ? [x.primaryGenreName] : [],
      rating: x.contentAdvisoryRating && !/unrated|not rated|nr/i.test(x.contentAdvisoryRating) ? x.contentAdvisoryRating : '',
      runtime: x.trackTimeMillis ? Math.round(x.trackTimeMillis / 60000) : null,
      poster: x.artworkUrl100 ? x.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x900bb.') : null, backdrop: null, cast: []
    };
  }
  // ---- TVmaze (shows, no key) ----
  async tvmaze(it) {
    const j = await this.get(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(it.title)}`);
    const x = this.best((j || []).map((r) => r.show), it, (s) => s.name, (s) => +String(s.premiered || '').slice(0, 4) || null);
    if (!x) return null;
    const full = await this.get(`https://api.tvmaze.com/shows/${x.id}?embed[]=episodes&embed[]=cast`).catch(() => null) || x;
    const bg = await this.get(`https://api.tvmaze.com/shows/${x.id}/images`).catch(() => null);
    const back = (bg || []).find((i) => i.type === 'background');
    const episodes = {};
    for (const e of full._embedded?.episodes || []) episodes[`${e.season}x${e.number}`] = { title: e.name, plot: strip(e.summary), still: e.image?.medium || null };
    return {
      src: 'tvmaze', title: x.name, year: +String(x.premiered || '').slice(0, 4) || null, plot: strip(x.summary), genres: x.genres || [],
      rating: '', runtime: x.averageRuntime || x.runtime || null,
      cast: (full._embedded?.cast || []).slice(0, 12).map((c) => ({ name: c.person?.name, role: c.character?.name, img: c.person?.image?.medium || null })).filter((c) => c.name),
      poster: x.image?.original || x.image?.medium || null, backdrop: back?.resolutions?.original?.url || null, episodes
    };
  }
  // ---- Jikan / MyAnimeList (anime, no key) ----
  async jikan(it, kind) {
    const j = await this.get(`https://api.jikan.moe/v4/anime?limit=10&sfw=false&q=${encodeURIComponent(it.title)}${kind === 'movie' ? '&type=movie' : ''}`);
    const x = this.best(j?.data, it, (a) => [a.title, a.title_english, ...(a.titles || []).map((t) => t.title)], (a) => a.year || a.aired?.prop?.from?.year || null);
    if (!x) return null;
    const r = String(x.rating || '');
    const rating = /^G\b/.test(r) ? 'G' : /^PG-13/.test(r) ? 'PG-13' : /^PG\b/.test(r) ? 'PG' : /^R\+|^R\b/.test(r) ? 'R' : /^Rx/.test(r) ? 'X' : '';
    const runtime = (() => { const m = String(x.duration || '').match(/(?:(\d+) hr)?\s*(?:(\d+) min)?/); return m && (m[1] || m[2]) ? (+m[1] || 0) * 60 + (+m[2] || 0) : null; })();
    return {
      src: 'jikan', title: x.title_english || x.title, year: x.year || x.aired?.prop?.from?.year || null, plot: strip(x.synopsis).replace(/\[Written by MAL Rewrite\]/, '').trim(),
      genres: ['Anime', ...(x.genres || []).map((g) => g.name)], rating, runtime, cast: [],
      poster: x.images?.jpg?.large_image_url || x.images?.jpg?.image_url || null, backdrop: null
    };
  }
  // ---- IMDb id and rating ----
  // The IMDb id comes from TMDB or Cinemeta (Cinemeta is built on IMDb). The rating is read from Cinemeta by id.
  async addImdb(m, it, kind) {
    if (!m.imdb && it.imdb) m.imdb = it.imdb;
    if (!m.imdb && m.src !== 'cinemeta') { const c = await this.cinemeta({ ...it, title: m.title || it.title, year: m.year || it.year }, kind).catch(() => null); if (c?.imdb && sim(c.title, m.title || it.title) >= 0.9) { m.imdb = c.imdb; m.imdbRating = c.imdbRating; } }
    if (m.imdb && !m.imdbRating) { const d = await this.get(`https://v3-cinemeta.strem.io/meta/${kind}/${m.imdb}.json`).catch(() => null); m.imdbRating = d?.meta?.imdbRating || ''; }
  }
  // Is there really a title called this, with about this running time? Used to check a title found inside a
  // file or read off the screen. strict: on-screen text must match the title closely.
  async verify(title, mins, kind = 'movie', strict = false) {
    const it = { title, year: null, type: kind, lib: '', episodeIds: [] };
    const need = strict ? 0.9 : 0.8;
    const okTime = (rt) => !mins || !rt || Math.abs(rt - mins) / mins <= 0.12;
    const tries = [this.tmdb && (() => this.tmdbMovieSearch(title)), () => this.cinemeta(it, 'movie')].filter(Boolean);
    for (const t of tries) {
      const m = await t().catch(() => null);
      if (!m || sim(m.title, title) < need) continue;
      if (strict && !(mins && m.runtime)) continue;          // on-screen text needs a running time to confirm it
      if (!okTime(m.runtime)) continue;
      return { title: m.title, year: m.year || null, imdb: m.imdb || null, tmdb: m.tmdb || null };
    }
    return null;
  }
  async tmdbMovieSearch(title) {
    const s = await this.tget('/search/movie', { query: title, include_adult: 'false' });
    const x = this.best(s?.results, { title, year: null }, (r) => [r.title, r.original_title], () => null); if (!x) return null;
    const d = await this.tget(`/movie/${x.id}`, { append_to_response: 'external_ids' });
    return { title: d.title, year: +String(d.release_date || '').slice(0, 4) || null, runtime: d.runtime || null, imdb: d.imdb_id || null, tmdb: d.id };
  }
  // ---- TMDB (optional free key; best quality) ----
  tmdbUrl(p, q = {}) {
    const k = this.tmdb; const u = new URL('https://api.themoviedb.org/3' + p);
    if (k.length > 40) return { u, h: { Authorization: 'Bearer ' + k } }; // v4 read token
    u.searchParams.set('api_key', k); for (const [a, b] of Object.entries(q)) u.searchParams.set(a, b); return { u, h: {} };
  }
  async tget(p, q = {}) { const { u, h } = this.tmdbUrl(p, q); for (const [a, b] of Object.entries(q)) u.searchParams.set(a, b); return this.get(u.toString(), h); }
  async tmdbMovie(it) {
    if (it.tmdbId) { const d = await this.tget(`/movie/${+it.tmdbId}`, { append_to_response: 'credits,release_dates,external_ids' }).catch(() => null); if (d?.id) return this.tmdbMovieOut(d); }
    const s = await this.tget('/search/movie', { query: it.title, include_adult: 'false', ...(it.year ? { year: it.year } : {}) });
    let x = this.best(s?.results, it, (r) => [r.title, r.original_title], (r) => +String(r.release_date || '').slice(0, 4) || null);
    if (!x && it.year) { const s2 = await this.tget('/search/movie', { query: it.title }); x = this.best(s2?.results, it, (r) => [r.title, r.original_title], (r) => +String(r.release_date || '').slice(0, 4) || null); }
    if (!x) return null;
    const d = await this.tget(`/movie/${x.id}`, { append_to_response: 'credits,release_dates,external_ids' });
    return this.tmdbMovieOut(d);
  }
  tmdbMovieOut(d) {
    const us = d.release_dates?.results?.find((r) => r.iso_3166_1 === 'US');
    const cert = us?.release_dates?.map((r) => r.certification).find(Boolean) || '';
    return {
      src: 'tmdb', imdb: d.imdb_id || d.external_ids?.imdb_id || null, title: d.title, year: +String(d.release_date || '').slice(0, 4) || null, plot: d.overview || '', tagline: d.tagline || '',
      genres: (d.genres || []).map((g) => g.name), rating: cert, runtime: d.runtime || null,
      cast: (d.credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, role: c.character, img: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : null })),
      poster: d.poster_path ? 'https://image.tmdb.org/t/p/w500' + d.poster_path : null, backdrop: d.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + d.backdrop_path : null
    };
  }
  async tmdbShow(it) {
    const s = await this.tget('/search/tv', { query: it.title, ...(it.year ? { first_air_date_year: it.year } : {}) });
    let x = this.best(s?.results, it, (r) => [r.name, r.original_name], (r) => +String(r.first_air_date || '').slice(0, 4) || null);
    if (!x && it.year) { const s2 = await this.tget('/search/tv', { query: it.title }); x = this.best(s2?.results, it, (r) => [r.name, r.original_name], (r) => +String(r.first_air_date || '').slice(0, 4) || null); }
    if (!x) return null;
    const d = await this.tget(`/tv/${x.id}`, { append_to_response: 'aggregate_credits,content_ratings,external_ids' });
    const cert = d.content_ratings?.results?.find((r) => r.iso_3166_1 === 'US')?.rating || '';
    const episodes = {};
    const seasons = [...new Set(it.episodeIds.map((e) => this.lib.get(e)?.season).filter((n) => n != null))].slice(0, 30);
    for (const n of seasons) {
      const sd = await this.tget(`/tv/${x.id}/season/${n}`).catch(() => null);
      for (const e of sd?.episodes || []) episodes[`${n}x${e.episode_number}`] = { title: e.name, plot: e.overview, still: e.still_path ? 'https://image.tmdb.org/t/p/w300' + e.still_path : null };
      await sleep(150);
    }
    return {
      src: 'tmdb', imdb: d.external_ids?.imdb_id || null, title: d.name, year: +String(d.first_air_date || '').slice(0, 4) || null, plot: d.overview || '', tagline: d.tagline || '',
      genres: (d.genres || []).map((g) => g.name), rating: cert, runtime: d.episode_run_time?.[0] || null,
      cast: (d.aggregate_credits?.cast || []).slice(0, 12).map((c) => ({ name: c.name, role: c.roles?.[0]?.character, img: c.profile_path ? 'https://image.tmdb.org/t/p/w185' + c.profile_path : null })),
      poster: d.poster_path ? 'https://image.tmdb.org/t/p/w500' + d.poster_path : null, backdrop: d.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + d.backdrop_path : null, episodes
    };
  }
}

module.exports = { Online, sim, norm };
