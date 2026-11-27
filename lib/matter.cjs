const {createHash} = require('node:crypto');
const {name: plugin} = require('../package.json');

function label(name) {
  let result = '';
  for (const char of name) {
    if (Buffer.byteLength(result + char) > 32) break;
    result += char;
  }
  return result;
}

function identityFor(device) {
  // Configured accessories represent IR/RF remotes. One transmitter can serve many.
  // Include the type to prevent another kind of appliance inheriting a prior binding.
  const {type, matterId} = device.config;
  const key = matterId === undefined ? [device.host || '', device.name] : [matterId];
  if (matterId !== undefined && (typeof matterId !== 'string' || !matterId.trim())) {
    throw Error('matterId must be a nonempty stable string');
  }
  return 'brm-' + createHash('sha256').update(JSON.stringify([type, ...key])).digest('hex').slice(0, 28);
}

const bounded = (value, min, max) => {
  if (!Number.isFinite(value) || value < min || value > max) throw Error('Value outside device range');
  return value;
};
const measured = (value, min, max) =>
  Number.isFinite(value) && value >= min && value <= max ? Math.round(value * 100) : null;

function mapDevice(device, matter) {
  const {type} = device.config;
  const {config, data, state} = device;
  const types = matter.deviceTypes;
  const ch = name => device.serviceManager.getCharacteristic(global.Characteristic[name]);
  const requireTransmitter = () => {
    if (!data || !Object.keys(data).length) return;
    const transmitter = require('../helpers/getDevice').getDevice({host: device.host, log: device.log});
    if (!transmitter?.sendData || transmitter.state === 'inactive') throw Error('Broadlink transmitter unavailable');
  };
  const write = async (name, value) => {
    requireTransmitter();
    await ch(name).handleSetRequest(value);
  };
  const power = type === 'fan' ? 'Active' : 'On';
  const onOff = {
    on: () => write(power, true),
    off: () => write(power, false),
    toggle: () => write(power, !state.switchState),
  };
  const powerState = () => ({onOff: {onOff: !!state.switchState}});
  const keys = Object.keys(data || {});
  if (['switch', 'switch-multi', 'switch-repeat', 'switch-multi-repeat', 'outlet'].includes(type)) {
    return {deviceType: types.OnOffOutlet, snapshot: powerState, handlers: {onOff}};
  }
  if (type === 'light') {
    const dimmable = keys.some(key => /^brightness\d+$/.test(key));
    if (!dimmable) return {deviceType: types.OnOffLight, snapshot: powerState, handlers: {onOff}};
    const setLevel = ({level}) => write('Brightness', Math.round(bounded(level, 0, 254) * 100 / 254));
    return {deviceType: types.DimmableLight, snapshot: () => ({
      ...powerState(), levelControl: {currentLevel: Math.max(1, Math.round((state.brightness || 0) * 254 / 100))},
    }), handlers: {onOff, levelControl: {moveToLevel: setLevel, moveToLevelWithOnOff: setLevel,
      step: ({stepMode, stepSize}) => setLevel({level: Math.max(0, Math.min(254,
        Math.round((state.brightness || 0) * 254 / 100) + (stepMode === 0 ? 1 : -1) * stepSize))}),
      move: () => {throw Error('Continuous dimming requires an absolute learned brightness');},
      stop: async () => {},
    }}};
  }
  if (type === 'temperatureSensor' || type === 'humiditySensor') {
    const temperature = type === 'temperatureSensor';
    const value = () => temperature ? (config.pseudoDeviceTemperature ?? state.currentTemperature) : state.currentHumidity;
    const cluster = temperature ? 'temperatureMeasurement' : 'relativeHumidityMeasurement';
    return {deviceType: temperature ? types.TemperatureSensor : types.HumiditySensor, handlers: {},
      snapshot: () => ({[cluster]: {measuredValue: measured(value(), temperature ? -273.15 : 0, temperature ? 327.67 : 100)}})};
  }
  if (type === 'window-covering' && data?.open && data.close && data.stop) {
    const server = matter.deviceRequirements.WindowCovering.WindowCoveringServer.with('Lift', 'PositionAwareLift');
    const move = pct => write('TargetPosition', pct);
    const pctClosed = pct => 100 * (100 - bounded(pct, 0, 100));
    return {deviceType: types.WindowCovering.with(server), snapshot: () => ({windowCovering: {
      type: 0, configStatus: {operational: true, liftPositionAware: true},
      currentPositionLiftPercent100ths: pctClosed(state.currentPosition),
      targetPositionLiftPercent100ths: pctClosed(state.targetPosition ?? state.currentPosition),
    }}), handlers: {windowCovering: {upOrOpen: () => move(100), downOrClose: () => move(0),
      goToLiftPercentage: ({liftPercent100thsValue}) => move(100 - Math.round(bounded(liftPercent100thsValue, 0, 10000) / 100)),
      stopMotion: async () => {
        // The upstream target-position setter can skip an unchanged target and its
        // normal endpoint auto-stop policy can suppress the physical stop command.
        requireTransmitter();
        device.reset();
        await device.performSend(data.stop);
        state.targetPosition = state.currentPosition;
        state.positionState = global.Characteristic.PositionState.STOPPED;
        ch('TargetPosition').updateValue(state.targetPosition);
        ch('PositionState').updateValue(state.positionState);
      },
    }}};
  }
  if (type === 'fan' || type === 'fanv1') {
    const variable = keys.some(key => /^fanSpeed\d+$/.test(key)) || (data?.fanSpeed && config.speedCycle && config.speedSteps);
    if (!variable) return {deviceType: types.OnOffOutlet, snapshot: powerState, handlers: {onOff}};
    const percent = () => state.switchState ? Math.max(1, state.fanSpeed || 100) : 0;
    const set = async pct => {
      bounded(pct, 0, 100);
      if (!!pct !== !!state.switchState) await write(power, !!pct);
      if (pct && pct !== state.fanSpeed) await write('RotationSpeed', pct);
    };
    return {deviceType: types.Fan, snapshot: () => ({fanControl: {
      fanModeSequence: 0, fanMode: Math.ceil(percent() * 3 / 100), percentSetting: percent(), percentCurrent: percent(),
    }}), handlers: {}, fan: {
      mode: mode => mode === 4 ? (state.switchState ? undefined : write(power, true)) : set(Math.round(bounded(mode, 0, 3) * 100 / 3)),
      percent: pct => pct === null ? undefined : set(pct),
    }};
  }
  if (type === 'air-conditioner') {
    // This profile uses one shared HomeKit target. Track the inactive setpoint
    // separately so editing it does not emit IR for the currently active mode.
    const heat = !config.coolOnly;
    const cool = !config.heatOnly;
    if (!heat && !cool) return;
    const modeForHap = [0, 4, 3, 1];
    const mode = () => modeForHap[state.targetHeatingCoolingState] ?? 0;
    const temp = value => Math.round(Math.max(config.minTemperature, Math.min(config.maxTemperature, value)) * 100);
    const features = [...(heat ? ['Heating'] : []), ...(cool ? ['Cooling'] : [])];
    const saved = () => state.matterSetpoints || {};
    const setpoint = (key, active, fallback) => mode() === active && Number.isFinite(state.targetTemperature)
      ? temp(state.targetTemperature) : (saved()[key] ?? temp(fallback));
    const writeTemp = async (key, active, value) => {
      const requested = bounded(value / 100, config.minTemperature, config.maxTemperature);
      state.matterSetpoints = {...saved(), [key]: value};
      if (mode() === active) await write('TargetTemperature', requested);
    };
    return {deviceType: types.Thermostat, handlers: {}, thermostat: {features,
      mode: async value => {
        const hapMode = modeForHap.indexOf(value);
        if (hapMode < 0 || (value === 4 && !heat) || (value === 3 && !cool) || (value === 1 && !(heat && cool))) throw Error('Unsupported thermostat mode');
        await write('TargetHeatingCoolingState', hapMode);
        const previous = value === 4 ? saved().heat : value === 3 ? saved().cool : undefined;
        if (previous !== undefined && state.targetTemperature !== previous / 100) await write('TargetTemperature', previous / 100);
      },
      heat: value => writeTemp('heat', 4, value), cool: value => writeTemp('cool', 3, value),
    }, snapshot: () => ({thermostat: {
      controlSequenceOfOperation: heat && cool ? 4 : heat ? 2 : 0, systemMode: mode(),
      localTemperature: measured(config.pseudoDeviceTemperature ?? state.currentTemperature, -273.15, 327.67),
      ...(heat ? {occupiedHeatingSetpoint: setpoint('heat', 4, config.defaultHeatTemperature),
        absMinHeatSetpointLimit: temp(config.minTemperature), absMaxHeatSetpointLimit: temp(config.maxTemperature),
        minHeatSetpointLimit: temp(config.minTemperature), maxHeatSetpointLimit: temp(config.maxTemperature)} : {}),
      ...(cool ? {occupiedCoolingSetpoint: setpoint('cool', 3, config.defaultCoolTemperature),
        absMinCoolSetpointLimit: temp(config.minTemperature), absMaxCoolSetpointLimit: temp(config.maxTemperature),
        minCoolSetpointLimit: temp(config.minTemperature), maxCoolSetpointLimit: temp(config.maxTemperature)} : {}),
    }})};
  }
}

