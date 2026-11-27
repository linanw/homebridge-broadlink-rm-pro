// Test-only plugin loaded alongside the installed tarball. Read through the
// public Homebridge API while the endpoints are live, before server shutdown.
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {createHash} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

module.exports = api => api.on('didFinishLaunching', async () => {
  if (!api.matter) return;
  const {identityFor} = require('@linanw/homebridge-broadlink-rm-pro/lib/matter.cjs');
  const config = JSON.parse(readFileSync(join(api.user.storagePath(), 'config.json')));
  const devices = config.platforms[0].accessories;
  for (const entry of devices) {
    const identity = identityFor({config: entry, name: entry.name});
    const UUID = api.matter.uuid.generate('BroadlinkRM:' + identity);
    const expected = createHash('sha256').update('broadlink/' + identity).digest('hex').slice(0, 32);
    for (let attempt = 0; attempt < 150; attempt++) {
      const metadata = await api.matter.getAccessoryState(UUID, 'matterDeskPluginMetadata');
      const basic = await api.matter.getAccessoryState(UUID, 'bridgedDeviceBasicInformation');
      if (metadata?.state?.identity === identity && basic?.uniqueId === expected) break;
      if (attempt === 149) return console.error('Live Matter identity check failed for ' + entry.name);
      await delay(100);
    }
  }
  console.log('Verified ' + devices.length + ' live Broadlink Matter identities');
});
