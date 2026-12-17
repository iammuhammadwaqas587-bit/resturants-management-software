const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  isDesktopApp: true,
  getAppVersion: () => '1.0.0',
});
