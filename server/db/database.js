import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA_PATH = new URL('./schema.sql', import.meta.url);

/**
 * Opens and initializes the relational SQLite database with strict foreign-key & check constraints.
 * Pass `:memory:` in unit/integration tests or a filesystem path in dev/production.
 */
export function createDatabase(dbPath = process.env.METRO_DB_PATH || path.resolve(process.cwd(), 'data/metro-rush.sqlite')) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);

  return db;
}

/**
 * Runs a callback inside an atomic SQLite transaction (`BEGIN IMMEDIATE ... COMMIT`).
 */
export function runInTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const res = fn();
    db.exec('COMMIT');
    return res;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors after failed commit
    }
    throw err;
  }
}
