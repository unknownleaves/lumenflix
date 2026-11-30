'use strict';
// Lumenflix app support: devices (phones running the Android app) and the addresses they use to reach this server.
//
// - A device gets its own random key when it's connected (paired). The house password is never stored on the phone.
//   Only a hash of the key is kept here, and any device can be signed out (revoked) from Settings.
// - Pairing is done with the house password, or with a one-time link made in Settings (expires in 10 minutes).
// - The server learns its own addresses from how people reach it: home IP addresses and remote links
//   (e.g. UGREEN's *.ugdocker.link). The app uses those to connect without anyone typing an address.
const crypto = require('crypto');
const net = require('net');
const SEC = require('./security');

class Devices {
  constructor(store, secretFn) {
    this.store = store; this.secret = secretFn;
    store.state.devices ??= store.load('devices.json', []);
    store.state.addresses ??= store.load('addresses.json', { local: [], remote: [] });
    this.codes = new Map();   // one-time pairing codes (memory only)
    this.seenAt = new Map();
  }
  get list() { return this.store.get('devices'); }
  serverId() { return crypto.createHash('sha256').update(this.secret() + ':server-id').digest('hex').slice(0, 20); }
  hash(token) { return crypto.createHmac('sha256', this.secret()).update('device:' + token).digest('hex'); }

  issue(name, ip) {
    const token = crypto.randomBytes(32).toString('base64url');
    const d = { id: crypto.randomBytes(6).toString('hex'), name: String(name || 'Android phone').replace(/[^\w .,'()&+-]/g, '').slice(0, 40) || 'Android phone', hash: this.hash(token), created: Date.now(), lastSeen: Date.now(), lastIP: ip || '' };
    this.list.push(d); this.store.save('devices');
    return { token, device: d };
  }
  check(token) {
    if (!token || token.length < 20 || token.length > 100) return null;
    const h = this.hash(token);
    const d = this.list.find((x) => x.hash.length === h.length && crypto.timingSafeEqual(Buffer.from(x.hash), Buffer.from(h)));
    if (d && Date.now() - (this.seenAt.get(d.id) || 0) > 300000) { this.seenAt.set(d.id, Date.now()); d.lastSeen = Date.now(); this.store.save('devices'); }
    return d || null;
  }
  revoke(id) { const n = this.list.length; this.store.set('devices', this.list.filter((d) => d.id !== id)); return this.list.length !== n; }
  pub(d) { return { id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen, lastIP: d.lastIP }; }

  newCode() {
    const now = Date.now();
    for (const [c, v] of this.codes) if (v.until < now || v.used) this.codes.delete(c);
    const code = crypto.randomBytes(24).toString('base64url');
    this.codes.set(code, { until: now + 600000, used: false });
    return code;
  }
  useCode(code) {
    const v = this.codes.get(String(code || ''));
    if (!v || v.used || v.until < Date.now()) return false;
    v.used = true; this.codes.delete(code);
    return true;
  }

  // Remember how this server is reached (newest first, a few of each)
  learn(req) {
    const host = String(req.headers.host || '').toLowerCase();
    const name = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!name) return;
    const a = this.store.get('addresses'); let changed = false;
    const add = (list, v) => { if (list[0] === v) return; const i = list.indexOf(v); if (i > -1) list.splice(i, 1); list.unshift(v); list.length = Math.min(list.length, 4); changed = true; };
    if (net.isIP(name) && SEC.isPrivateIP(name) && !/^172\.(1[6-9]|2\d|3[01])\./.test(name)) add(a.local, name);   // home IP (not Docker's internal 172.16-31)
    else if (/\.ugdocker\.link$|\.ts\.net$/.test(name)) add(a.remote, 'https://' + host);
    if (changed) this.store.save('addresses');
  }
  addresses() {
    const a = this.store.get('addresses'); const manual = this.store.get('settings').remoteAddress;
    const fixed = String(process.env.LUMENFLIX_REMOTE || '').split(',').map((x) => x.trim().replace(/\/+$/, '')).filter((x) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(x));
    const remote = [...new Set([...fixed, manual, ...a.remote].filter(Boolean))];
    return { local: [...a.local], remote };
  }
}

module.exports = { Devices };
