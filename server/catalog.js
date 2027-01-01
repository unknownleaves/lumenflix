'use strict';
// Turns library items into what the app shows: maturity filtering, tags, rows, search.
const DAY = 86400000;
const BUILTIN = new Set(['movies', 'tv shows', 'tv', 'shows', 'home videos', 'home']);

const LEVELS = [
  [0, /^(g|tv-?y|tv-?g|all|u|0|e)$/i],
  [7, /^(tv-?y7(-fv)?|pg|7|6|tv-?pg)$/i],
  [13, /^(pg-?13|12a?|12|13|tv-?14|14)$/i],
  [16, /^(15|16|tv-?ma-?16)$/i],
  [18, /^(r|nc-?17|18|tv-?ma|x|r18|mature)$/i]
];
function maturity(item) {
  if (item.type === 'video') return 0;
  const r = String(item.rating || '').replace(/^(rated|us:|gb:|uk:)\s*/i, '').trim();
  for (const [lvl, re] of LEVELS) if (re.test(r)) return lvl;
  return 18; // unrated films/shows are hidden from limited profiles
}
const LANG = { en: 'English', eng: 'English', es: 'Spanish', spa: 'Spanish', fr: 'French', fre: 'French', fra: 'French', de: 'German', ger: 'German', deu: 'German', it: 'Italian', ita: 'Italian', pt: 'Portuguese', por: 'Portuguese', ja: 'Japanese', jpn: 'Japanese', ko: 'Korean', kor: 'Korean', zh: 'Chinese', chi: 'Chinese', zho: 'Chinese', hi: 'Hindi', hin: 'Hindi', ar: 'Arabic', ara: 'Arabic', ru: 'Russian', rus: 'Russian', nl: 'Dutch', dut: 'Dutch', nld: 'Dutch', sv: 'Swedish', swe: 'Swedish', pl: 'Polish', pol: 'Polish', tr: 'Turkish', tur: 'Turkish', und: 'Unknown' };
const langName = (c) => LANG[String(c || 'und').toLowerCase()] || (c ? c[0].toUpperCase() + c.slice(1) : 'Unknown');

class Catalog {
  constructor(lib, store) { this.lib = lib; this.store = store; }
  canSee(item, profile) {
    // Private sections (like Mystery) are for admin profiles only: other profiles don't see them anywhere, and
    // every picture, video and folder in them answers "not found" to those profiles.
    if (item.private && !profile?.admin) return false;
    if (maturity(item) > (profile?.maturity ?? 18)) return false;
    const blocked = profile?.blocked;   // titles an admin hid from this profile
    return !(blocked?.length && (blocked.includes(item.id) || (item.showId && blocked.includes(item.showId))));
  }
  episodesOf(show) { return show.episodeIds.map((e) => this.lib.get(e)).filter(Boolean); }
  // Top-level things you browse: movies, shows, home videos
  titles(profile) { return this.lib.all().filter((i) => i.type !== 'episode' && this.canSee(i, profile)); }
  // Everything except private libraries: used for the home page, search, New & Hot, clips, suggestions.
  shared(profile) { return this.titles(profile).filter((i) => !i.private); }

