'use server';

import { createHash } from 'crypto';
import { revalidatePath } from 'next/cache';
import { sql } from '@/lib/db';
import { parseChaseTsv } from '@/lib/parsers/chase-tsv';
import { matchDeposit, type ActiveLoan } from '@/lib/matching';
import { interestOwed, monthKey, type LoanTerms, type PaymentLike } from '@/lib/interest';
import { AuthzError, requireAllow } from '@/lib/authz';
import { audit } from '@/lib/audit';

// ─── Types ────────────────────────────────────────────────────────────────────

export type SuggestedPayment = {
  id: number;
  bank_transaction_id: string;
  amount: number;
  transaction_date: string;
  memo: string | null;
  loan_id: number | null;
  loan_number: string | null;
  borrower_name: string | null;
  expected_interest: number | null;
  expected_months: number;
  confidence: 'high' | 'medium' | 'low' | 'none';
  status: 'pending' | 'confirmed' | 'dismissed';
  created_at: string;
};

export type StatementUpload = {
  id: number;
  filename: string;
  uploaded_at: string;
  txn_count: number;
  imported_count: number;
  matched_count: number;
};

export type ImportResult =
  | { ok: true; parsed: number; imported: number; matched: number }
  | { ok: false; error: string };

// ─── Import ───────────────────────────────────────────────────────────────────

export async function importStatement(formData: FormData): Promise<ImportResult> {
  let user;
  try { user = await requireAllow('bank.manage'); }
  catch (e) { if (e instanceof AuthzError) return { ok: false, error: e.message }; throw e; }
  const file = formData.get('file') as File | null;
  if (!file || file.size === 0) return { ok: false, error: 'No file uploaded.' };

  const buf = Buffer.from(await file.arrayBuffer());
  const text = buf.toString('utf8');
  const fileHash = createHash('sha256').update(buf).digest('hex');

  const dup = await sql`SELECT id FROM statement_uploads WHERE file_hash = ${fileHash} LIMIT 1`;
  if (dup[0]) return { ok: false, error: 'This file has already been imported.' };

  let txns;
  try {
    txns = parseChaseTsv(text);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Failed to parse file.' };
  }

  const deposits = txns.filter(t => t.amount > 0);

  const loanRows = await sql`
    SELECT
      l.id, l.loan_number,
      l.loan_amount::float   AS loan_amount,
      l.interest_rate::float AS interest_rate,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      b.first_name, b.last_name,
      b.coborrower_first_name, b.coborrower_last_name
    FROM loans l
    JOIN borrowers b ON b.id = l.borrower_id
    WHERE l.status = 'active'
  `;
  const paymentsByLoan = await loadPayments(loanRows.map(r => r.id as number));
  const loans = loanRows.map(r => ({
    ...r, payments: paymentsByLoan.get(r.id as number) ?? [],
  })) as ActiveLoan[];

  let imported = 0, matched = 0;
  for (const t of deposits) {
    const existing = await sql`
      SELECT id FROM suggested_payments WHERE bank_transaction_id = ${t.transaction_id} LIMIT 1
    `;
    if (existing[0]) continue;

    const { loanId, confidence } = matchDeposit(t, loans);
    await sql`
      INSERT INTO suggested_payments
        (bank_transaction_id, amount, transaction_date, memo, loan_id, confidence)
      VALUES
        (${t.transaction_id}, ${t.amount}, ${t.date}, ${t.memo}, ${loanId}, ${confidence})
      ON CONFLICT (bank_transaction_id) DO NOTHING
    `;
    imported++;
    if (loanId) matched++;
  }

  await sql`
    INSERT INTO statement_uploads
      (filename, file_hash, txn_count, imported_count, matched_count)
    VALUES
      (${file.name}, ${fileHash}, ${txns.length}, ${imported}, ${matched})
  `;

  await audit({
    actor: user, action: 'bank.statement_imported', entityType: 'statement', entityId: fileHash.slice(0, 12),
    summary: `Imported statement ${file.name}: ${txns.length} transactions, ${imported} deposits, ${matched} matched`,
  });
  revalidatePath('/settings');
  revalidatePath('/suggestions');
  return { ok: true, parsed: txns.length, imported, matched };
}

