import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import path from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, runSqlFile } from './database';

const MIGRATIONS = path.join(__dirname, '..', '..', 'migrations');
const INITIAL_SCHEMA = path.join(MIGRATIONS, '20260101000000_initial_schema.sql');
const HARDENING = path.join(MIGRATIONS, '20260102000000_harden_matching.sql');

describe('the hardening migration', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16').start();
    pool = createPool({ connectionString: container.getConnectionUri() });
  });

  afterAll(async () => {
    await pool?.end();
    await container?.stop();
  });

  beforeEach(async () => {
    await pool.query('drop schema if exists public cascade');
    await pool.query('create schema public');
    await runSqlFile(pool, INITIAL_SCHEMA);
  });

  async function insertDueDates(dueDates: (string | null)[]): Promise<void> {
    await pool.query('insert into buying_invoice (id, due_date) select gen_random_uuid(), unnest($1::varchar[])', [
      dueDates,
    ]);
  }

  /** Every column with its type, every index, and the due dates as stored. */
  async function databaseState(): Promise<unknown> {
    const columns = await pool.query(`
      select table_name, column_name, data_type
        from information_schema.columns
       where table_schema = 'public'
       order by table_name, column_name`);
    const indexes = await pool.query(`select indexname from pg_indexes where schemaname = 'public' order by indexname`);
    const dueDates = await pool.query('select due_date from buying_invoice order by due_date');
    return { columns: columns.rows, indexes: indexes.rows, dueDates: dueDates.rows };
  }

  it('turns due dates written YYYY-MM-DD into dates, and blank ones into null', async () => {
    await insertDueDates(['2026-08-05', ' 2026-08-06 ', '', '   ', null]);

    await runSqlFile(pool, HARDENING);

    const { rows } = await pool.query(
      `select to_char(due_date, 'YYYY-MM-DD') as due_date from buying_invoice order by due_date nulls last`,
    );
    expect(rows.map((row) => row.due_date)).toEqual(['2026-08-05', '2026-08-06', null, null, null]);
  });

  it.each(['05/08/2026', 'today'])('refuses the due date %s instead of guessing it, and changes nothing', async (odd) => {
    await insertDueDates(['2026-08-05', odd, '']);
    const before = await databaseState();

    await expect(runSqlFile(pool, HARDENING)).rejects.toThrow(`due date '${odd}' is not written YYYY-MM-DD`);

    expect(await databaseState()).toEqual(before);
  });

  it('also checks a due date written while it waits for the table', async () => {
    const writer = await pool.connect();
    let outcome: Promise<string> | undefined;
    try {
      const { rows } = await writer.query('select pg_backend_pid() as pid');
      await writer.query('begin');
      await writer.query(`insert into buying_invoice (id, due_date) values (gen_random_uuid(), '05/08/2026')`);

      outcome = runSqlFile(pool, HARDENING).then(
        () => 'applied',
        (error: Error) => error.message,
      );
      await untilAQueryWaitsFor(rows[0].pid);
      await writer.query('commit');

      expect(await outcome).toBe(`due date '05/08/2026' is not written YYYY-MM-DD`);
    } finally {
      // Thrown away rather than reused, in case the test failed with its transaction still open.
      writer.release(true);
      await outcome;
    }
  });

  async function untilAQueryWaitsFor(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const { rows } = await pool.query(
        'select count(*)::int as waiting from pg_stat_activity where pg_blocking_pids(pid) @> array[$1::int]',
        [pid],
      );
      if (rows[0].waiting > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`no query ever waited for ${pid}`);
  }
});
