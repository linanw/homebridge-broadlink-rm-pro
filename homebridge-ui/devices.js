const { ip, readJson } = require('./storage');
const { identityFor } = require('../lib/matter.cjs');
const { mac, recordPath } = require('../lib/network.cjs');
const alias = 'BroadlinkRM';
const packages = ['@linanw/homebridge-broadlink-rm-pro', 'homebridge-broadlink-rm-pro', 'homebridge-broadlink-rm'];

async function project(configs, _cache, storage) {
  const rows = [];
  const devices = new Map();
  const unidentifiedIps = new Set();
  for (const block of configs) {
    const record = await readJson(recordPath(storage, block), {hosts: []});
    const hosts = (block.hosts || []).map(h => ({ip: ip(h.address), mac: mac(h.mac)}));
    const observed = (record.hosts || []).map(h => ({ip: ip(h.ip), mac: mac(h.mac)}));
    for (const host of [...hosts, ...observed]) {
      if (host.mac) {
        devices.set(host.mac, host);
      } else if (host.ip) {
        unidentifiedIps.add(host.ip);
      }
    }
    for (const config of block.accessories || []) {
      if (!config || typeof config.name !== 'string' || !config.type || config.disabled) {continue;}
      const address = ip(config.host);
      const hardware = mac(config.host);
      const target = (config.host ? observed.find(h => (address && address === h.ip) || (hardware && hardware === h.mac))
        : observed.find(h => (h.mac && h.mac === record.first) || (h.ip && h.ip === record.firstIp)))
        || hosts.find(h => (address && address === h.ip) || (hardware && hardware === h.mac));
      const id = typeof config.matterId === 'string' && config.matterId.trim() ? config.matterId :
        identityFor({config: {type: config.type}, name: config.name, host: config.host});
      rows.push([config.name, id, (target && target.ip) || address, (target && target.mac) || hardware]);
    }
  }
  for (const host of devices.values()) {
    unidentifiedIps.delete(host.ip);
    rows.push(['Broadlink transmitter', host.mac, host.ip, host.mac]);
  }
  for (const address of unidentifiedIps) {
    rows.push(['Broadlink transmitter', '', address, '']);
  }
  return rows;
}
module.exports = { alias, packages, project };
