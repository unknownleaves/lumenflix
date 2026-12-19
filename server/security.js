'use strict';
// Lumenflix security: who may connect, how hard it is to guess the password, and what browsers are told to allow.
const crypto = require('crypto');
const net = require('net');

// ---------- addresses ----------
function isPrivateIP(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (!net.isIP(ip)) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) /* CGNAT/Tailscale */ || a === 127;
  }
  const l = ip.toLowerCase();
  return l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}
// The address of the person connecting. Forwarded headers are only believed when they come from a
// private-network relay (e.g. UGREEN's remote-link connector or Docker), never from the open internet.
function clientIP(req) {
  const sock = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (isPrivateIP(sock)) {
    // the LAST entry is the one our own relay added; earlier entries could be typed in by anyone
    const fwd = String(req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',').pop() || '').trim();
    if (fwd && net.isIP(fwd.replace(/^::ffff:/, ''))) return fwd.replace(/^::ffff:/, '');
  }
  return sock;
}
const hostOf = (req) => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
// Reached from outside the home network? (through a relay, a port-forward, or any public host name)
function isRemote(req) {
  if (!isPrivateIP(clientIP(req))) return true;
  const h = hostOf(req);
  return /\.ugdocker\.link$|\.ug\.link$|\.ugreenlink\.|quickconnect|\.ts\.net$/.test(h) || (!!h && !net.isIP(h) && h.includes('.') && !/\.(local|lan|home|internal|home\.arpa|localdomain)$/.test(h) && !ALLOWED.has(h));
}

// ---------- DNS-rebinding guard: only answer to names that are really this server ----------
const ALLOWED = new Set(String(process.env.ALLOWED_HOSTS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean));
function hostAllowed(req) {
  const h = hostOf(req);
  if (!h) return false;
  if (net.isIP(h) || h === 'localhost') return true;
  if (!h.includes('.')) return true;                                   // plain device name on the LAN, e.g. "touchspace"
  if (/\.(local|lan|home|internal|home\.arpa|localdomain)$/.test(h)) return true;
  if (/\.ugdocker\.link$|\.ug\.link$|\.ts\.net$/.test(h)) return true;   // UGREEN links (ugdocker.link, ug.link), Tailscale names
  return ALLOWED.has(h) || [...ALLOWED].some((a) => a.startsWith('*.') && h.endsWith(a.slice(1)));
}

// ---------- guessing protection ----------
// Each address gets 5 wrong tries; then it's locked for 1 minute, doubling each time up to 1 hour.
// A flood of failures from everywhere at once also slows every failed attempt down.
class Throttle {
  constructor(free = 5) { this.free = free; this.m = new Map(); this.recent = []; }
  blocked(key) { const t = this.m.get(key); return t && Date.now() < t.until ? Math.ceil((t.until - Date.now()) / 1000) : 0; }
  fail(key) {
    const now = Date.now();
    this.recent = this.recent.filter((x) => now - x < 600000); this.recent.push(now);
    const t = this.m.get(key) || { n: 0, locks: 0, until: 0, at: now };
    if (now - t.at > 3600000) { t.n = 0; t.locks = 0; }
    t.n++; t.at = now;
    if (t.n >= this.free) { t.n = 0; t.locks++; t.until = now + Math.min(3600000, 60000 * 2 ** (t.locks - 1)); }
    this.m.set(key, t);
    if (this.m.size > 5000) for (const [k, v] of this.m) if (now - v.at > 3600000) this.m.delete(k);
    return t.until > now ? Math.ceil((t.until - now) / 1000) : 0;
  }
  ok(key) { this.m.delete(key); }
  get underAttack() { return this.recent.length > 30; }
  get lockdown() { return this.recent.length > 100; }   // a real attack: pause attempts from outside the home network
}

// Constant-time compare that doesn't reveal the password's length
function sameSecret(a, b, key) {
  const h = (x) => crypto.createHmac('sha256', key).update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

// ---------- what browsers are told ----------
function securityHeaders(req) {
  const https = req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').includes('https');
  return {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), payment=(), usb=(), microphone=(self), fullscreen=(self), picture-in-picture=(self), xr-spatial-tracking=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" + (https ? '; upgrade-insecure-requests' : ''),
    ...(String(req.headers['x-forwarded-proto'] || '').includes('https') ? { 'Strict-Transport-Security': 'max-age=15552000' } : {})
  };
}
// Changes must come from Lumenflix's own pages (cross-site request forgery). Lumenflix's app adds an
// X-Lumenflix header to every change; another website can't add custom headers to a request to this server
// without the browser asking first (CORS), which Lumenflix never allows. Works the same behind any relay.
function sameOrigin(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  return req.headers['x-lumenflix'] === '1';
}
const cookieFlags = (req) => `Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : ''}`;

// ---------- outbound requests: only to the places Lumenflix is meant to talk to ----------
const IMAGE_HOSTS = ['mzstatic.com', 'tvmaze.com', 'myanimelist.net', 'tmdb.org', 'metahub.space', 'theporndb.net', 'metadataapi.net'];
const imageHostOK = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && IMAGE_HOSTS.some((h) => x.hostname === h || x.hostname.endsWith('.' + h)); } catch { return false; } };
// Live TV sources: a network tuner or IPTV address, never a file inside the container or a cloud-metadata address
function streamURLOK(u) {
  try {
    const x = new URL(u);
    if (!['http:', 'https:', 'rtsp:', 'udp:', 'rtp:'].includes(x.protocol)) return false;
    const h = x.hostname.replace(/^\[|\]$/g, '');
    if (h === 'localhost' || /^127\.|^0\.|^169\.254\.|^::1$|^fe80:/i.test(h) || h === 'metadata.google.internal') return false;
    return true;
  } catch { return false; }
}

module.exports = { isPrivateIP, clientIP, isRemote, hostAllowed, Throttle, sameSecret, securityHeaders, sameOrigin, cookieFlags, imageHostOK, streamURLOK };
