import fs from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { runMigrations } from './migrations';

export interface SqliteIntegrityStatus {
  journal_mode: string;
  foreign_keys: boolean;
  integrity_ok: boolean;
  migrations_applied: string[];
}

export function openSqliteDatabase(dbFile: string): DatabaseSync {
  const parentDir = path.dirname(dbFile);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }

  const db = new DatabaseSync(dbFile);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA temp_store = MEMORY;');

  runMigrations(db);
  return db;
}

export function runInTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw error;
  }
}

export function checkDatabaseIntegrity(db: DatabaseSync): SqliteIntegrityStatus {
  const journalRow = db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
  const fkRow = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys?: number } | undefined;
  const integrityRow = db.prepare('PRAGMA quick_check').get() as { quick_check?: string } | undefined;
  const migrations = (
    db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as Array<{ version: string }>
  ).map((r) => r.version);

  return {
    journal_mode: String(journalRow?.journal_mode ?? 'unknown').toLowerCase(),
    foreign_keys: Number(fkRow?.foreign_keys ?? 0) === 1,
    integrity_ok: String(integrityRow?.quick_check ?? '').toLowerCase() === 'ok',
    migrations_applied: migrations,
  };
}

export async function createLocalSqliteBackup(
  db: DatabaseSync,
  backupDir: string,
  label = 'manual'
): Promise<{ filename: string; path: string; size_bytes: number; created_at: string }> {
  const resolvedBackupDir = path.resolve(backupDir);
  if (!fs.existsSync(resolvedBackupDir)) {
    fs.mkdirSync(resolvedBackupDir, { recursive: true });
  }

  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'manual';
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `smart-restaurant-${safeLabel}-${stamp}.db`;
  const targetPath = path.resolve(resolvedBackupDir, filename);

  if (!targetPath.startsWith(resolvedBackupDir + path.sep)) {
    throw new Error('Invalid backup target path.');
  }

  await backup(db, targetPath);
  const stat = fs.statSync(targetPath);

  return {
    filename,
    path: targetPath,
    size_bytes: stat.size,
    created_at: new Date().toISOString(),
  };
}
