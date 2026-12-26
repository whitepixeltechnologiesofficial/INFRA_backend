// app.json plus one file that every company has to make itself: Google's
// google-services.json. Notifications on Android need it (LAUNCH.md). Without
// it the app builds and works, only without notifications while it is closed.
const { existsSync } = require('node:fs');
const { join } = require('node:path');

module.exports = ({ config }) =>
  existsSync(join(__dirname, 'google-services.json'))
    ? { ...config, android: { ...config.android, googleServicesFile: './google-services.json' } }
    : config;