// ─── Recent uploads ───────────────────────────────────────────────────────────

export async function getRecentUploads(limit = 10): Promise<StatementUpload[]> {
  const rows = await sql`
    SELECT id, filename, uploaded_at::text, txn_count, imported_count, matched_count
    FROM statement_uploads
    ORDER BY uploaded_at DESC
    LIMIT ${limit}
  `;
  return rows as StatementUpload[];
}

// ─── Review actions ───────────────────────────────────────────────────────────

export async function getSuggestedPayments(): Promise<SuggestedPayment[]> {
  const rows = await sql`
    SELECT
      sp.id, sp.bank_transaction_id,
      sp.amount::float       AS amount,
      sp.transaction_date::text,
      sp.memo,
      sp.loan_id,
      l.loan_number,
      CASE WHEN b.id IS NOT NULL THEN b.first_name || ' ' || b.last_name END AS borrower_name,
      l.loan_amount::float   AS loan_amount,
      l.interest_rate::float AS interest_rate,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      sp.confidence,
      sp.status,
      sp.created_at::text
    FROM suggested_payments sp
    LEFT JOIN loans l ON l.id = sp.loan_id
    LEFT JOIN borrowers b ON b.id = l.borrower_id
    WHERE sp.status = 'pending'
    ORDER BY
      CASE sp.confidence WHEN 'high' THEN 1 WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
      sp.transaction_date DESC
  `;
  const loanIds = [...new Set(rows.map(r => r.loan_id as number | null).filter((id): id is number => id != null))];
  const paymentsByLoan = await loadPayments(loanIds);

  return rows.map(r => {
    const { loan_amount, interest_rate, origination_date, ...rest } = r as Record<string, unknown>;
    const owed = rest.loan_id == null ? null : interestOwed(
      (rest.transaction_date as string).slice(0, 10),
      { loan_amount: loan_amount as number, interest_rate: interest_rate as number, origination_date: origination_date as string | null },
      paymentsByLoan.get(rest.loan_id as number) ?? [],
    );
    return {
      ...rest,
      expected_interest: owed ? owed.totalDue : null,
      expected_months: owed ? owed.periods.length : 0,
    } as SuggestedPayment;
  });
}

/** Payments per loan, in the shape the interest calculations need. */
async function loadPayments(loanIds: number[]): Promise<Map<number, PaymentLike[]>> {
  const byLoan = new Map<number, PaymentLike[]>();
  if (loanIds.length === 0) return byLoan;
  const rows = await sql`
    SELECT
      loan_id,
      TO_CHAR(payment_date, 'YYYY-MM-DD')   AS payment_date,
      COALESCE(principal_amount, 0)::float AS principal_amount,
      COALESCE(interest_amount, 0)::float  AS interest_amount,
      TO_CHAR(interest_month, 'YYYY-MM')   AS interest_month
    FROM payments
    WHERE loan_id = ANY(${loanIds}::int[])
  `;
  for (const r of rows) {
    const list = byLoan.get(r.loan_id as number) ?? [];
    list.push(r as PaymentLike);
    byLoan.set(r.loan_id as number, list);
  }
  return byLoan;
}

export async function getPendingSuggestionsCount(): Promise<number> {
  const rows = await sql`SELECT COUNT(*)::int AS n FROM suggested_payments WHERE status = 'pending'`;
  return (rows[0]?.n as number) ?? 0;
}

