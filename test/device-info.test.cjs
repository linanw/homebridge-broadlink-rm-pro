const assert = require('node:assert/strict');
const {fork} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('Homebridge settings serve only this plugin’s source IDs and typed network addresses', {timeout: 10000}, async t => {
  const root = path.join(__dirname, '..');
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'hb-device-info-'));
  t.after(() => fs.rm(storage, {recursive: true, force: true}));
  const secret = 'private-value-never-returned';
  const username = '02:00:00:00:00:21';
  const {alias, packages} = require(path.join(root, 'homebridge-ui/devices.js'));
  const accessory = (displayName, device) => ({plugin: packages[0], platform: alias, displayName, context: {device}});
  const write = (file, value) => fs.writeFile(file, JSON.stringify(value));
  const block = {hosts: [{address: '192.0.2.3', mac: 'AA:BB:CC:DD:EE:FF'}, {address: '192.0.2.5'}], accessories: [
    {type: 'switch', name: '<lamp>', matterId: 'remote-1', host: 'aa:bb:cc:dd:ee:ff', data: {on: secret}},
    {type: 'switch', name: 'Unresolved', host: 'room.invalid', data: {on: secret}},
  ]};
  const cached = [];
  const {recordPath} = require(path.join(root, 'lib/network.cjs'));
  const {identityFor} = require(path.join(root, 'lib/matter.cjs'));
  const file = recordPath(storage, {_bridge: {username}});
  await fs.mkdir(path.dirname(file));
  await write(file, {hosts: [{ip: '192.0.2.4', mac: 'AA:BB:CC:DD:EE:FF'}, {ip: '192.0.2.5', mac: 'AA:BB:CC:DD:EE:05'}, {ip: '192.0.2.6', mac: ''}], first: 'AA:BB:CC:DD:EE:FF'});
  const fallback = identityFor({name: 'Unresolved', host: 'room.invalid', config: block.accessories[1]});
  const expected = [
    ['<lamp>', 'remote-1', '192.0.2.4', 'AA:BB:CC:DD:EE:FF'],
    ['Unresolved', fallback, '', ''],
    ['Broadlink transmitter', 'AA:BB:CC:DD:EE:FF', '192.0.2.4', 'AA:BB:CC:DD:EE:FF'],
    ['Broadlink transmitter', 'AA:BB:CC:DD:EE:05', '192.0.2.5', 'AA:BB:CC:DD:EE:05'],
    ['Broadlink transmitter', '', '192.0.2.6', ''],
  ];
  const config = {platform: alias, _bridge: {username}, ...block};
  await write(path.join(storage, 'config.json'), {platforms: [config]});
  await fs.mkdir(path.join(storage, 'accessories'));
  await write(path.join(storage, 'accessories', 'cachedAccessories.020000000021'), [
    ...cached, {plugin: 'unrelated', platform: alias, displayName: secret, context: {device: {id: secret, mac: secret}}},
  ]);
  await write(path.join(storage, 'accessories', 'cachedAccessories'), [accessory(secret, {id: secret, mac: secret})]);
  const child = fork(path.join(root, 'homebridge-ui/server.js'), [], {
    env: {...process.env, HOMEBRIDGE_STORAGE_PATH: storage, HOMEBRIDGE_CONFIG_PATH: path.join(storage, 'config.json')},
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  t.after(() => child.kill());
  const [ready] = await once(child, 'message');
  assert.equal(ready.action, 'ready');
  const response = once(child, 'message');
  child.send({action: 'request', path: '/device-identifiers', requestId: 1, body: {path: '/unrelated'}});
  const [result] = await response;
  assert.equal(result.payload.success, true);
  assert.ok(!JSON.stringify(result.payload.data).includes(secret));
  assert.deepEqual(result.payload.data, expected);
});

test('the discovery callback keeps IP-only transmitters and excludes authentication data', async t => {
  const {observe, recordPath} = require('../lib/network.cjs');
  const discovery = require('../helpers/getDevice');
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'broadlink-discovery-'));
  t.after(() => fs.rm(storage, {recursive: true, force: true}));
  let receive;
  t.mock.method(discovery, 'onDiscovery', callback => {receive = callback; return () => {};});
  const platform = {config: {}, log: () => assert.fail('unexpected write failure')};
  const stop = observe(platform, {user: {storagePath: () => storage}});
  const first = {host: {address: '192.0.2.9'}, id: 'private-session', key: 'private-key'};
  receive(first, first);
  const read = async () => JSON.parse(await fs.readFile(recordPath(storage, {})));
  assert.deepEqual((await read()).hosts, [{ip: '192.0.2.9', mac: ''}]);
  first.host.macAddress = '02:00:00:00:00:09';
  receive(first, first);
  const updated = await read();
  assert.deepEqual(updated.hosts, [{ip: '192.0.2.9', mac: first.host.macAddress}]);
  assert.equal(updated.first, first.host.macAddress);
  assert.ok(!JSON.stringify(updated).includes('private'));
  stop();
});