  top10() {
    const since = Date.now() - 7 * DAY, counts = {};
    for (const p of this.store.get('plays')) if (p.at > since) { const k = p.showId || p.id; if (this.lib.get(k)?.private) continue; counts[k] = (counts[k] || 0) + 1; }
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k]) => k);
  }
  tagFor(item, top) {
    const rank = top.indexOf(item.id);
    if (rank > -1 && rank < 3) return `#${rank + 1} in your house`;
    if (item.type === 'show') {
      if (Date.now() - item.firstAdded < 14 * DAY) return 'New';
      if (Date.now() - item.added < 14 * DAY) {
        const eps = this.episodesOf(item); const last = eps.reduce((a, b) => (b.added > a.added ? b : a));
        return eps.filter((e) => e.season === last.season).every((e) => Date.now() - e.added < 14 * DAY) ? 'New season' : 'New episodes';
      }
      return '';
    }
    return Date.now() - item.added < 14 * DAY ? 'New' : '';
  }

  pub(item, profile, top = this.top10(), full = false) {
    if (!item) return null;
    const u = profile ? this.store.user(profile.id) : null;
    const o = {
      id: item.id, type: item.type, title: item.title, year: item.year, genres: item.genres || [], rating: item.rating || '',
      runtime: item.runtime || null, added: item.added, tag: item.type !== 'episode' ? this.tagFor(item, top) : '',
      poster: item.poster ? `/img/${item.id}/poster` : null,
      backdrop: item.backdrop ? `/img/${item.id}/backdrop` : null,
      thumb: item.thumb || (item.file && this.lib.hasFfmpeg) ? `/img/${item.id}/thumb` : null,
      inList: u ? u.list.includes(item.id) : false, myRating: u?.ratings[item.id] || 0
    };
    if (item.type === 'episode') {
      const show = this.lib.get(item.showId);
      Object.assign(o, { showId: item.showId, showTitle: show?.title, season: item.season, episode: item.episode, poster: show?.poster ? `/img/${show.id}/poster` : null, backdrop: show?.backdrop ? `/img/${show.id}/backdrop` : null });
    }
    if (item.type === 'video') o.album = item.album;
    if (item.type === 'show') { o.seasonCount = item.seasons.length; o.episodeCount = item.episodeIds.length; }
    const rd = item.file && this.readyOf?.(item); if (rd) o.ready = { w: rd.w, size: rd.size };   // a phone-ready copy exists
    if (full && profile?.admin && item.file) o.prepare = this.prepareOf?.(item);
    if (!item.private && /^tt\d{5,10}$/.test(item.imdb || '')) { o.imdb = item.imdb; o.imdbRating = item.imdbRating || ''; }
    if (item.private && item.type === 'episode' && item.ident) o.sub = [item.studio, (item.cast || []).map((c) => c.name).slice(0, 3).join(', ')].filter(Boolean).join(' · ');
    if (item.private) { o.private = true; o.poster = null; o.backdrop = null; o.tag = ''; if (this.lib.hasFfmpeg) o.thumb = `/img/${item.id}/thumb`; if (item.type === 'episode') { o.folderId = item.folderId; o.folderPath = item.folderPath || ''; } }
    if (u && item.file) { const p = u.progress[item.id]; if (p) o.progress = { pos: p.pos, dur: p.dur, done: !!p.done }; }
    if (full) {
      o.plot = item.plot; o.cast = (item.cast || []).map((c, n) => ({ name: c.name, role: c.role || '', img: (item.private ? this.photoOf?.(c.name) : c.img) ? `/img/${item.id}/cast/${n}` : null })); o.studio = item.studio || ''; o.released = item.released || ''; o.identifiedBy = item.ident?.src || ''; o.tagline = item.tagline || ''; o.hasTrailer = !!item.trailer;
      if (item.file) Object.assign(o, this.media(item));
      if (item.type === 'show' && item.private && item.root) o.folder = this.folderView(item.root, profile);
      if (item.type === 'show') {
        o.episodes = this.episodesOf(item).map((e) => this.pub(e, profile, top, false)).map((e, i) => Object.assign(e, { plot: this.episodesOf(item)[i].plot }));
        o.next = this.nextUp(item, profile);
        const mk = this.store.get('markers')[item.id]; if (mk) o.intro = mk;
      }
      if (item.type === 'episode') { const mk = this.store.get('markers')[item.showId]; if (mk) o.intro = mk; o.nextEpisode = this.nextEpisodeAfter(item); if (profile) o.showInList = this.store.user(profile.id).list.includes(item.showId); }
      if (item.type === 'movie' || item.type === 'video') { const mk = this.store.get('markers')[item.id]; if (mk) o.intro = mk; }
      o.similar = this.similar(item, profile).map((s) => this.pub(s, profile, top));
    }
    return o;
  }
  media(item) {
    const p = item.probe || {};
    return {
      size: item.file.size, container: item.file.ext,
      video: p.v || null, duration: p.dur || (item.runtime ? item.runtime * 60 : 0),
      audio: (p.a || []).map((a, i) => ({ i, lang: langName(a.lang), codec: a.codec, ch: a.ch, title: a.title, ad: a.ad })),
      subs: [
        ...item.subs.map((s, i) => ({ key: `f${i}`, lang: langName(s.lang), sdh: s.sdh, forced: s.forced })),
        ...(p.s || []).map((s, i) => ({ s, i })).filter((x) => x.s.text).map((x) => ({ key: `e${x.i}`, lang: langName(x.s.lang), sdh: x.s.sdh, forced: x.s.forced, embedded: true })),
        ...(this.autoSub?.(item) ? [{ key: 'a0', lang: 'English', forced: true, auto: true }] : [])
      ],
      playback: this.playbackPlan(item),
      vr: this.vrInfo(item)
    };
  }
  // Decide how to play: 'direct' (zero server work), 'remux' (audio converted), 'convert' (full, expensive)
  // VR / 3D: what the player needs to pick the right view. Mirrors lumen-vr-player's detectFormat tags.
  vrInfo(item) {
    const saved = this.store.get('formats')[item.id] || null;
    const name = require('path').basename(item.file.path);
    const t = name.toLowerCase().replace(/\.[a-z0-9]+$/, '').split(/[^a-z0-9]+/).filter(Boolean);
    const has = (...x) => x.some((k) => t.includes(k));
    const v = item.probe?.v || {};
    let proj = saved?.projection || (has('fisheye', 'fe', 'fisheye180', 'mkx200', 'mkx220', 'rf52') ? 'fisheye180' : has('180', 'vr180', '180x180', 'equi180') ? 'equi180' : has('360', 'vr360', '360x180', 'equi360', 'equirect', 'equirectangular', 'mono360') ? 'equi360' : v.spherical || 'flat');
    const st = saved?.stereo || (has('sbs', 'lr', '3dh', 'hsbs', 'fsbs', 'rl') ? 'sbs' : has('tb', 'ou', 'tab', '3dv', 'htb', 'hou', 'overunder', 'topbottom') ? 'tb' : v.stereo || ((proj === 'equi180' || proj === 'fisheye180') ? 'sbs' : 'mono'));
    const label = proj === 'flat' ? (st === 'mono' ? '' : '3D') : ({ equi360: '360°', equi180: '180°', fisheye180: '180°' }[proj] + ' VR' + (st !== 'mono' ? ' 3D' : ''));
    return { fileName: name, meta: { spherical: v.spherical || null, stereo: v.stereo || null }, saved, label };
  }
  playbackPlan(item) {
    const s = this.store.get('settings'); const p = item.probe;
    const ext = item.file.ext;
    // MKV is left out on purpose: browsers only half-support it, and jumping in an MKV often puts the sound out of
    // step. The NAS repackages it on the fly instead (picture and usually sound copied as they are: light work).
    const okContainer = ['mp4', 'm4v', 'webm', 'mov'].includes(ext);
    const okVideo = !p?.v || ['h264', 'hevc', 'vp8', 'vp9', 'av1'].includes(p.v.codec);
    const badAudio = (p?.a?.[0] && !['aac', 'mp3', 'opus', 'vorbis', 'flac', 'alac'].includes(p.a[0].codec));
    if (okContainer && okVideo && !badAudio) return { mode: 'direct' };
    if (okVideo && s.allowRemux && this.lib.hasFfmpeg) return { mode: 'remux', why: badAudio ? 'audio' : 'container' };
    if (s.allowFullConvert && this.lib.hasFfmpeg) return { mode: 'convert', why: 'video' };
    return { mode: 'direct', warn: okVideo ? 'This file’s sound may not play in a browser. Turn on audio conversion in Settings.' : 'This file’s video format needs converting, which is turned off in Settings.' };
  }

  nextEpisodeAfter(ep) {
    const show = this.lib.get(ep.showId); if (!show) return null;
    const i = show.episodeIds.indexOf(ep.id);
    const n = this.lib.get(show.episodeIds[i + 1]);
    return n ? { id: n.id, title: n.title, season: n.season, episode: n.episode } : null;
  }
  // Next episode to watch in a show for this profile
  nextUp(show, profile) {
    const u = profile ? this.store.user(profile.id) : { progress: {} };
    const eps = this.episodesOf(show);
    let lastIdx = -1, lastAt = 0;
    eps.forEach((e, i) => { const p = u.progress[e.id]; if (p && p.updated > lastAt) { lastAt = p.updated; lastIdx = i; } });
    if (lastIdx === -1) return eps[0] ? { id: eps[0].id, season: eps[0].season, episode: eps[0].episode, title: eps[0].title, pos: 0 } : null;
    const last = eps[lastIdx], lp = u.progress[last.id];
    const e = lp.done ? eps[lastIdx + 1] : last;
    return e ? { id: e.id, season: e.season, episode: e.episode, title: e.title, pos: lp.done ? 0 : lp.pos } : null;
  }
  similar(item, profile) {
    const base = item.type === 'episode' ? this.lib.get(item.showId) : item;
    if (!base) return [];
    const g = new Set(base.genres || []);
    if (base.private) return [];
    return this.shared(profile).filter((t) => t.id !== base.id && t.type !== 'video')
      .map((t) => ({ t, s: (t.genres || []).filter((x) => g.has(x)).length }))
      .filter((x) => x.s > 0).sort((a, b) => b.s - a.s || b.t.added - a.t.added).slice(0, 12).map((x) => x.t);
  }

  continueWatching(profile) {
    const u = this.store.user(profile.id), out = [], shows = new Set();
    const entries = Object.entries(u.progress).sort((a, b) => b[1].updated - a[1].updated);
    for (const [id, p] of entries) {
      const it = this.lib.get(id); if (!it || !this.canSee(it, profile)) continue;
      const gone = u.dismissed[it.showId || id];               // removed from the row, and not watched since
      if (gone && gone >= p.updated) { if (it.showId) shows.add(it.showId); continue; }
      if (it.type === 'episode') {
        if (shows.has(it.showId)) continue; shows.add(it.showId);
        const show = this.lib.get(it.showId); const nu = show && this.nextUp(show, profile);
        if (!nu) continue;
        if (p.done && nu.id === id) continue;
        out.push(nu.id);
      } else if (!p.done) out.push(id);
      if (out.length >= 12) break;
    }
    return out;
  }

  home(profile) {
    const top = this.top10(), titles = this.shared(profile), u = this.store.user(profile.id);
    const P = (i) => this.pub(i, profile, top);
    const byAdded = [...titles].sort((a, b) => b.added - a.added);
    const rows = [];
    const cw = this.continueWatching(profile).map((id) => this.lib.get(id)).filter((i) => i && !i.private);
    if (cw.length) rows.push({ id: 'continue', title: 'Your seats are saved', kind: 'wide', items: cw.map(P) });
    const list = u.list.map((id) => this.lib.get(id)).filter((i) => i && !i.private && this.canSee(i, profile));
    if (list.length) rows.push({ id: 'list', title: 'Favorites', items: list.map(P) });
    const t10 = top.map((id) => this.lib.get(id)).filter((i) => i && this.canSee(i, profile));
    if (t10.length >= 3) rows.push({ id: 'top10', title: 'Top 10 in your house this week', kind: 'top', items: t10.map(P) });
    rows.push({ id: 'recent', title: 'Recently added', items: byAdded.filter((i) => i.type !== 'video').slice(0, 20).map(P) });
    const loved = Object.entries(u.ratings).filter(([, r]) => r === 2).map(([id]) => this.lib.get(id)).filter((i) => i && !i.private).sort((a, b) => b.added - a.added)[0];
    if (loved) { const s = this.similar(loved, profile); if (s.length) rows.push({ id: 'because', title: `Because you loved ${loved.title}`, items: s.map(P) }); }
    const gc = {};
    for (const t of titles) for (const g of t.genres || []) if (g !== 'Home video') gc[g] = (gc[g] || 0) + 1;
    for (const [g] of Object.entries(gc).sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      const items = titles.filter((t) => t.genres?.includes(g));
      if (items.length >= 3) rows.push({ id: 'g-' + g, title: g, items: items.sort((a, b) => b.added - a.added).slice(0, 24).map(P) });
    }
    const own = titles.filter((t) => !this.isOwnSection(t));
    const movies = own.filter((t) => t.type === 'movie'), shows = own.filter((t) => t.type === 'show'), vids = own.filter((t) => t.type === 'video');
    for (const l of this.lib.libs.filter((l) => !BUILTIN.has(l.name.toLowerCase()))) {
      const items = titles.filter((t) => t.lib === l.name).sort((a, b) => b.added - a.added);
      if (items.length) rows.push({ id: 'lib:' + l.name, title: l.name, kind: l.type === 'home' ? 'wide' : undefined, items: items.slice(0, 30).map(P) });
    }
    if (shows.length) rows.push({ id: 'shows', title: 'Shows', items: shows.sort((a, b) => a.title.localeCompare(b.title)).slice(0, 30).map(P) });
    if (movies.length) rows.push({ id: 'movies', title: 'Movies', items: movies.sort((a, b) => a.title.localeCompare(b.title)).slice(0, 30).map(P) });
    if (vids.length) rows.push({ id: 'home', title: 'Home videos', kind: 'wide', items: vids.sort((a, b) => b.added - a.added).slice(0, 20).map(P) });
    const heroPool = byAdded.filter((i) => i.type !== 'video').slice(0, 6);
    const hero = heroPool.find((i) => i.backdrop) || heroPool[0];
    return { hero: hero ? this.pub(hero, profile, top, false) : null, heroPlot: hero?.plot || '', rows };
  }

  // Libraries with their own names (e.g. "Anime", "Mystery") get their own section and stay out of the Movies/Shows tabs.
  isOwnSection(i) { return !BUILTIN.has(String(i.lib || '').toLowerCase()); }
  // One folder in a private library: breadcrumbs, its subfolders, videos and pictures.
  /** A folder (inside a private section) shown as a card in a row. */
  folderCard(n, profile) {
    const count = (f) => { let v = f.videos.length; for (const c of f.folders) v += count(c); return v; };
    const u = this.store.user(profile.id), show = this.lib.get(n.showId);
    if (!show || !this.canSee(show, profile)) return null;      // private: admins only
    return { id: n.id, type: 'folder', title: n.name, private: true, thumb: `/img/${n.id}/thumb`, videoCount: count(n), inList: u.list.includes(n.id), myRating: u.ratings[n.id] || 0, where: show?.title || '' };
  }
  folderInLib(id, libName, profile) {
    const n = this.lib.nodes.get(id); if (!n || !n.parent) return null;   // a top folder is the section's title itself
    const show = this.lib.get(n.showId);
    return show && show.lib === libName && this.canSee(show, profile) ? n : null;
  }
  folderView(fid, profile) {
    const n = this.lib.nodes.get(fid); if (!n) return null;
    const count = (f) => { let v = f.videos.length, p = f.pictures.length; for (const c of f.folders) { const x = count(c); v += x.v; p += x.p; } return { v, p }; };
    const first = (f) => f.videos[0] || f.folders.map(first).find(Boolean) || null;
    const crumbs = []; for (let c = n; c; c = c.parent ? this.lib.nodes.get(c.parent) : null) crumbs.unshift({ id: c.id, name: c.name, root: !c.parent });
    const top = this.top10();
    const c = count(n);
    const u = this.store.user(profile.id);
    return {
      inList: u.list.includes(n.id), myRating: u.ratings[n.id] || 0,
      id: n.id, name: n.name, showId: n.showId, lib: this.lib.get(n.showId)?.lib || '', crumbs, videoCount: c.v, pictureCount: c.p, firstVideo: first(n),
      thumb: `/img/${n.id}/thumb`,
      folders: n.folders.map((f) => { const k = count(f); return { id: f.id, name: f.name, thumb: `/img/${f.id}/thumb`, videoCount: k.v, pictureCount: k.p, inList: u.list.includes(f.id), myRating: u.ratings[f.id] || 0 }; }),
      videos: n.videos.map((v) => this.pub(this.lib.get(v), profile, top)),
      pictures: n.pictures.map((pid) => { const p = this.lib.pics.get(pid); return { id: pid, name: p.name, thumb: `/img/${pid}/thumb`, full: `/pic/${pid}` }; })
    };
  }
  // A library's own dashboard (its tab's home page): only that library's content.
  libHome(profile, libName) {
    const top = this.top10(), u = this.store.user(profile.id);
    const P = (i) => this.pub(i, profile, top);
    const inLib = (i) => i && i.lib === libName && this.canSee(i.type === 'episode' ? this.lib.get(i.showId) || i : i, profile);
    const titles = this.titles(profile).filter((i) => i.lib === libName).sort((a, b) => b.added - a.added);
    const rows = [];
    const cw = this.continueWatching(profile).map((id) => this.lib.get(id)).filter(inLib);
    if (cw.length) rows.push({ id: 'continue', title: 'Your seats are saved', kind: 'wide', items: cw.map(P) });
    const eps = this.lib.all().filter((i) => i.file && inLib(i) && (i.type === 'episode' || i.type === 'video')).sort((a, b) => b.added - a.added).slice(0, 20);
    if (eps.length && titles.some((t) => t.type === 'show')) rows.push({ id: 'newest', title: 'Newest videos', kind: 'wide', items: eps.map(P) });
    if (titles.length) rows.push({ id: 'recent', title: 'Recently added', kind: titles[0].private || titles[0].type === 'video' ? 'wide' : undefined, link: true, items: titles.slice(0, 20).map(P) });
    // Favorites and ratings, for everything in this section: titles, videos and (in private sections) folders
    const card = (id) => { const i = this.lib.get(id); if (i) return inLib(i) ? P(i) : null; const n = this.folderInLib(id, libName, profile); return n ? this.folderCard(n, profile) : null; };
    const favs = u.list.map(card).filter(Boolean);
    const wide = (xs) => xs.some((x) => x.private || x.type === 'video' || x.type === 'episode' || x.type === 'folder') ? 'wide' : undefined;
    if (favs.length) rows.push({ id: 'list', title: 'Favorites', kind: wide(favs), link: true, items: favs });
    const rated = Object.entries(u.ratings).filter(([, r]) => r > 0).sort((a, b) => b[1] - a[1]).map(([id]) => card(id)).filter(Boolean);
    if (rated.length) rows.push({ id: 'rated', title: 'Your top rated', kind: wide(rated), items: rated.slice(0, 30) });
    const done = Object.entries(u.progress).filter(([, p]) => p.done).sort((a, b) => b[1].updated - a[1].updated).map(([id]) => this.lib.get(id)).filter(inLib);
    const seen = new Set(); const rewatch = [];
    for (const e of done) { const k = e.showId || e.id; if (!seen.has(k)) { seen.add(k); rewatch.push(this.lib.get(k)); } }
    if (rewatch.length) rows.push({ id: 'watched', title: 'Watched recently', kind: rewatch[0]?.private ? 'wide' : undefined, link: true, items: rewatch.filter(Boolean).slice(0, 20).map(P) });
    const hero = titles.find((t) => t.backdrop) || titles[0];
    return { hero: hero ? P(hero) : null, heroPlot: hero?.plot || '', rows, count: titles.length };
  }
  browse(profile, type, genre, sort, lib) {
    let t = this.titles(profile).filter((i) => lib ? i.lib === lib : (!type || i.type === type) && !this.isOwnSection(i));
    if (genre) t = t.filter((i) => i.genres?.includes(genre));
    t.sort(sort === 'az' ? (a, b) => a.title.localeCompare(b.title) : sort === 'year' ? (a, b) => (b.year || 0) - (a.year || 0) : (a, b) => b.added - a.added);
    const genres = [...new Set(this.titles(profile).filter((i) => lib ? i.lib === lib : (!type || i.type === type) && !this.isOwnSection(i)).flatMap((i) => i.genres || []))].sort();
    return { items: t.map((i) => this.pub(i, profile)), genres };
  }

  // ---------- Search: plain words, parsed locally (no AI service, no network) ----------
  search(profile, q, f = {}) {
    const top = this.top10(), u = this.store.user(profile.id);
    q = String(q || '').toLowerCase().trim();
    const want = { genres: new Set(), maxMin: f.maxMin ? +f.maxMin : null, minMin: null, year: null, type: f.type || null, unfinished: false, words: [] };
    const MOODS = {
      'funny|comedy|laugh|hilarious|silly|light|lighthearted|feel good|feel-good|upbeat|cheerful|fun': ['Comedy', 'Family', 'Animation', 'Music', 'Musical'],
      'scary|horror|spooky|creepy|frightening': ['Horror', 'Thriller'],
      'dark|gritty|tense|suspense|thrilling|edge': ['Thriller', 'Crime', 'Mystery', 'Drama'],
      'mystery|whodunit|detective': ['Mystery', 'Crime'],
      'romantic|romance|love story|date night': ['Romance'],
      'action|explosive|fight|adrenaline': ['Action', 'Adventure'],
      'sci-fi|scifi|science fiction|space|future|aliens': ['Science Fiction', 'Sci-Fi', 'Sci-Fi & Fantasy'],
      'fantasy|magic|dragons': ['Fantasy', 'Sci-Fi & Fantasy'],
      'kids|family|children|cartoon|animated|ages': ['Family', 'Animation', 'Kids'],
      'documentary|true story|real life|docuseries': ['Documentary'],
      'sad|emotional|moving|tearjerker|cry': ['Drama'],
      'history|historical|war|period': ['History', 'War'],
      'music|musical|concert': ['Music', 'Musical'],
      'crime|heist|gangster': ['Crime'],
      'western|cowboy': ['Western']
    };
    let rest = q;
    for (const [keys, genres] of Object.entries(MOODS)) {
      for (const k of keys.split('|')) if (new RegExp(`\\b${k.replace(/[-]/g, '[- ]?')}\\b`).test(rest)) { genres.forEach((g) => want.genres.add(g.toLowerCase())); rest = rest.replace(new RegExp(`\\b${k}\\b`, 'g'), ' '); }
    }
    let m;
    if ((m = rest.match(/(?:under|less than|shorter than|max|no more than|<)\s*(\d+(?:\.\d+)?)\s*(hours|hour|hrs|hr|h|minutes|mins|min|m)?\b/))) { const n = +m[1]; want.maxMin = /^h/.test(m[2] || '') || n <= 4 ? n * 60 : n; rest = rest.replace(m[0], ' '); }
    if (/not too long|short|quick|something short/.test(rest)) { want.maxMin ??= 110; rest = rest.replace(/not too long|something short|short|quick/g, ' '); }
    if (/\blong\b|epic/.test(rest)) { want.minMin = 140; rest = rest.replace(/\blong\b|epic/g, ' '); }
    if ((m = rest.match(/\b(?:from|in|of)?\s*((?:19|20)\d{2})\b/))) { want.year = +m[1]; rest = rest.replace(m[0], ' '); }
    if ((m = rest.match(/\b(19|20)?(\d)0s\b/))) { want.decade = (m[1] ? +(m[1] + m[2] + '0') : (+m[2] >= 3 ? 1900 + +m[2] * 10 : 2000 + +m[2] * 10)); rest = rest.replace(m[0], ' '); }
    if (/(haven'?t|not) finished|half[- ]watched|started|unfinished|in progress/.test(rest)) { want.unfinished = true; rest = rest.replace(/(haven'?t|not) finished|half[- ]watched|unfinished|in progress|started/g, ' '); }
    if (/\b(our|my|family|home) (videos?|movies|clips)\b|home videos?/.test(rest)) { want.type = 'video'; rest = rest.replace(/\b(our|my|family|home) (videos?|movies|clips)\b|home videos?/g, ' '); }
    else if (/\b(shows?|series|tv)\b/.test(rest)) { want.type ??= 'show'; rest = rest.replace(/\b(shows?|series|tv)\b/g, ' '); }
    else if (/\b(movies?|films?)\b/.test(rest)) { want.type ??= 'movie'; rest = rest.replace(/\b(movies?|films?)\b/g, ' '); }
    const STOP = new Set('a an the and or but i im i\'m want wanna something some to watch for with that is isnt not too me us we show give find like any anything please about of in on at it be really very kind sort type mood feel feeling tonight night today'.split(' '));
    want.words = rest.split(/[^a-z0-9']+/).filter((w) => w.length > 1 && !STOP.has(w));

    const runtimeOf = (i) => i.type === 'show' ? (this.episodesOf(i)[0]?.runtime || null) : i.runtime;
    const res = [];
    for (const it of this.shared(profile)) {
      if (want.type && it.type !== want.type) continue;
      if (f.genre && !it.genres?.includes(f.genre)) continue;
      if (f.maxRating != null && maturity(it) > +f.maxRating) continue;
      const files = it.type === 'show' ? this.episodesOf(it).slice(0, 1) : [it];
      const med = files[0]?.file ? this.media(files[0]) : null;
      if (f.audio && !(med?.audio || []).some((a) => a.lang === f.audio)) continue;
      if (f.subs && !(med?.subs || []).some((s) => s.lang === f.subs)) continue;
      if (f.access === 'ad' && !(med?.audio || []).some((a) => a.ad)) continue;
      if (f.access === 'sdh' && !(med?.subs || []).some((s) => s.sdh)) continue;
      const rt = runtimeOf(it);
      if (want.maxMin && rt && rt > want.maxMin) continue;
      if (want.maxMin && !rt && it.type === 'movie') continue;
      if (want.minMin && (!rt || rt < want.minMin)) continue;
      if (want.year && it.year !== want.year) continue;
      if (want.decade && !(it.year >= want.decade && it.year < want.decade + 10)) continue;
      if (want.unfinished) {
        const ids = it.type === 'show' ? it.episodeIds : [it.id];
        if (!ids.some((x) => u.progress[x] && !u.progress[x].done)) continue;
      }
      let score = 1;
      if (want.genres.size) {
        const hits = (it.genres || []).filter((g) => want.genres.has(g.toLowerCase())).length;
        if (!hits) continue; score += hits * 3;
      }
      if (want.words.length) {
        const hay = [it.title, it.plot, it.album, ...(it.genres || []), ...(it.tags || []), ...(it.cast || []).flatMap((c) => [c.name, c.role]), it.type === 'show' ? this.episodesOf(it).map((e) => e.title).join(' ') : ''].join(' ').toLowerCase();
        const title = it.title.toLowerCase();
        let wh = 0;
        for (const w of want.words) { if (title.includes(w)) wh += 5; else if (hay.includes(w)) wh += 1; }
        if (!wh) continue; score += wh;
      }
      score += (u.ratings[it.id] || 0) + (top.includes(it.id) ? 1 : 0);
      res.push({ it, score });
    }
    res.sort((a, b) => b.score - a.score || b.it.added - a.it.added);
    const understood = [];
    if (want.type) understood.push({ movie: 'movies', show: 'shows', video: 'home videos' }[want.type]);
    if (want.genres.size) understood.push([...want.genres].slice(0, 3).join(', '));
    if (want.maxMin) understood.push(`under ${want.maxMin} min`);
    if (want.minMin) understood.push(`over ${want.minMin} min`);
    if (want.year) understood.push(`from ${want.year}`);
    if (want.decade) understood.push(`${want.decade}s`);
    if (want.unfinished) understood.push('not finished yet');
    if (want.words.length) understood.push(`“${want.words.join(' ')}”`);
    return { items: res.slice(0, 60).map((r) => this.pub(r.it, profile, top)), understood };
  }
  facets(profile) {
    const audio = new Set(), subs = new Set(), genres = new Set();
    for (const it of this.shared(profile)) {
      (it.genres || []).forEach((g) => genres.add(g));
      const f = it.type === 'show' ? this.episodesOf(it)[0] : it;
      if (!f?.file) continue;
      const m = this.media(f); m.audio.forEach((a) => audio.add(a.lang)); m.subs.forEach((s) => subs.add(s.lang));
    }
    return { audio: [...audio].sort(), subs: [...subs].sort(), genres: [...genres].sort() };
  }
}

module.exports = { Catalog, maturity, langName };