export async function confirmSuggestion(id: number): Promise<{ ok: boolean; error?: string }> {
  let user;
  try { user = await requireAllow('bank.manage'); }
  catch (e) { if (e instanceof AuthzError) return { ok: false, error: e.message }; throw e; }
  const rows = await sql`SELECT * FROM suggested_payments WHERE id = ${id} AND status = 'pending' LIMIT 1`;
  const s = rows[0];
  if (!s) return { ok: false, error: 'Suggestion not found or already handled.' };
  if (!s.loan_id) return { ok: false, error: 'No loan matched — assign a loan first.' };

  const txnDate = String(s.transaction_date).slice(0, 10);
  const loanId = s.loan_id as number;
  const loanRows = await sql`
    SELECT
      loan_amount::float   AS loan_amount,
      interest_rate::float AS interest_rate,
      TO_CHAR(origination_date, 'YYYY-MM-DD') AS origination_date
    FROM loans WHERE id = ${loanId} LIMIT 1
  `;
  const loan = loanRows[0] as LoanTerms | undefined;
  const amount = Number(s.amount);
  // Apply the deposit to all unpaid interest (possibly several months); if nothing is past due,
  // to interest accrued so far this month.
  const owed = loan ? interestOwed(txnDate, loan, (await loadPayments([loanId])).get(loanId) ?? []) : null;
  const interest = owed
    ? Math.min(amount, owed.totalDue > 0 ? owed.totalDue : owed.accruing?.due ?? 0)
    : amount;
  // Tag the month when the deposit covers exactly one month; multi-month catch-ups stay untagged
  // and are applied oldest-first.
  const covered = owed?.periods.length === 1 ? owed.periods[0]
    : owed && owed.periods.length === 0 ? owed.accruing : null;
  const interestMonth = covered ? `${monthKey(covered.periodStart)}-01` : null;

  const paymentRows = await sql`
    INSERT INTO payments (loan_id, payment_date, amount_paid, interest_amount, interest_month, notes)
    VALUES (
      ${s.loan_id as number},
      ${s.transaction_date as string},
      ${s.amount as number},
      ${interest as number},
      ${interestMonth},
      ${'Auto-imported from bank statement · ' + (s.memo as string ?? '')}
    )
    RETURNING id
  `;
  const paymentId = paymentRows[0].id as number;

  await sql`
    UPDATE suggested_payments
    SET status = 'confirmed', payment_id = ${paymentId}
    WHERE id = ${id}
  `;

  await audit({
    actor: user, action: 'payment.recorded', entityType: 'payment', entityId: paymentId, loanId,
    summary: `Recorded payment $${amount.toFixed(2)} on ${txnDate} from bank statement (interest $${interest.toFixed(2)})`,
    details: { suggested_payment_id: id, memo: s.memo ?? null },
  });
  revalidatePath('/suggestions');
  revalidatePath(`/loans/${s.loan_id as number}`);
  return { ok: true };
}

export async function dismissSuggestion(id: number): Promise<void> {
  const user = await requireAllow('bank.manage');
  const [row] = await sql`
    UPDATE suggested_payments SET status = 'dismissed' WHERE id = ${id} AND status = 'pending'
    RETURNING amount::float AS amount, TO_CHAR(transaction_date, 'YYYY-MM-DD') AS d, memo
  `;
  if (row) {
    await audit({
      actor: user, action: 'bank.deposit_dismissed', entityType: 'suggested_payment', entityId: id,
      summary: `Dismissed bank deposit $${(row.amount as number).toFixed(2)} on ${row.d}${row.memo ? ` (${row.memo})` : ''}`,
    });
  }
  revalidatePath('/suggestions');
}

export async function assignAndConfirm(
  id: number,
  loanId: number,
): Promise<{ ok: boolean; error?: string }> {
  try { await requireAllow('bank.manage'); }
  catch (e) { if (e instanceof AuthzError) return { ok: false, error: e.message }; throw e; }
  await sql`UPDATE suggested_payments SET loan_id = ${loanId} WHERE id = ${id} AND status = 'pending'`;
  return confirmSuggestion(id);
}
