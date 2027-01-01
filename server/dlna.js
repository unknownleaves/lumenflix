'use strict';
// Search only for media receivers. Never follow redirects or contact a different
// host from the one that answered the multicast request.
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const net = require('node:net');
const { isPrivateIP } = require('./security');
const receivers = new Map();
const leases = new Map();
const privateHost = ip => net.isIPv4(ip) && isPrivateIP(ip) && !ip.startsWith('127.');
let nextSearch = 0;

function endpoint(value, ip, base) {
  const url = new URL(value, base);
  if (!privateHost(ip) || url.protocol !== 'http:' || url.hostname !== ip || url.username || url.password)
    throw Error('Invalid receiver address');
  return url;
}
async function request(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(1800) });
  if (!response.ok) { await response.body?.cancel(); throw Error('Receiver refused request'); }
  let xml = '';
  for await (const chunk of response.body) {
    xml += Buffer.from(chunk).toString();
    if (xml.length > 256000) throw Error('Oversized device response');
  }
  return xml;
}
const field = (xml, tag) => (xml.match(new RegExp('<(?:[\\w-]+:)?' + tag + '(?:\\s[^>]*)?>([^<]*)<', 'i'))?.[1] || '').trim().replaceAll('&amp;', '&');
function parseDevice(xml, ip, location) {
  const name = field(xml, 'friendlyName').slice(0, 64);
  if (!name) return;
  const services = xml.match(/<(?:[\w-]+:)?service\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?service>/gi) || [];
  for (const service of services) {
    const type = field(service, 'serviceType');
    const control = field(service, 'controlURL');
    if (/^urn:schemas-upnp-org:service:AVTransport:\d+$/.test(type) && control) {
      const base = field(xml, 'URLBase') || location;
      return { ip, name, type, control: endpoint(control, ip, base) };
    }
  }
  if (/fire\s*tv|amazon|chromecast|google tv|samsung|smart.?tv|roku/i.test(name + ' ' + field(xml, 'modelName') + ' ' + field(xml, 'manufacturer')))
    return { ip, name };
}
function search() {
  if (Date.now() < nextSearch) return;
  nextSearch = Date.now() + 6000;
  const socket = dgram.createSocket('udp4');
  const seen = new Set();
  const timer = setTimeout(() => socket.close(), 2600);
  socket.on('error', () => { clearTimeout(timer); socket.close(); });
  socket.on('message', async (msg, { address: ip }) => {
    if (!privateHost(ip) || seen.size >= 48 || msg.length > 8192) return;
    const location = msg.toString().match(/^location:\s*([^\r\n]+)/im)?.[1]?.trim();
    if (!location || seen.has(location)) return;
    seen.add(location);
    try {
      const device = parseDevice(await request(endpoint(location, ip)), ip, location);
      if (!device) return;
      const old = receivers.get(ip);
      if (old?.control && !device.control) return;
      const target = old?.name === device.name ? old.target : 'lan-' + crypto.randomUUID();
      receivers.set(ip, { ...device, target, expires: Date.now() + 20000 });
    } catch { /* A sleeping or incompatible receiver must not block discovery. */ }
  });
  socket.bind(0, () => {
    socket.setMulticastTTL(4);
    for (const st of ['urn:schemas-upnp-org:device:MediaRenderer:1', 'urn:schemas-upnp-org:service:AVTransport:1', 'urn:dial-multiscreen-org:service:dial:1']) {
      const message = ['M-SEARCH * HTTP/1.1', 'HOST: 239.255.255.250:1900', 'MAN: "ssdp:discover"', 'MX: 2', 'ST: ' + st, '', ''].join('\r\n');
      socket.send(message, 1900, '239.255.255.250');
    }
  });
}
function list() {
  search();
  for (const [ip, tv] of receivers) if (tv.expires <= Date.now()) receivers.delete(ip);
  return [...receivers.values()].map(tv => ({ target: tv.target, name: tv.name, locked: false, kind: tv.control ? 'DLNA' : 'system' }));
}
function soap(tv, action, args) {
  const body = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    '<s:Body><u:' + action + ' xmlns:u="' + tv.type + '"><InstanceID>0</InstanceID>' +
    args + '</u:' + action + '></s:Body></s:Envelope>';
  return request(tv.control, { method: 'POST', body, headers: {
    'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: '"' + tv.type + '#' + action + '"'
  } });
}
async function play(target, origin, item, t, mime) {
  const tv = [...receivers.values()].find(r => r.target === target && r.expires > Date.now());
  if (!tv?.control || tv.busy) throw Error('Receiver unavailable');
  tv.busy = true;
  const token = crypto.randomBytes(32).toString('hex');
  const url = origin + '/tv-stream/' + token + '.' + item.file.ext;
  const metadata = '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">' +
    '<item id="1" parentID="0" restricted="1"><dc:title>Lumenflix</dc:title><upnp:class>object.item.videoItem</upnp:class>' +
    '<res protocolInfo="http-get:*:' + mime + ':*">' + url + '</res></item></DIDL-Lite>';
  const escaped = metadata.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const lease = { ip: tv.ip, item, expires: Date.now() + 60000 };
  leases.set(token, lease);
  try {
    await soap(tv, 'SetAVTransportURI', '<CurrentURI>' + url + '</CurrentURI><CurrentURIMetaData>' + escaped + '</CurrentURIMetaData>');
    await soap(tv, 'Play', '<Speed>1</Speed>');
    if (t >= 1) {
      const time = [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60].map(n => String(n).padStart(2, '0')).join(':');
      await soap(tv, 'Seek', '<Unit>REL_TIME</Unit><Target>' + time + '</Target>').catch(() => {});
    }
    for (let i = 0; !lease.started && i < 20; i++) await new Promise(resolve => setTimeout(resolve, 100));
    if (!lease.started) throw Error('TV did not request video');
  } catch (e) { leases.delete(token); throw e; }
  finally { tv.busy = false; }
}
function media(token, ip, method) {
  const lease = leases.get(token);
  if (!lease || lease.ip !== ip || lease.expires <= Date.now()) return;
  if (method === 'GET' && !lease.started) {
    lease.started = true;
    lease.expires = Date.now() + 6 * 3600000;
  }
  return lease.item;
}
setInterval(() => {
  for (const [key, lease] of leases) if (lease.expires <= Date.now()) leases.delete(key);
}, 60000).unref();
module.exports = { list, play, media, parseDevice, privateHost };
