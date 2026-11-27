const assert = require('node:assert/strict');
const {test} = require('node:test');
const hap = require('hap-nodejs');
const {setTimeout: delay} = require('node:timers/promises');
const {mapDevice, identityFor, label} = require('../lib/matter.cjs');
const FakeDevice = require('./helpers/fakeDevice');
const Switch = require('../accessories/switch');
const Covering = require('../accessories/windowCovering');
const {addDevice} = require('../helpers/getDevice');
global.Service = hap.Service;
global.Characteristic = hap.Characteristic;

const matter = {
  deviceTypes: {OnOffOutlet: 'outlet', OnOffLight: 'light', TemperatureSensor: 'temp', HumiditySensor: 'humidity',
    WindowCovering: {with: () => 'cover'}},
  deviceRequirements: {WindowCovering: {WindowCoveringServer: {with: () => 'lift'}}},
};
const log = () => {};

test('Matter switch on, off and toggle send the learned codes through the existing accessory', async () => {
  const transmitter = new FakeDevice();
  addDevice(transmitter);
  const device = new Switch(log, {type: 'switch', name: 'Switch', host: transmitter.host.address,
    data: {on: '2600ab', off: '2600cd'}, isUnitTest: true, pingGrace: 0.01, persistState: false});
  const mapping = mapDevice(device, matter);
  assert.equal(mapping.deviceType, 'outlet');
  await mapping.handlers.onOff.on();
  await delay(5);
  assert.deepEqual(transmitter.sentHexCodes, ['2600ab']);
  assert.equal(mapping.snapshot().onOff.onOff, true);
  await mapping.handlers.onOff.toggle();
  await delay(5);
  assert.deepEqual(transmitter.sentHexCodes, ['2600ab', '2600cd']);
  assert.equal(mapping.snapshot().onOff.onOff, false);
  transmitter.state = 'inactive';
  await assert.rejects(mapping.handlers.onOff.on(), /unavailable/);
  assert.equal(mapping.snapshot().onOff.onOff, false);
});

test('power-only lights send their learned on code without invoking the brightness preset handler', async () => {
  const Light = require('../accessories/light');
  const transmitter = new FakeDevice();
  addDevice(transmitter);
  const device = new Light(log, {type: 'light', name: 'Lamp', host: transmitter.host.address,
    data: {on: '2600ab', off: '2600cd'}, isUnitTest: true, pingGrace: 0.01, persistState: false});
  const mapping = mapDevice(device, matter);
  assert.equal(mapping.deviceType, 'light');
  await mapping.handlers.onOff.on();
  await delay(5);
  assert.deepEqual(transmitter.sentHexCodes, ['2600ab']);
  await mapping.handlers.onOff.off();
  await delay(5);
  assert.deepEqual(transmitter.sentHexCodes, ['2600ab', '2600cd']);
});

test('lift commands use percent closed, and a stop interrupts the travel timer and emits one stop', async () => {
  const transmitter = new FakeDevice();
  addDevice(transmitter);
  const device = new Covering(log, {type: 'window-covering', name: 'Shade', host: transmitter.host.address,
    totalDurationOpen: 4, totalDurationClose: 4, initialDelay: 0.005,
    data: {open: '2600aa', close: '2600bb', stop: '2600cc'}, persistState: false});
  const mapping = mapDevice(device, matter);
  const handler = mapping.handlers.windowCovering;
  assert.equal(mapping.snapshot().windowCovering.currentPositionLiftPercent100ths, 10000);
  await handler.goToLiftPercentage({liftPercent100thsValue: 2500});
  await delay(25);
  assert.equal(device.state.targetPosition, 75);
  assert.equal(transmitter.sentHexCodes[0], '2600aa');
  await handler.stopMotion();
  await delay(160);
  assert.deepEqual(transmitter.sentHexCodes, ['2600aa', '2600cc']);
  assert.equal(device.state.positionState, hap.Characteristic.PositionState.STOPPED);
  assert.equal(device.state.targetPosition, device.state.currentPosition);
  await assert.rejects(async () => handler.goToLiftPercentage({liftPercent100thsValue: 10001}));
});

test('unknown or unsupported sensors and accessories are represented accurately', () => {
  const sensor = {config: {type: 'temperatureSensor'}, state: {}};
  const output = mapDevice(sensor, matter);
  assert.equal(output.snapshot().temperatureMeasurement.measuredValue, null);
  sensor.state.currentTemperature = -2.75;
  assert.equal(output.snapshot().temperatureMeasurement.measuredValue, -275);
  sensor.config.type = 'humiditySensor';
  sensor.state.currentHumidity = 46.4;
  assert.equal(mapDevice(sensor, matter).snapshot().relativeHumidityMeasurement.measuredValue, 4640);
  sensor.config.type = 'learn-code';
  assert.equal(mapDevice(sensor, matter), undefined);
});

test('explicit identities survive config renames and transmitter address changes', () => {
  const base = {host: 'test-host', name: 'First', config: {type: 'switch', matterId: 'bedroom-fan'}};
  const id = identityFor(base);
  assert.equal(identityFor({...base, host: 'changed', name: 'Second'}), id);
  assert.notEqual(identityFor({...base, config: {...base.config, type: 'fan'}}), id);
  assert.throws(() => identityFor({...base, config: {...base.config, matterId: ''}}));
  assert.equal(label('百'.repeat(20) + 'a'), '百'.repeat(10));
});
