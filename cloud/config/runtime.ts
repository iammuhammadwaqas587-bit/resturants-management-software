import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export interface CloudRuntimeConfig {
  isProduction: boolean;
  port: number;
  host: string;
  dataDir: string;
  dbFile: string;
  trustProxy: boolean;
  sessionSecret: string;
  postgresUrl: string | null;
}

let volatileSessionSecret: string | null = null;

function getOrCreateVolatileSecret(): string {
  if (!volatileSessionSecret) {
    volatileSessionSecret = crypto.randomBytes(32).toString('hex');
  }
  return volatileSessionSecret;
}

export function resolveCloudRuntimeConfig(appRootDir = process.cwd()): CloudRuntimeConfig {
  const isProduction = process.env.NODE_ENV === 'production';
  const port = Number(process.env.CLOUD_PORT ?? 4000) || 4000;
  const host = process.env.CLOUD_HOST?.trim() || '0.0.0.0';

  const baseDataDir = process.env.SROS_CLOUD_DATA_DIR?.trim()
    ? path.resolve(process.env.SROS_CLOUD_DATA_DIR.trim())
    : process.env.SROS_DATA_DIR?.trim()
      ? path.join(path.resolve(process.env.SROS_DATA_DIR.trim()), 'cloud')
      : path.resolve(appRootDir, '.data', 'cloud');

  const dbFile = process.env.SROS_CLOUD_DB_FILE?.trim()
    ? path.resolve(process.env.SROS_CLOUD_DB_FILE.trim())
    : path.join(baseDataDir, 'smart-cloud.db');

  return {
    isProduction,
    port,
    host,
    dataDir: baseDataDir,
    dbFile,
    trustProxy: process.env.SROS_TRUST_PROXY === 'true' || process.env.CLOUD_TRUST_PROXY === 'true',
    sessionSecret: process.env.CLOUD_SESSION_SECRET?.trim() || getOrCreateVolatileSecret(),
    postgresUrl: process.env.CLOUD_DATABASE_URL?.trim() || null,
  };
}

export function detectCloudAddresses(port: number): string[] {
  const interfaces = os.networkInterfaces();
  const urls: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal && entry.address) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls.sort();
}
