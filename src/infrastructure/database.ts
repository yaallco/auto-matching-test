import fs from 'node:fs';
import path from 'node:path';
import { Pool, PoolConfig } from 'pg';

export function createPool(config: PoolConfig = {}): Pool {
  return new Pool({
    host: process.env.PGHOST ?? 'localhost',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'postgres',
    password: process.env.PGPASSWORD ?? 'postgres',
    database: process.env.PGDATABASE ?? 'matching',
    ...config,
  });
}

const ROOT = path.join(__dirname, '..', '..');

/** Drops everything, then runs the migrations and the seeds in file name order. */
export async function resetDatabase(pool: Pool): Promise<void> {
  await pool.query('drop schema if exists public cascade');
  await pool.query('create schema public');
  for (const directory of ['migrations', 'seeds']) {
    await runSqlFiles(pool, path.join(ROOT, directory));
  }
}

async function runSqlFiles(pool: Pool, directory: string): Promise<void> {
  const files = fs.readdirSync(directory).filter((name) => name.endsWith('.sql')).sort();
  for (const file of files) {
    await runSqlFile(pool, path.join(directory, file));
  }
}

/**
 * Runs one SQL file as a single query. Through the pool, a connection the file leaves in a failed
 * transaction is thrown away rather than reused.
 */
export async function runSqlFile(pool: Pool, file: string): Promise<void> {
  await pool.query(fs.readFileSync(file, 'utf8'));
}
