'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const dlna = require('../server/dlna');

test('SSDP discovery and direct handoff to an AVTransport receiver', async t => {
  const ip = '192.168.10.30';
  const location = 'http://' + ip + ':9197/description.xml';
  const xml = '<device><friendlyName>Living Room</friendlyName><serviceList><service>' +
    '<serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>' +
    '<controlURL>/transport</controlURL></service></serviceList></device>';
  assert.throws(() => dlna.parseDevice(xml.replace('/transport', 'http://127.0.0.1/'), ip, location));
  const socket = new EventEmitter();
  socket.bind = (_, cb) => cb();
  socket.setMulticastTTL = socket.close = () => {};
  socket.send = msg => {
    assert.match(msg, /^M-SEARCH/);
    socket.emit('message', Buffer.from('HTTP/1.1 200 OK\r\nLOCATION: ' + location + '\r\n'), { address: ip });
  };
  t.mock.method(require('node:dgram'), 'createSocket', () => socket);
  const commands = [];
  const item = { file: { ext: 'mp4' } };
  let token;
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (url.href === location) return new Response(xml);
    assert.equal(url.href, 'http://' + ip + ':9197/transport');
    const action = opts.headers.SOAPAction.split('#')[1].slice(0, -1);
    commands.push(action);
    if (action === 'SetAVTransportURI') token = opts.body.match(/tv-stream\/([a-f0-9]+)\.mp4/)[1];
    if (action === 'Play') {
      assert.equal(dlna.media(token, '192.168.10.31', 'GET'), undefined);
      assert.equal(dlna.media(token, ip, 'GET'), item);
    }
    if (action === 'Seek') assert.match(opts.body, /00:01:05/);
    return new Response('');
  });
  dlna.list();
  await new Promise(resolve => setImmediate(resolve));
  const [tv] = dlna.list();
  assert.equal(tv.kind, 'DLNA');
  assert.equal(tv.name, 'Living Room');
  await dlna.play(tv.target, 'http://192.168.10.10:8787', item, 65, 'video/mp4');
  assert.deepEqual(commands, ['SetAVTransportURI', 'Play', 'Seek']);
});
