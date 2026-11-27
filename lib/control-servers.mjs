import {hostImport} from './matterdesk/cluster.mjs';
const {hasRemoteActor} = await hostImport('@matter/protocol');
const {FanControlServer} = await hostImport('@matter/main/behaviors/fan-control');
const {ThermostatServer} = await hostImport('@matter/main/behaviors/thermostat');

// Only controller-originated attribute writes should transmit IR. HomeKit
// commands, bridge cache restoration and local state reports share these events.
function remote(handler) {
  return async (value, previous, origin) => {
    if (hasRemoteActor(origin)) await handler(value);
  };
}

export function attachControls(accessory, {fan, thermostat}) {
  if (fan) {
    class BroadlinkFan extends FanControlServer {
      initialize() {
        super.initialize();
        this.reactTo(this.events.fanMode$Changed, remote(fan.mode), {offline: true});
        this.reactTo(this.events.percentSetting$Changed, remote(fan.percent), {offline: true});
      }
    }
    accessory.deviceType = accessory.deviceType.with(BroadlinkFan);
  }
  if (thermostat) {
    class BroadlinkThermostat extends ThermostatServer.with(...thermostat.features) {
      initialize() {
        super.initialize();
        this.reactTo(this.events.systemMode$Changed, remote(thermostat.mode), {offline: true});
        this.maybeReactTo(this.events.occupiedHeatingSetpoint$Changed, remote(thermostat.heat), {offline: true});
        this.maybeReactTo(this.events.occupiedCoolingSetpoint$Changed, remote(thermostat.cool), {offline: true});
      }
    }
    accessory.deviceType = accessory.deviceType.with(BroadlinkThermostat);
  }
}
