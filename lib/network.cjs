const fs = require('node:fs');
const {randomBytes} = require('node:crypto');
const {join} = require('node:path');

const {mac, ip} = require('./network-address.cjs');

function recordPath(storage, config) {
  const bridge = mac(config._bridge?.username).replace(/:/g, '') || 'main';
  return join(storage, 'broadlink-transmitters', bridge + '.json');
}

function observe(platform, api) {
  const {onDiscovery} = require('../helpers/getDevice');
  const file = recordPath(api.user.storagePath(), platform.config);
  const callback = (device, first) => {
    const address = ip(device.host?.address);
    const hardware = mac(device.host?.macAddress);
    if (!address) return;
    const temp = file + '.' + randomBytes(8).toString('hex');
    try {
      let history = {hosts: []};
      try { history = JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const hosts = history.hosts.filter(h => (!hardware || h.mac !== hardware) && h.ip !== address);
      hosts.push({ip: address, mac: hardware});
      fs.mkdirSync(join(api.user.storagePath(), 'broadlink-transmitters'), {recursive: true, mode: 0o700});
      fs.writeFileSync(temp, JSON.stringify({hosts, first: mac(first?.host?.macAddress), firstIp: ip(first?.host?.address)}), {mode: 0o600});
      fs.renameSync(temp, file);
    } catch {
      platform.log('Unable to save Broadlink transmitter information for plugin settings.');
    } finally {
      try { fs.unlinkSync(temp); } catch { /* renamed or not created */ }
    }
  };
  return onDiscovery(callback);
}
module.exports = {mac, recordPath, observe};
