const { app, BrowserWindow, dialog, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

let mainWindow = null;
let serverProcess = null;
let logStream = null;
let isQuitting = false;
const PORT = Number(process.env.PORT || 3000) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

function resolveAppRoot() {
  if (app.isPackaged) {
    return process.resourcesPath;
  }
  return path.resolve(__dirname, '../..');
}

function isDirectoryWritable(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probeFile = path.join(dirPath, `.write-test-${process.pid}`);
    fs.writeFileSync(probeFile, 'ok');
    fs.unlinkSync(probeFile);
    return true;
  } catch {
    return false;
  }
}

function resolveDataDir() {
  if (process.env.SROS_DATA_DIR && process.env.SROS_DATA_DIR.trim()) {
    const customDir = path.resolve(process.env.SROS_DATA_DIR.trim());
    fs.mkdirSync(customDir, { recursive: true });
    return customDir;
  }

  if (process.platform === 'win32') {
    const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
    const machineDataDir = path.join(programData, 'SmartRestaurantOS', 'data');
    if (isDirectoryWritable(machineDataDir)) {
      return machineDataDir;
    }
  }

  const userDataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(userDataDir, { recursive: true });
  return userDataDir;
}

function checkLocalServerHealth() {
  return new Promise((resolve) => {
    const req = http.get(
      {
        hostname: '127.0.0.1',
        port: PORT,
        path: '/api/v1/system/health',
        timeout: 1500,
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 500);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServerReady(timeoutMs = 20000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (await checkLocalServerHealth()) {
      return true;
    }
    if (serverProcess && serverProcess.exitCode !== null) {
      return false;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function startLocalServer() {
  const alreadyRunning = await checkLocalServerHealth();
  if (alreadyRunning) {
    return;
  }

  const appRoot = resolveAppRoot();
  const distDir = path.join(appRoot, 'dist');
  const bundledServer = path.join(appRoot, 'dist-server', 'server.cjs');
  const devServerTs = path.join(appRoot, 'server.ts');
  const dataDir = resolveDataDir();
  const logDir = path.join(dataDir, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  logStream = fs.createWriteStream(path.join(logDir, 'desktop-server.log'), { flags: 'a' });

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    PORT: String(PORT),
    HOST,
    SROS_APP_ROOT: appRoot,
    SROS_DIST_DIR: distDir,
    SROS_DATA_DIR: dataDir,
  };

  if (fs.existsSync(bundledServer)) {
    // Runs inside Electron's embedded Node runtime (no system Node.js required)
    serverProcess = spawn(process.execPath, [bundledServer], {
      cwd: appRoot,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } else if (!app.isPackaged && fs.existsSync(devServerTs)) {
    const tsxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    const devEnv = { ...env };
    delete devEnv.ELECTRON_RUN_AS_NODE;
    serverProcess = spawn(tsxBin, ['tsx', devServerTs], {
      cwd: appRoot,
      env: devEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } else {
    throw new Error(`Bundled server entry not found at ${bundledServer}. Run "npm run build" first.`);
  }

  if (serverProcess.stdout && logStream) {
    serverProcess.stdout.pipe(logStream);
  }
  if (serverProcess.stderr && logStream) {
    serverProcess.stderr.pipe(logStream);
  }

  serverProcess.on('error', (err) => {
    console.error('Failed to start local Smart Restaurant OS server:', err);
  });
}

function stopLocalServer() {
  if (!serverProcess || serverProcess.exitCode !== null) {
    serverProcess = null;
    if (logStream) {
      logStream.end();
      logStream = null;
    }
    return;
  }

  const pid = serverProcess.pid;
  try {
    serverProcess.kill('SIGTERM');
  } catch {
    // Ignore kill error
  }

  if (process.platform === 'win32' && pid) {
    setTimeout(() => {
      try {
        if (serverProcess && serverProcess.exitCode === null) {
          execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
            stdio: 'ignore',
            windowsHide: true,
          });
        }
      } catch {
        // Process already exited
      }
    }, 1500);
  }
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }

  const iconCandidate = path.join(resolveAppRoot(), 'desktop', 'assets', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 868,
    minWidth: 1024,
    minHeight: 700,
    title: 'Smart Restaurant OS',
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.loadURL(`http://127.0.0.1:${PORT}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    createWindow();
  });

  app.whenReady().then(async () => {
    try {
      await startLocalServer();
      const ready = await waitForServerReady();
      if (!ready) {
        const dataDir = resolveDataDir();
        dialog.showErrorBox(
          'Smart Restaurant OS — Local Server Error',
          `The embedded local restaurant server did not become ready on port ${PORT}.\n\nCheck logs at:\n${path.join(dataDir, 'logs', 'desktop-server.log')}`
        );
        stopLocalServer();
        app.quit();
        return;
      }
      createWindow();
    } catch (err) {
      dialog.showErrorBox(
        'Smart Restaurant OS — Startup Error',
        err instanceof Error ? err.message : 'Unable to start local Smart Restaurant OS server.'
      );
      stopLocalServer();
      app.quit();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('before-quit', () => {
    if (!isQuitting) {
      isQuitting = true;
      stopLocalServer();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      stopLocalServer();
      app.quit();
    }
  });
}
