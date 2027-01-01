// Run with node tools/cast-test.js. Uses a separate, disposable local library.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

require('node:test')('TV handoff is profile-bound and single-use', async (test) => {
  const root = fs.mkdtempSync(require('node:os').tmpdir() + '/lf-test-');
  fs.mkdirSync(root + '/media');
  fs.writeFileSync(root + '/media/PairTest (2000).mp4', 'test');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [require.resolve('../server/server.js')], {
    env: { ...process.env, PORT: port, HTTPS_PORT: 0, DATA_DIR: root + '/data',
      LIBRARIES: 'Movies=movies:' + root + '/media', LUMENFLIX_PASSWORD: '' }
  });
  test.after(async () => {
    if (server.exitCode === null) { server.kill(); await once(server, 'exit'); }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + port + '/api/';
  for (let i = 0; i < 50; i++) {
    if (await fetch(base + 'hello').catch(() => null)) break;
    await delay(100);
  }
  const post = (path, data, cookie = '') => fetch(base + path, {
    method: 'POST', headers: { cookie, 'X-Lumenflix': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const cookie = r => r.headers.get('set-cookie').split(';')[0];
  const home = cookie(await post('profiles', { name: 'Home' }));
  const other = await (await post('profiles', { name: 'Other' }, home)).json();
  const guest = cookie(await post('select', { id: other.id }));
  const screen = data => post('cast/screen', data, home);
  const tv = await (await screen({})).json();
  const { items } = await (await fetch(base + 'search?q=pairtest', { headers: { cookie: home } })).json();
  const video = { id: items[0].id, t: 35.5 };
  const send = (user = home) => post('cast/send', { code: tv.code, ...video }, user);
  assert.equal((await send(guest)).status, 409);
  assert.equal((await screen({ ...tv, key: 'wrong' })).status, 410);
  assert.equal((await send()).status, 408);
  assert.deepEqual(await (await screen(tv)).json(), {});
  const response = send();
  let result;
  for (let i = 0; i < 20; i++) {
    await delay(100);
    result = await (await screen(tv)).json();
    if (result.id) break;
  }
  assert.deepEqual(result, video);
  assert.equal((await response).status, 200);
  assert.equal((await send()).status, 409);
  assert.equal((await screen(tv)).status, 410);

  const list = async cookie => (await (await fetch(base + 'cast/devices', { headers: { cookie } })).json()).devices;
  for (const locked of [true, false]) {
    const name = 'Living room';
    const receiver = await (await screen({ name, locked })).json();
    const target = receiver.target;
    assert.deepEqual(await list(home), [{ name, target, locked }]);
    assert.deepEqual(await list(guest), []);
    const cast = code => post('cast/send', { ...video, target, code }, home);
    if (locked) {
      assert.equal((await cast()).status, 403);
      assert.equal((await cast('000000')).status, 403);
    }
    const request = cast(locked ? receiver.code : undefined);
    let delivery;
    for (let i = 0; i < 20; i++) {
      await delay(100);
      delivery = await (await screen(receiver)).json();
      if (delivery.ticket) break;
    }
    assert.ok(delivery.ticket);
    assert.deepEqual(await list(home), []);
    assert.equal((await cast(receiver.code)).status, 409);
    assert.deepEqual(await (await screen(receiver)).json(), delivery);
    assert.equal((await screen({ ...receiver, ack: 'invalid' })).status, 409);
    assert.deepEqual(await (await screen({ ...receiver, ack: delivery.ticket })).json(), video);
    assert.equal((await request).status, 200);
    assert.deepEqual(await list(home), []);
  }
});
