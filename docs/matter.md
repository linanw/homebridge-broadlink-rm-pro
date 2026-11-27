# Matter beta 4.4.22-beta.1

Based on the archived [kiwi-cam/homebridge-broadlink-rm](https://github.com/kiwi-cam/homebridge-broadlink-rm) commit `3d2415e9e34c06565f5d664ef1481c7a835122c2`. The latest unscoped npm release is 4.4.21. This fork preserves the upstream license file and attribution.

## Enable the bridge

Enable Matter for the main Homebridge bridge or Broadlink child bridge in Homebridge 2.4.0, restart, then use that bridge's Matter pairing code in MatterDesk or your controller. HomeKit remains available independently. Each eligible configured accessory gets one Matter endpoint. Set `"matter": false` on an accessory to opt it out.

| Broadlink type | Controls available over Matter |
| --- | --- |
| switch, switch-repeat, switch-multi, switch-multi-repeat, outlet | On/off and toggle using the existing HAP command path. Controllable switches use the Matter on/off plug-in unit device type. |
| light | On/off and absolute brightness for learned brightness presets. Hue and saturation remain available through HomeKit. |
| fan, fanv1 | Fan mode and percentage when speed codes or a speed cycle are configured. Fans with power only expose on/off. |
| window-covering | Open, close, stop and position when open, close and stop codes are configured. Duration-based position uses the upstream travel model. |
| temperatureSensor, humiditySensor | Reported temperature or relative humidity. An unknown measurement starts as null. |
| air-conditioner | Thermostat heat/cool and setpoints following the configured heat-only/cool-only capabilities. The upstream profile uses one active target. Inactive-mode setpoints are saved locally. |

The TV, learn/scan buttons, locks, garage door, window, heater-cooler, air purifier and humidifier/dehumidifier keep their existing HomeKit services in this beta. Broadlink IR/RF devices usually transmit in one direction. The published power and position represent the plugin's model. A handheld remote can change the appliance without updating that model.

## Identity and metadata

The default Matter identity uses normalized transmitter host, configured accessory name and type. To keep a Matter identity stable across manual name or address changes, assign a unique constant `matterId` before first commissioning. Set different IDs for distinct remotes. MatterDesk name edits are persisted in the local metadata profile and preserve this identity and the upstream HomeKit name-based storage keys.

Optional platform and accessory config:

```json
{
  "platform": "BroadlinkRM",
  "matterRooms": [{"key": "living", "label": "Living Room"}],
  "accessories": [{
    "type": "switch", "name": "Reading Light", "matterId": "reading-light",
    "matterRoomKey": "living", "data": {"on": "<learned on code>", "off": "<learned off code>"}
  }]
}
```

Declare `matterRoomKey` only for a known assignment. Mount `<Homebridge storage>/broadlink-homekit` read/write at `/srv/homekit-exchanges/broadlink` in the MatterDesk NAS worker. When Homebridge runs as root, precreate the dedicated exchange directory with the worker UID as owner and mode 0700. If devices have already registered, apply that ownership to the exchange subtree. Bind the accessory and each offered room in the iOS companion. Per-endpoint vendor cluster `0xFFF1FC03` reports the local source and Apple Home results independently. Keep `broadlink-metadata` and `broadlink-homekit` in your Homebridge backups.

## Upgrade and rollback

Stop Homebridge, keep a backup of its full storage, and replace the npm package in the same prefix. Keep the bridge username, `BroadlinkRM` platform, configured accessory names, hosts and `plugin-persist/homebridge-broadlink-rm` storage. The fork uses Homebridge's original HAP UUID inputs while managing restored accessories dynamically. If a config used a fully qualified upstream identifier, use the plain `BroadlinkRM` platform with the original HAP identity prefix set as `legacyPlatformIdentifier`, for example `"legacyPlatformIdentifier":"homebridge-broadlink-rm-pro.BroadlinkRM"`. Leave the upstream and fork installed one at a time.

For rollback, stop Homebridge, uninstall the scoped fork, reinstall `homebridge-broadlink-rm-pro@4.4.21`, restore the original config and start Homebridge. A full pre-upgrade storage backup also restores the original cache when needed. Matter endpoints from this fork are unavailable under the upstream version.

## Verification

Release checks use a temporary Linux Homebridge 2.4.0 installation and the real 4.4.21 npm package. They compare HAP AIDs, service and characteristic IIDs, Matter endpoint numbers, and endpoint inventories across restarts and configuration removal. Unit tests send switch and blind commands through real upstream accessory classes to a fake Broadlink transmitter and exercise persisted MatterDesk edits and companion receipts. A separate end-to-end test commissioned the bridge into an isolated IP network with MatterDesk's pinned matter-server 1.5.3. It sent authenticated rename, move and combined edits to a Broadlink switch endpoint, read back both metadata and the bridged node label over Matter, and observed subscription events. The NAS exchange adapter was real and the HomeKit receipts were simulated. Reception on physical IR/RF devices and Apple Home readback on an authorized iOS device remain unverified.

The archived upstream Mocha suite returns 132 setup errors in both the pristine upstream checkout and this fork. Its helper constructs the platform without a Homebridge API or a storage path. The fork release gate uses `npm test`, `npm run build`, `npm run lint`, and `npm run test:tarball -- /absolute/path/to/tested.tgz`.
