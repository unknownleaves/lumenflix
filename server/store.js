'use strict';
// Tiny JSON-file store. Everything lives in DATA_DIR so the container is stateless.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'cache', 'subs'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'cache', 'art'), { recursive: true });
    this.timers = {};
    this.state = {
      settings: this.load('settings.json', {
        secret: crypto.randomBytes(24).toString('hex'),
        allowRemux: true,          // copy video, convert audio only (cheap)
        allowFullConvert: false,   // re-encode video (expensive) - off by default
        maxConverting: 1,
        scanMinutes: 30,
        liveM3u: '',
        onlineMeta: true,          // fetch posters + info from the web by title
        tmdbKey: '',               // optional: better matches with a free TMDB key
        serverName: 'Lumenflix',
        translate: { on: false, model: 'base', auto: false }   // subtitles for foreign-language parts, made on the NAS
      }),
      profiles: this.load('profiles.json', []),
      userdata: this.load('userdata.json', {}),   // profileId -> {progress, list, ratings, moments, reminders, prefs}
      plays: this.load('plays.json', []),         // [{id, showId, profile, at}]
      requests: this.load('requests.json', []),
      probes: this.load('probes.json', {}),       // fileKey -> probe info
      markers: this.load('markers.json', {}),     // showId|itemId -> {introStart, introEnd}
      firstSeen: this.load('firstseen.json', {}), // relPath -> timestamp
      meta: this.load('meta.json', {}),           // online lookups, keyed by type|title|year
      formats: this.load('formats.json', {}),     // VR/3D format chosen for a video: itemId -> {projection, stereo, swap}
      translations: this.load('translations.json', {}), // English subtitles made on the NAS for foreign-language parts: fileKey -> status
      idents: this.load('idents.json', {}),       // real titles found for misnamed files: fileKey|mtime -> result
      people: this.load('people.json', {}),       // published profile photos/pages by name (private sections, opt-in)
      socials: this.load('socials.json', {}),     // a model's profile on her folder: pages you added, note, photo
      ready: this.load('ready.json', {})          // phone-ready copies made in the background: fileKey|mtime -> state
    };
    this.save('settings');
  }
  load(file, def) {
    try { return Object.assign(Array.isArray(def) ? [] : {}, def, JSON.parse(fs.readFileSync(path.join(this.dir, file), 'utf8'))); }
    catch { return def; }
  }
  get(key) { return this.state[key]; }
  set(key, val) { this.state[key] = val; this.save(key); }
  // Debounced, atomic write.
  save(key) {
    clearTimeout(this.timers[key]);
    this.timers[key] = setTimeout(() => this.flush(key), 400);
  }
  flush(key) {
    const file = path.join(this.dir, (key === 'firstSeen' ? 'firstseen' : key) + '.json');
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.state[key]));
    fs.renameSync(tmp, file);
  }
  flushAll() { for (const k of Object.keys(this.state)) { clearTimeout(this.timers[k]); this.flush(k); } }
  user(pid) {
    const ud = this.state.userdata;
    if (!ud[pid]) ud[pid] = {};
    const u = ud[pid];
    u.progress ??= {}; u.list ??= []; u.ratings ??= {}; u.moments ??= []; u.reminders ??= []; u.prefs ??= { autoplayNext: true }; u.dismissed ??= {};
    return u;
  }
  touchUser() { this.save('userdata'); }
}

module.exports = { Store };
