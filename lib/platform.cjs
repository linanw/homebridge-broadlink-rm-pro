const {name: plugin} = require('../package.json');
const platformName = 'BroadlinkRM';
const bridges = new WeakMap();

function attachHomeKit(api, device, accessory) {
  const {Service, Characteristic} = api.hap;
  const info = accessory.getService(Service.AccessoryInformation);
  for (const service of [...accessory.services]) {
    if (service !== info) accessory.removeService(service);
  }
  for (const service of device.getServices()) {
    if (service instanceof Service.AccessoryInformation) {
      service.setCharacteristic(Characteristic.Name, device.name);
      service.getCharacteristic(Characteristic.Identify).removeAllListeners('set');
      info.replaceCharacteristicsFromService(service);
    } else {
      accessory.addService(service);
    }
  }
  accessory.on('identify', () => device.identify(() => {}));
}

async function launch(bridge, api) {
  // Homebridge returns all restored accessories to the last platform instance.
  // Reconcile once against every configured BroadlinkRM instance on this bridge.
  const devices = [];
  for (const platform of bridge.platforms) {
    await platform.accessories(list => {
      for (const device of list) devices.push({device, platform});
    });
  }
  for (const {device, platform} of devices) {
    // Match Homebridge's historical static-platform UUID input exactly.
    const id = api.hap.uuid.generate((platform.config.legacyPlatformIdentifier || platform.config.platform || platformName) + ':' + (device.uuid_base || device.name));
    const cached = bridge.hap.get(id);
    const accessory = cached || new api.platformAccessory(device.name, id);
    attachHomeKit(api, device, accessory);
    if (cached) {
      bridge.hap.delete(id);
      api.updatePlatformAccessories([accessory]);
    } else {
      api.registerPlatformAccessories(plugin, platformName, [accessory]);
    }
  }
  if (bridge.hap.size) api.unregisterPlatformAccessories(plugin, platformName, [...bridge.hap.values()]);

  if (!api.matter) return;
  const {register} = require('./matter.cjs');
  const keep = new Set();
  let published = 0;
  for (const {device, platform} of devices) {
    const warn = error => platform.log('Broadlink Matter (' + device.name + '): ' + error.message);
    // Keep a previously registered endpoint if an individual configuration fails.
    try {
      if (await register(device, platform.config, api, keep, bridge, warn)) published++;
    } catch (error) {
      warn(error);
    }
  }
  const stale = [...bridge.matter.values()].filter(a => !keep.has(a.UUID));
  if (stale.length) {
    await api.matter.unregisterPlatformAccessories(plugin, platformName, stale);
    const {retireMetadata} = await import('./matterdesk/cluster.mjs');
    for (const accessory of stale) {
      if (accessory.context?.identity) retireMetadata(api.user.storagePath(), 'broadlink', accessory.context.identity);
    }
  }
  if (!bridge.closed) bridge.platforms[0].log('Published ' + published + ' Broadlink Matter endpoints');
}

function connect(platform, api) {
  let bridge = bridges.get(api);
  if (!bridge) {
    bridge = {hap: new Map(), matter: new Map(), platforms: [], stops: [], closed: false};
    bridges.set(api, bridge);
    api.on('didFinishLaunching', () => launch(bridge, api).catch(err => platform.log('Broadlink startup failed: ' + err.stack)));
    api.on('shutdown', () => {
      bridge.closed = true;
      for (const stop of bridge.stops) stop();
    });
  }
  bridge.platforms.push(platform);
  bridge.stops.push(require('./network.cjs').observe(platform, api));
  platform.configureAccessory = accessory => bridge.hap.set(accessory.UUID, accessory);
  platform.configureMatterAccessory = accessory => bridge.matter.set(accessory.UUID, accessory);
}

module.exports = {connect};
