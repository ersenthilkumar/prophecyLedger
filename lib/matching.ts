import type { BankTxn } from './parsers/chase-tsv';
import { interestOwed, type PaymentLike } from './interest';

export type ActiveLoan = {
  id: number;
  loan_number: string;
  loan_amount: number;
  interest_rate: number;
  origination_date: string | null;
  first_name: string;
  last_name: string;
  coborrower_first_name: string | null;
  coborrower_last_name: string | null;
  payments: PaymentLike[];
};

export type Confidence = 'high' | 'medium' | 'low' | 'none';
export type MatchResult = { loanId: number | null; confidence: Confidence };

const LOAN_NUM_RE = /PC-\d{4}-\d+/i;

function nameHits(memoLower: string, first: string | null, last: string | null) {
  const f = (first ?? '').toLowerCase();
  const l = (last  ?? '').toLowerCase();
  const hasFirst = f.length >= 2 && memoLower.includes(f);
  const hasLast  = l.length >= 2 && memoLower.includes(l);
  return { both: hasFirst && hasLast, lastOnly: !hasFirst && hasLast };
}

/**
 * Deposit amounts that would settle this loan's unpaid interest as of `date`: the oldest unpaid month,
 * the oldest two, … up to all of them — so a deposit catching up several missed months still matches.
 * Empty when nothing is owed (e.g. the month's payment is already recorded).
 */
export function expectedDepositAmounts(date: string, loan: ActiveLoan): number[] {
  const owed = interestOwed(date, loan, loan.payments);
  if (!owed) return [];
  let running = 0;
  return owed.periods.map(p => {
    running += p.due;
    return Math.round(running * 100) / 100;
  });
}

export function matchDeposit(txn: BankTxn, loans: ActiveLoan[]): MatchResult {
  const memoLower = txn.memo.toLowerCase();

  // 1. Loan number in memo → high
  const loanNumMatch = txn.memo.match(LOAN_NUM_RE);
  if (loanNumMatch) {
    const found = loans.find(l => l.loan_number?.toUpperCase() === loanNumMatch[0].toUpperCase());
    if (found) return { loanId: found.id, confidence: 'high' };
  }

  // 2. First + last name (borrower OR co-borrower) → high
  for (const loan of loans) {
    const b = nameHits(memoLower, loan.first_name, loan.last_name);
    const c = nameHits(memoLower, loan.coborrower_first_name, loan.coborrower_last_name);
    if (b.both || c.both) return { loanId: loan.id, confidence: 'high' };
  }

  const tolerance = Math.max(10, txn.amount * 0.03);
  const amountMatches = (l: ActiveLoan) =>
    expectedDepositAmounts(txn.date, l).some(expected => Math.abs(expected - txn.amount) <= tolerance);

  // 3. Last name only + amount within tolerance → medium
  for (const loan of loans) {
    if (!amountMatches(loan)) continue;
    const b = nameHits(memoLower, loan.first_name, loan.last_name);
    const c = nameHits(memoLower, loan.coborrower_first_name, loan.coborrower_last_name);
    if (b.lastOnly || c.lastOnly) return { loanId: loan.id, confidence: 'medium' };
  }

  // 4. Amount within tolerance only → low
  const amountCandidates = loans.filter(amountMatches);
  if (amountCandidates.length === 1) return { loanId: amountCandidates[0].id, confidence: 'low' };
  if (amountCandidates.length > 1)  return { loanId: null, confidence: 'low' };

  return { loanId: null, confidence: 'none' };
}