async function register(device, config, api, keep, bridge, warn) {
  const matter = api.matter;
  if (!device.config.type || device.config.matter === false) return;
  const identity = identityFor(device);
  const UUID = matter.uuid.generate('BroadlinkRM:' + identity);
  const mapping = mapDevice(device, matter);
  if (!mapping) return;
  if (keep.has(UUID)) throw Error('Duplicate Matter identity; configure distinct matterId values');
  keep.add(UUID);
  const {attachMetadata} = await import('./matterdesk/cluster.mjs');
  const accessory = {UUID, deviceType: mapping.deviceType, displayName: label(device.name), manufacturer: 'Broadlink',
    model: device.config.type, serialNumber: identity, context: {identity}, clusters: mapping.snapshot(), handlers: mapping.handlers};
  if (mapping.fan || mapping.thermostat) {
    const {attachControls} = await import('./control-servers.mjs');
    attachControls(accessory, mapping);
  }
  const update = (cluster, attrs) => matter.updateAccessoryState(UUID, cluster, attrs);
  const metadata = await attachMetadata(accessory, {
    directory: api.user.storagePath(), namespace: 'broadlink', identity, name: device.name,
    roomKey: device.config.matterRoomKey, rooms: config.matterRooms, label, update, warn,
  });
  await matter.registerPlatformAccessories(plugin, 'BroadlinkRM', [accessory]);
  // Homebridge 2.4 dispatches bridged registration asynchronously. Its restored
  // base endpoint can exist before our vendor behavior has been attached.
  const deadline = Date.now() + 15000;
  while (!bridge.closed) {
    const ready = await matter.getAccessoryState(UUID, 'matterDeskPluginMetadata');
    if (ready?.state?.identity === identity) break;
    if (Date.now() >= deadline) throw Error('Timed out waiting for the Matter endpoint');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (bridge.closed) {metadata.stop(); return;}
  let pending = Promise.resolve();
  let sent = {};
  const sync = async () => {
    if (bridge.closed) return;
    for (const [cluster, value] of Object.entries(mapping.snapshot())) {
      const next = JSON.stringify(value);
      if (sent[cluster] !== next) {
        await update(cluster, value);
        sent[cluster] = next;
      }
    }
  };
  const changed = () => {pending = pending.then(sync).catch(warn);};
  const service = device.serviceManager.service;
  service.on('characteristic-change', changed);
  bridge.stops.push(() => {service.removeListener('characteristic-change', changed); metadata.stop();});
  changed();
  await pending;
  await metadata.start();
  return true;
}

module.exports = {mapDevice, register, identityFor, label};
