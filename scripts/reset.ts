import { createPool, resetDatabase } from '../src/infrastructure/database';

async function reset() {
  const pool = createPool();
  try {
    await resetDatabase(pool);
  } finally {
    await pool.end();
  }
}

reset().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
