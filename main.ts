import { parseArgs } from 'node:util';
import { MatchingReport, runAutoMatching } from './src/application/run-auto-matching';
import { createPool } from './src/infrastructure/database';
import { PostgresMatchingRepository } from './src/infrastructure/postgres-matching-repository';

const USAGE = 'Usage: tsx main.ts <siren> [--dry-run]';

async function main() {
  const { positionals, values } = parseArgs({
    options: { 'dry-run': { type: 'boolean', default: false } },
    allowPositionals: true,
  });
  const siren = positionals[0];
  if (positionals.length !== 1 || !/^\d{9}$/.test(siren)) {
    throw new Error(USAGE);
  }

  const pool = createPool();
  try {
    const report = await runAutoMatching(new PostgresMatchingRepository(pool), {
      siren,
      dryRun: values['dry-run'],
    });
    print(siren, report);
  } finally {
    await pool.end();
  }
}

function print(siren: string, { dryRun, transactions, outcomes }: MatchingReport) {
  console.log(`Auto-matching for SIREN ${siren}${dryRun ? ' (dry run, nothing saved)' : ''}`);
  console.log(`  open transactions  ${transactions}`);
  console.log(`  matched            ${outcomes.matched}`);
  console.log(`  already paid       ${outcomes.already_paid}`);
  console.log(`  already matched    ${outcomes.already_matched}`);
  console.log(`  ambiguous          ${outcomes.ambiguous}`);
  console.log(`  conflict           ${outcomes.conflict}`);
  console.log(`  no candidate       ${outcomes.no_candidate}`);
  console.log(`  skipped            ${outcomes.skipped}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
