const assert = require('node:assert/strict');
const fs = require('node:fs');
const {mkdtemp, mkdir, readFile, writeFile, rm} = fs.promises;
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {execFileSync, spawn} = require('node:child_process');
const {once} = require('node:events');
const {setTimeout: delay} = require('node:timers/promises');

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

const devices = [
  {type: 'switch', name: 'Lab Button', data: {on: '2600ab', off: '2600cd'}},
  {type: 'window-covering', name: 'Lab Shade', totalDurationOpen: 8, totalDurationClose: 8,
    data: {open: '2600ab', close: '2600cd', stop: '2600de'}},
  {type: 'fan', name: 'Lab Fan', data: {on: '2600ab', off: '2600cd', fanSpeed50: '2600df'}},
  {type: 'temperatureSensor', name: 'Lab Temperature', pseudoDeviceTemperature: 24, noHumidity: true, noHistory: true},
  {type: 'light', name: 'Lab Light', data: {on: '2600ab', off: '2600cd', brightness50: '2600df'}},
  {type: 'air-conditioner', name: 'Lab AC', pseudoDeviceTemperature: 24, noHumidity: true, noHistory: true,
    data: {on: '2600ab', off: '2600cd', temperature24: {data: '2600df'}}},
];

async function runBridge(binary, plugins, storage, port, expected, requireMatter) {
  const child = spawn(process.execPath, [binary, '-U', storage, '-P', plugins, '--strict-plugin-resolution', '-I', '-Q', '-T', '-D'],
    {stdio: ['ignore', 'pipe', 'pipe']});
  let log = '';
  child.stdout.on('data', chunk => {log += chunk.toString();});
  child.stderr.on('data', chunk => {log += chunk.toString();});
  const exit = once(child, 'exit');
  try {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline && child.exitCode === null) {
      const response = await fetch('http://127.0.0.1:' + port + '/accessories').catch(() => undefined);
      if (response?.ok) {
        const {accessories} = await response.json();
        // Log each completion so the test waits for live handler attachment
        // and the authoritative state report, including cache restores.
        if (accessories.length === expected + 1 && (!requireMatter || (log.includes('Published ' + expected + ' Broadlink Matter endpoints') &&
          log.includes('Verified ' + expected + ' live Broadlink Matter identities')))) {
          const ids = accessories.map(a => [a.aid, a.services.map(s => [s.type, s.iid, s.characteristics.map(c => [c.type, c.iid])])]);
          return ids;
        }
      }
      await delay(150);
    }
    const errors = log.split('\n').filter(s => /fail|error|timed out|Broadlink Matter \(/i.test(s)).slice(-12);
    throw Error('Homebridge fixture failed to publish all endpoints. ' + errors.join('\n'));
  } finally {
    child.kill('SIGTERM');
    const hardStop = setTimeout(() => child.kill('SIGKILL'), 8000);
    await exit;
    clearTimeout(hardStop);
  }
}

async function catalog(storage) {
  const bridge = 'F27071438B42';
  const directory = path.join(storage, 'matter', bridge);
  const items = JSON.parse(await readFile(path.join(directory, 'accessories.json')));
  const result = {};
  for (const row of items) {
    const {identity, version} = row.clusters.matterDeskPluginMetadata.state;
    assert.equal(row.plugin, '@linanw/homebridge-broadlink-rm-pro');
    assert.ok(identity && version);
    assert.equal(identity, row.serialNumber);
    const endpoint = path.join(directory, bridge, 'root.parts.homebridge-aggregator.parts.' + row.uuid);
    const number = await readFile(endpoint + '.__number__', 'utf8');
    result[row.displayName] = {uuid: row.uuid, identity, number};
  }
  return result;
}

async function main() {
  const tarball = fs.realpathSync(process.argv[2]);
  const directory = await mkdtemp(path.join(os.tmpdir(), 'broadlink-tarball-'));
  try {
    for (const [prefix, pkg] of [['host', 'homebridge@2.4.0'], ['legacy', 'homebridge-broadlink-rm-pro@4.4.21'], ['fork', tarball]]) {
      execFileSync('npm', ['install', '--prefix', path.join(directory, prefix), '--no-audit', '--no-fund', pkg], {stdio: 'pipe', timeout: 240000});
    }
    const probe = path.join(directory, 'fork/node_modules/homebridge-broadlink-qa');
    await mkdir(probe);
    await writeFile(path.join(probe, 'package.json'), JSON.stringify({name: 'homebridge-broadlink-qa', version: '1.0.0',
      keywords: ['homebridge-plugin'], engines: {homebridge: '2.4.0'}, main: 'probe.cjs'}));
    await fs.promises.copyFile(path.join(__dirname, 'probe.cjs'), path.join(probe, 'probe.cjs'));
    const storage = path.join(directory, 'state');
    await mkdir(storage);
    const port = await freePort();
    const config = {bridge: {name: 'Broadlink QA', username: 'F2:70:71:43:8B:42', pin: '057-65-980', port, bind: ['lo']},
      platforms: [{platform: 'BroadlinkRM', name: 'Fixture', hosts: [], hideLearnButton: true, hideScanFrequencyButton: true,
        hideWelcomeMessage: true, accessories: devices}]};
    const saveConfig = () => writeFile(path.join(storage, 'config.json'), JSON.stringify(config));
    const run = (prefix, expected, matter) => runBridge(path.join(directory, 'host/node_modules/homebridge/bin/homebridge.js'),
      path.join(directory, prefix, 'node_modules'), storage, port, expected, matter);
    await saveConfig();
    const legacy = await run('legacy', devices.length, false);
    config.bridge.matter = {enabled: true, port: await freePort()};
    await saveConfig();
    assert.deepEqual(await run('fork', devices.length, true), legacy);
    const before = await catalog(storage);
    assert.equal(Object.keys(before).length, devices.length);
    assert.deepEqual(await run('fork', devices.length, true), legacy);
    assert.deepEqual(await catalog(storage), before);
    const matterConfig = config.bridge.matter;
    delete config.bridge.matter;
    await saveConfig();
    assert.deepEqual(await run('legacy', devices.length, false), legacy);
    config.bridge.matter = matterConfig;
    config.platforms[0].accessories = devices.slice(0, 2);
    await saveConfig();
    await run('fork', 2, true);
    assert.deepEqual(Object.keys(await catalog(storage)).sort(), ['Lab Button', 'Lab Shade']);
    console.log('Verified rollback and HAP AIDs and IIDs from 4.4.21, Matter endpoint numbers across restart, and pruning after a config change.');
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
