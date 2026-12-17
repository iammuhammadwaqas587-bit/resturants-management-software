import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface LanAddressInfo {
  interface_name: string;
  address: string;
  netmask: string;
  url: string;
}

export interface RuntimeConfig {
  isProduction: boolean;
  port: number;
  host: string;
  appVersion: string;
  appRootDir: string;
  dataDir: string;
  dbFile: string;
  backupDir: string;
  distDir: string;
  legacyJsonCandidates: string[];
  trustProxy: boolean;
  cloudUrl: string;
  enableEmbeddedCloud: boolean;
  syncIntervalMs: number;
  secretKey: string;
}

function readPackageVersion(appRootDir: string): string {
  try {
    const pkgPath = path.join(appRootDir, 'package.json');
    if (fs.existsSync(pkgPath)) {
      const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (parsed.version && parsed.version !== '0.0.0') {
        return parsed.version;
      }
    }
  } catch {
    // Fallback below
  }
  return '1.0.0';
}

export function resolveDataDirectory(isProduction: boolean): string {
  if (process.env.SROS_DATA_DIR && process.env.SROS_DATA_DIR.trim()) {
    return path.resolve(process.env.SROS_DATA_DIR.trim());
  }
  if (process.platform === 'win32' && isProduction) {
    const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
    return path.join(programData, 'SmartRestaurantOS', 'data');
  }
  return path.resolve(process.cwd(), '.data');
}

export function resolveDistDirectory(appRootDir: string): string {
  if (process.env.SROS_DIST_DIR && process.env.SROS_DIST_DIR.trim()) {
    return path.resolve(process.env.SROS_DIST_DIR.trim());
  }
  const candidates = [
    path.resolve(appRootDir, 'dist'),
    path.resolve(process.cwd(), 'dist'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }
  return candidates[0];
}

export function resolveRuntimeConfig(appRootDir = process.env.SROS_APP_ROOT?.trim() || process.cwd()): RuntimeConfig {
  const isProduction = process.env.NODE_ENV === 'production';
  const port = Number(process.env.PORT ?? 3000) || 3000;
  const host = process.env.HOST?.trim() || '0.0.0.0';
  const dataDir = resolveDataDirectory(isProduction);
  const dbFile = process.env.SROS_DB_FILE
    ? path.resolve(process.env.SROS_DB_FILE)
    : path.join(dataDir, 'smart-restaurant.db');
  const backupDir = path.join(dataDir, 'backups');

  const hasCustomDataDir = Boolean(process.env.SROS_DATA_DIR && process.env.SROS_DATA_DIR.trim());
  const legacyJsonCandidates = Array.from(
    new Set(
      [
        process.env.SROS_LEGACY_JSON_PATH?.trim() ? path.resolve(process.env.SROS_LEGACY_JSON_PATH.trim()) : null,
        path.join(dataDir, 'local-installation.json'),
        ...(hasCustomDataDir
          ? []
          : [
              path.resolve(process.cwd(), '.data', 'local-installation.json'),
              path.resolve(appRootDir, '.data', 'local-installation.json'),
            ]),
      ].filter((p): p is string => Boolean(p))
    )
  );

  return {
    isProduction,
    port,
    host,
    appVersion: readPackageVersion(appRootDir),
    appRootDir,
    dataDir,
    dbFile,
    backupDir,
    distDir: resolveDistDirectory(appRootDir),
    legacyJsonCandidates,
    trustProxy: process.env.SROS_TRUST_PROXY === 'true',
    cloudUrl: process.env.SROS_CLOUD_URL?.trim() || '',
    enableEmbeddedCloud: process.env.SROS_ENABLE_EMBEDDED_CLOUD === 'true',
    syncIntervalMs: Number(process.env.SROS_SYNC_INTERVAL_MS ?? 30000) || 30000,
    secretKey: process.env.SROS_SECRET_KEY?.trim() || 'sros_default_secret_key_change_in_production',
  };
}

export function detectLanAddresses(port: number): LanAddressInfo[] {
  const interfaces = os.networkInterfaces();
  const addresses: LanAddressInfo[] = [];

  for (const [ifName, entries] of Object.entries(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) {
        addresses.push({
          interface_name: ifName,
          address: entry.address,
          netmask: entry.netmask,
          url: `http://${entry.address}:${port}`,
        });
      }
    }
  }

  return addresses.sort((a, b) => a.address.localeCompare(b.address));
}
