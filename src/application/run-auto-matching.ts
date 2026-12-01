import { MatchDecision, MatchOutcome, matchTransactions } from '../domain/auto-matching';
import { MatchingRepository } from '../domain/matching-repository';

export class UnknownCompanyError extends Error {
  constructor(siren: string) {
    super(`No company has the SIREN ${siren}.`);
  }
}

export interface MatchingReport {
  dryRun: boolean;
  transactions: number;
  outcomes: Record<MatchOutcome, number>;
}

/** Matches the open transactions of a company with the supplier invoices they pay. */
export async function runAutoMatching(
  repository: MatchingRepository,
  { siren, dryRun = false }: { siren: string; dryRun?: boolean },
): Promise<MatchingReport> {
  const openItems = await repository.loadOpenItems(siren);
  if (!openItems) {
    throw new UnknownCompanyError(siren);
  }

  const decisions = matchTransactions(openItems.transactions, openItems.invoices, openItems.supplierNames);

  if (!dryRun) {
    const matches = decisions.flatMap((decision) =>
      decision.outcome === 'matched' ? [{ transactionId: decision.transactionId, invoiceId: decision.invoiceId }] : [],
    );
    await repository.saveMatches(matches);
  }

  return { dryRun, transactions: decisions.length, outcomes: countOutcomes(decisions) };
}

function countOutcomes(decisions: MatchDecision[]): Record<MatchOutcome, number> {
  const outcomes: Record<MatchOutcome, number> = {
    matched: 0,
    already_paid: 0,
    already_matched: 0,
    ambiguous: 0,
    conflict: 0,
    no_candidate: 0,
    skipped: 0,
  };
  for (const decision of decisions) {
    outcomes[decision.outcome]++;
  }
  return outcomes;
}
