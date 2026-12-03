'use server';

import { sql } from '@/lib/db';
import { revalidatePath } from 'next/cache';
import { AuthzError, modeFor, requireAllow, requirePerm, type Perm } from '@/lib/authz';
import { audit, diff, getAuditLog, type AuditEntry } from '@/lib/audit';
import { createApprovalRequest } from '@/lib/approvals';
import {
  applyBorrower, applyLoanTerms, applyPaymentEdit, createLoan, fdToFields, getBorrowerRow, getLoanLabel,
  getLoanTerms, getPaymentRow, insertPayment, insertPayments, parseSplit, removeLoan, removePayment, removePayments, setLoanStatus,
  splitPaymentFields,
  BORROWER_LABELS, LOAN_TERM_LABELS, PAYMENT_LABELS, usd, type Fields,
} from '@/lib/ops';

export type LoanRecord = {
  id: number;
  loan_number: string;
  borrower_id: number;
  property_id: number;
  loan_amount: number;
  wired_amount: number;
  interest_rate: number;
  loan_term: number;
  origination_date: string;
  maturity_date: string;
  loan_type: string;
  status: string;
  notes: string;
  created_at: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  dob: string;
  ssn: string;
  coborrower_first_name: string;
  coborrower_last_name: string;
  borrower_address: string;
  borrower_city: string;
  borrower_state: string;
  borrower_zip: string;
  property_address: string;
  property_city: string;
  property_state: string;
  property_zip: string;
  property_type: string;
  estimated_value: number;
  year_built: number | null;
  square_footage: number | null;
};

export async function getLoans(): Promise<LoanRecord[]> {
  const rows = await sql`
    SELECT
      l.id, l.loan_number, l.borrower_id, l.property_id,
      l.loan_amount::float        AS loan_amount,
      COALESCE(l.wired_amount, 0)::float AS wired_amount,
      l.interest_rate::float      AS interest_rate,
      l.loan_term,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      TO_CHAR(l.maturity_date,    'YYYY-MM-DD') AS maturity_date,
      l.loan_type, l.status, l.notes,
      l.created_at::text          AS created_at,
      b.first_name, b.last_name, b.email, b.phone, b.dob, b.ssn,
      b.coborrower_first_name, b.coborrower_last_name,
      b.address AS borrower_address, b.city AS borrower_city,
      b.state   AS borrower_state,  b.zip  AS borrower_zip,
      p.address AS property_address, p.city AS property_city,
      p.state   AS property_state,  p.zip  AS property_zip,
      p.property_type,
      p.estimated_value::float AS estimated_value,
      p.year_built, p.square_footage
    FROM loans l
    JOIN borrowers b ON l.borrower_id = b.id
    JOIN properties p ON l.property_id = p.id
    ORDER BY l.created_at DESC
  `;
  return rows as LoanRecord[];
}

/* ── Alerts ─────────────────────────────────────────────────── */

export type LoanAlert = {
  loan_id: number;
  loan_number: string;
  first_name: string;
  last_name: string;
  loan_amount: number;
  interest_rate: number;
  outstanding_balance: number;
  origination_date: string | null;
  paid_this_month: number;
  today_day: number;
  alert_level: 1 | 2 | 3;
  threshold_day: 5 | 10 | 15;
  days_overdue: number;
};

export async function getAlerts(): Promise<LoanAlert[]> {
  const rows = await sql`
    WITH monthly_payments AS (
      SELECT loan_id,
             SUM(amount_paid)   AS paid,
             COUNT(*)           AS cnt
      FROM   payments
      WHERE  DATE_TRUNC('month', payment_date) = DATE_TRUNC('month', CURRENT_DATE)
      GROUP  BY loan_id
    ),
    total_principals AS (
      SELECT loan_id, COALESCE(SUM(principal_amount), 0) AS total
      FROM   payments
      GROUP  BY loan_id
    )
    SELECT
      l.id                                                              AS loan_id,
      l.loan_number,
      l.loan_amount::float,
      l.interest_rate::float,
      b.first_name,
      b.last_name,
      COALESCE(mp.paid, 0)::float                                       AS paid_this_month,
      GREATEST(0, l.loan_amount - COALESCE(tp.total, 0))::float        AS outstanding_balance,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD')                         AS origination_date,
      EXTRACT(DAY FROM CURRENT_DATE)::int                               AS today_day
    FROM   loans l
    JOIN   borrowers b ON l.borrower_id = b.id
    LEFT   JOIN monthly_payments mp ON l.id = mp.loan_id
    LEFT   JOIN total_principals tp ON l.id = tp.loan_id
    WHERE  l.status = 'active'
      AND  EXTRACT(DAY FROM CURRENT_DATE) >= 5
      AND  (mp.cnt IS NULL OR mp.cnt = 0)
    ORDER  BY b.last_name, b.first_name
  `;

  return (rows as Omit<LoanAlert, 'alert_level' | 'threshold_day' | 'days_overdue'>[]).map(row => {
    const d = row.today_day;
    const threshold_day: 5 | 10 | 15 = d >= 15 ? 15 : d >= 10 ? 10 : 5;
    const alert_level: 1 | 2 | 3     = d >= 15 ? 3  : d >= 10 ? 2  : 1;
    return { ...row, alert_level, threshold_day, days_overdue: d - threshold_day };
  });
}

/* ── Missing Interest Warnings ──────────────────────────────── */

export type MissingInterestMonth = {
  loan_id: number;
  loan_number: string;
  first_name: string;
  last_name: string;
  missing_month: string; // 'YYYY-MM'
};

export async function getMissingInterestMonths(): Promise<MissingInterestMonth[]> {
  // Interest accrual model: interest for month M is collected in month M+1.
  // So for month M to be flagged as missing, month M+1 must have fully passed
  // (i.e., we only scan months up to 2 months ago).
  // Month M counts as paid if a payment is tagged interest_month = M, or (for older untagged
  // payments) an untagged payment with interest_amount > 0 is dated in month M+1.
  const rows = await sql`
    WITH loan_months AS (
      SELECT
        l.id          AS loan_id,
        l.loan_number,
        b.first_name,
        b.last_name,
        generate_series(
          DATE_TRUNC('month', l.origination_date::date),
          DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '2 months',
          '1 month'
        )::date AS month_start
      FROM loans l
      JOIN borrowers b ON l.borrower_id = b.id
      WHERE l.status = 'active'
        AND l.origination_date IS NOT NULL
    ),
    paid_interest AS (
      SELECT
        loan_id,
        -- the accrual month this payment covers
        COALESCE(
          DATE_TRUNC('month', interest_month),
          DATE_TRUNC('month', payment_date) - INTERVAL '1 month'
        )::date AS month_start
      FROM payments
      WHERE interest_amount > 0
      GROUP BY 1, 2
    )
    SELECT
      lm.loan_id,
      lm.loan_number,
      lm.first_name,
      lm.last_name,
      TO_CHAR(lm.month_start, 'YYYY-MM') AS missing_month
    FROM loan_months lm
    LEFT JOIN paid_interest pi
      ON lm.loan_id = pi.loan_id
      AND pi.month_start = lm.month_start
    WHERE pi.loan_id IS NULL
    ORDER BY lm.last_name, lm.first_name, lm.month_start
  `;
  return rows as MissingInterestMonth[];
}

/* ── All Payments (monthly report) ─────────────────────────── */

export type AllPayment = {
  id: number;
  loan_id: number;
  loan_number: string;
  first_name: string;
  last_name: string;
  payment_date: string;
  amount_paid: number;
  principal_amount: number;
  interest_amount: number;
  late_fee: number;
  interest_month: string | null; // 'YYYY-MM'
  notes: string;
};

export async function getAllPayments(): Promise<AllPayment[]> {
  const rows = await sql`
    SELECT
      p.id,
      p.loan_id,
      l.loan_number,
      b.first_name,
      b.last_name,
      TO_CHAR(p.payment_date, 'YYYY-MM-DD') AS payment_date,
      p.amount_paid::float      AS amount_paid,
      p.principal_amount::float AS principal_amount,
      p.interest_amount::float  AS interest_amount,
      p.late_fee::float         AS late_fee,
      TO_CHAR(p.interest_month, 'YYYY-MM') AS interest_month,
      COALESCE(p.notes, '')     AS notes
    FROM payments p
    JOIN loans    l ON p.loan_id    = l.id
    JOIN borrowers b ON l.borrower_id = b.id
    ORDER BY p.payment_date DESC, p.created_at DESC
  `;
  return rows as AllPayment[];
}

/* ── Ledger / Payments ──────────────────────────────────────── */

export type Payment = {
  id: number;
  loan_id: number;
  payment_date: string;
  amount_paid: number;
  principal_amount: number;
  interest_amount: number;
  late_fee: number;
  balance_after: number;
  /** 'YYYY-MM' the interest was paid for; null for older payments recorded before this field existed. */
  interest_month: string | null;
  notes: string;
  created_at: string;
};

export async function getLoanById(id: number): Promise<LoanRecord | null> {
  const rows = await sql`
    SELECT
      l.id, l.loan_number, l.borrower_id, l.property_id,
      l.loan_amount::float        AS loan_amount,
      COALESCE(l.wired_amount, 0)::float AS wired_amount,
      l.interest_rate::float      AS interest_rate,
      l.loan_term,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      TO_CHAR(l.maturity_date,    'YYYY-MM-DD') AS maturity_date,
      l.loan_type, l.status, l.notes,
      l.created_at::text          AS created_at,
      b.first_name, b.last_name, b.email, b.phone, b.dob, b.ssn,
      b.coborrower_first_name, b.coborrower_last_name,
      b.address AS borrower_address, b.city AS borrower_city,
      b.state   AS borrower_state,  b.zip  AS borrower_zip,
      p.address AS property_address, p.city AS property_city,
      p.state   AS property_state,  p.zip  AS property_zip,
      p.property_type,
      p.estimated_value::float AS estimated_value,
      p.year_built, p.square_footage
    FROM loans l
    JOIN borrowers b ON l.borrower_id = b.id
    JOIN properties p ON l.property_id = p.id
    WHERE l.id = ${id}
  `;
  return (rows[0] as LoanRecord) ?? null;
}

export async function getPayments(loanId: number): Promise<Payment[]> {
  const [loan] = await sql`SELECT loan_amount::float AS loan_amount FROM loans WHERE id = ${loanId}`;
  if (!loan) return [];

  const rows = await sql`
    SELECT
      id, loan_id,
      TO_CHAR(payment_date, 'YYYY-MM-DD') AS payment_date,
      amount_paid::float      AS amount_paid,
      principal_amount::float AS principal_amount,
      interest_amount::float  AS interest_amount,
      late_fee::float         AS late_fee,
      TO_CHAR(interest_month, 'YYYY-MM') AS interest_month,
      notes,
      created_at::text        AS created_at
    FROM payments
    WHERE loan_id = ${loanId}
    ORDER BY payment_date ASC, created_at ASC
  `;

  let balance = loan.loan_amount as number;
  return (rows as Omit<Payment, 'balance_after'>[]).map(row => {
    balance = Math.max(0, balance - row.principal_amount);
    return { ...row, balance_after: balance };
  });
}

/* ── Mutations: permission check → (approval request | apply) → audit log ───────── */

export type ActionResult = { ok: boolean; error?: string; pending?: boolean; message?: string };

async function gate(perm: Perm) {
  try {
    return await requirePerm(perm);
  } catch (e) {
    if (e instanceof AuthzError) return { denied: e.message };
    throw e;
  }
}

function fail(err: unknown): ActionResult {
  return { ok: false, error: err instanceof Error ? err.message : String(err) };
}

/** Pull the optional "reason for approval" out of the submitted fields. */
function takeReason(f: Fields): string | null {
  const r = f.approval_reason?.trim() || null;
  delete f.approval_reason;
  return r;
}

function pendingResult(id: number): ActionResult {
  revalidatePath('/approvals');
  return { ok: true, pending: true, message: `Sent for approval (request #${id}).` };
}

export async function addLoan(formData: FormData): Promise<ActionResult> {
  try {
    const g = await gate('loan.create');
    if ('denied' in g) return { ok: false, error: g.denied };
    const f = fdToFields(formData);
    const reason = takeReason(f);
    const who = `${f.first_name ?? ''} ${f.last_name ?? ''}`.trim();
    const amount = parseFloat(f.loan_amount) || 0;

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'loan.create', requester: g.user, loanId: null, amount, reason,
        summary: `New loan · ${who} · ${usd(amount)}`,
        changes: [
          { field: 'Borrower', before: '—', after: who || '—' },
          { field: 'Property', before: '—', after: [f.property_address, f.property_city].filter(Boolean).join(', ') || '—' },
          { field: 'Loan amount', before: '—', after: usd(amount) },
          { field: 'Interest rate (%)', before: '—', after: f.interest_rate || '—' },
          { field: 'Term (months)', before: '—', after: f.loan_term || '—' },
        ],
        payload: { kind: 'loan.create', fields: f },
      });
      return pendingResult(id);
    }

    const { loanId, loanNumber } = await createLoan(f);
    await audit({
      actor: g.user, action: 'loan.created', entityType: 'loan', entityId: loanId, loanId,
      summary: `Created loan ${loanNumber} · ${who} · ${usd(amount)}`,
    });
    revalidatePath('/');
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function updateLoan(loanId: number, formData: FormData): Promise<ActionResult> {
  try {
    const g = await gate('loan.edit_terms');
    if ('denied' in g) return { ok: false, error: g.denied };
    const before = await getLoanTerms(loanId);
    if (!before) return { ok: false, error: 'Loan not found.' };
    const f = fdToFields(formData);
    const reason = takeReason(f);
    const changes = diff(before, f, LOAN_TERM_LABELS);
    if (changes.length === 0) return { ok: true, message: 'No changes to save.' };

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'loan.edit_terms', requester: g.user, loanId, reason, changes,
        summary: `Terms change · ${before.loan_number}`,
        payload: { kind: 'loan.edit_terms', loanId, fields: f },
      });
      return pendingResult(id);
    }

    await applyLoanTerms(loanId, f);
    await audit({
      actor: g.user, action: 'loan.terms_changed', entityType: 'loan', entityId: loanId, loanId,
      summary: `Changed terms on ${before.loan_number}: ${changes.map(c => c.field).join(', ')}`,
      details: { changes },
    });
    revalidatePath('/');
    revalidatePath(`/loans/${loanId}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function updateBorrower(borrowerId: number, formData: FormData): Promise<ActionResult> {
  try {
    const user = await requireAllow('loan.edit_borrower');
    const before = await getBorrowerRow(borrowerId);
    if (!before) return { ok: false, error: 'Borrower not found.' };
    const f = fdToFields(formData);
    takeReason(f);
    const maskSsn = (v: unknown) => (v ? `•••-••-${String(v).slice(-4)}` : '');
    const changes = diff({ ...before, ssn: maskSsn(before.ssn) }, { ...f, ssn: maskSsn(f.ssn) }, BORROWER_LABELS);
    if (changes.length === 0) return { ok: true, message: 'No changes to save.' };

    await applyBorrower(borrowerId, f);
    const [loan] = await sql`SELECT id FROM loans WHERE borrower_id = ${borrowerId} LIMIT 1`;
    await audit({
      actor: user, action: 'borrower.updated', entityType: 'borrower', entityId: borrowerId, loanId: (loan?.id as number) ?? null,
      summary: `Updated borrower ${f.first_name ?? ''} ${f.last_name ?? ''}: ${changes.map(c => c.field).join(', ')}`,
      details: { changes },
    });
    revalidatePath('/');
    if (loan) revalidatePath(`/loans/${loan.id}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function updateLoanStatus(id: number, status: string, reason?: string): Promise<ActionResult> {
  try {
    const g = await gate('loan.status');
    if ('denied' in g) return { ok: false, error: g.denied };
    const before = await getLoanTerms(id);
    if (!before) return { ok: false, error: 'Loan not found.' };
    if (before.status === status) return { ok: true };
    const changes = [{ field: 'Status', before: String(before.status), after: status }];

    if (g.mode === 'request') {
      const reqId = await createApprovalRequest({
        type: 'loan.status', requester: g.user, loanId: id, reason, changes,
        summary: `Status change · ${before.loan_number} · ${before.status} → ${status}`,
        payload: { kind: 'loan.status', loanId: id, status },
      });
      return pendingResult(reqId);
    }

    await setLoanStatus(id, status);
    await audit({
      actor: g.user, action: 'loan.status_changed', entityType: 'loan', entityId: id, loanId: id,
      summary: `${before.loan_number}: status ${before.status} → ${status}`, details: { changes },
    });
    revalidatePath('/');
    revalidatePath(`/loans/${id}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteLoan(id: number): Promise<ActionResult> {
  try {
    const user = await requireAllow('loan.delete');
    const label = await getLoanLabel(id);
    const terms = await getLoanTerms(id);
    await removeLoan(id);
    await audit({
      actor: user, action: 'loan.deleted', entityType: 'loan', entityId: id, loanId: id,
      summary: `Deleted loan ${label?.loan_number ?? id} · ${label?.borrower ?? ''}`,
      details: { snapshot: terms },
    });
    revalidatePath('/');
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function addPayment(formData: FormData): Promise<ActionResult> {
  try {
    const g = await gate('payment.record');
    if ('denied' in g) return { ok: false, error: g.denied };
    const f = fdToFields(formData);
    const reason = takeReason(f);
    const waived = parseFloat(f.late_fee_waived ?? '') || 0;
    delete f.late_fee_waived;
    const split = parseSplit(f.interest_split);
    delete f.interest_split;
    if (split) {
      const total = split.reduce((t, x) => t + x.interest, 0);
      if (Math.abs(total - (parseFloat(f.interest_amount) || 0)) > 0.01) {
        return { ok: false, error: 'The interest split across months does not add up to the interest amount. Reselect the months and try again.' };
      }
      f.interest_month = split[0].month;
    }
    const loanId = parseInt(f.loan_id);
    const label = await getLoanLabel(loanId);
    if (!label) return { ok: false, error: 'Loan not found.' };
    const principal = parseFloat(f.principal_amount) || 0;
    if (principal < 0) return { ok: false, error: 'Principal cannot be negative.' };
    if (principal > 0) {
      const [b] = await sql`
        SELECT l.loan_amount::float - COALESCE(SUM(p.principal_amount), 0)::float AS balance
        FROM loans l LEFT JOIN payments p ON p.loan_id = l.id
        WHERE l.id = ${loanId} GROUP BY l.loan_amount
      `;
      const balance = Math.max(0, (b?.balance as number) ?? 0);
      if (principal > balance + 0.005) {
        return { ok: false, error: `Principal (${usd(principal)}) is more than the outstanding balance of ${usd(balance)}.` };
      }
    }
    const amount = parseFloat(f.amount_paid) || 0;
    const months = split ? split.map(x => x.month).join(', ') : f.interest_month;
    const what = `${usd(amount)} on ${f.payment_date}${months ? ` · interest for ${months}` : ''}`;

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'payment.record', requester: g.user, loanId, amount, reason,
        summary: `Payment ${usd(amount)} · ${label.loan_number}`,
        changes: [
          { field: 'Payment date', before: '—', after: f.payment_date || '—' },
          { field: 'Amount paid', before: '—', after: usd(amount) },
          { field: 'Interest / principal', before: '—', after: `${usd(parseFloat(f.interest_amount) || 0)} / ${usd(parseFloat(f.principal_amount) || 0)}` },
          ...(split ? [{ field: 'Interest months', before: '—', after: split.map(x => `${x.month}: ${usd(x.interest)}`).join(' · ') }] : []),
          ...(waived > 0 ? [{ field: 'Late fee', before: usd(waived), after: '$0.00 (waived)' }] : []),
        ],
        payload: { kind: 'payment.record', fields: f, waivedFee: waived, ...(split ? { split } : {}) },
      });
      return pendingResult(id);
    }

    const waiveMode = waived > 0 ? modeFor(g.user.role, 'payment.waive_fee') : 'deny';
    if (waived > 0 && waiveMode === 'allow') {
      f.late_fee = '0';
      const note = `Late fee waived (${usd(waived)})`;
      f.notes = f.notes?.trim() ? `${f.notes.trim()} · ${note}` : note;
    } else if (waived > 0) {
      f.late_fee = String(waived); // the fee stands until the waiver is approved
    }

    // A split deposit becomes one row per month; the late fee (and so any waiver) is on the first row.
    const ids = split ? await insertPayments(splitPaymentFields(f, split)) : [await insertPayment(f)];
    const paymentId = ids[0];
    await audit({
      actor: g.user, action: 'payment.recorded', entityType: 'payment', entityId: paymentId, loanId,
      summary: `Recorded payment ${what} · ${label.loan_number}${split ? ` · split into ${ids.length} payments` : ''}${waived > 0 && waiveMode === 'allow' ? ` · late fee ${usd(waived)} waived` : ''}`,
      ...(split ? { details: { payment_ids: ids, split } } : {}),
    });

    let result: ActionResult = { ok: true };
    if (waived > 0 && waiveMode !== 'allow') {
      const id = await createApprovalRequest({
        type: 'payment.waive_fee', requester: g.user, loanId, amount: waived, reason,
        summary: `Waive ${usd(waived)} late fee · ${label.loan_number}`,
        changes: [{ field: 'Late fee', before: usd(waived), after: '$0.00 (waived)' }],
        payload: { kind: 'payment.waive_fee', paymentId, amount: waived },
      });
      revalidatePath('/approvals');
      result = { ok: true, pending: true, message: `Payment recorded. The late fee waiver was sent for approval (request #${id}).` };
    }
    revalidatePath(`/loans/${loanId}`);
    revalidatePath('/');
    return result;
  } catch (err) {
    return fail(err);
  }
}

export async function updatePayment(paymentId: number, formData: FormData): Promise<ActionResult> {
  try {
    const g = await gate('payment.edit');
    if ('denied' in g) return { ok: false, error: g.denied };
    const before = await getPaymentRow(paymentId);
    if (!before) return { ok: false, error: 'Payment not found.' };
    const f = fdToFields(formData);
    const reason = takeReason(f);
    delete f.loan_id;
    const changes = diff(before, f, PAYMENT_LABELS);
    if (changes.length === 0) return { ok: true, message: 'No changes to save.' };
    const loanId = before.loan_id as number;

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'payment.edit', requester: g.user, loanId, reason, changes,
        amount: before.amount_paid as number,
        summary: `Edit payment of ${before.payment_date} · ${before.loan_number}`,
        payload: { kind: 'payment.edit', paymentId, fields: f },
      });
      return pendingResult(id);
    }

    await applyPaymentEdit(paymentId, f);
    await audit({
      actor: g.user, action: 'payment.edited', entityType: 'payment', entityId: paymentId, loanId,
      summary: `Edited payment of ${before.payment_date} · ${before.loan_number}: ${changes.map(c => c.field).join(', ')}`,
      details: { changes },
    });
    revalidatePath(`/loans/${loanId}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

export async function deletePayment(paymentId: number, loanId: number, reason?: string): Promise<ActionResult> {
  try {
    const g = await gate('payment.delete');
    if ('denied' in g) return { ok: false, error: g.denied };
    const before = await getPaymentRow(paymentId);
    if (!before) return { ok: false, error: 'Payment not found.' };
    const desc = `${usd(before.amount_paid as number)} on ${before.payment_date} · ${before.loan_number}`;

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'payment.delete', requester: g.user, loanId: before.loan_id as number, reason,
        amount: before.amount_paid as number,
        summary: `Reverse payment ${desc}`,
        changes: [{ field: `Payment ${before.payment_date}`, before: `Posted ${usd(before.amount_paid as number)}`, after: 'Deleted' }],
        payload: { kind: 'payment.delete', paymentId },
      });
      return pendingResult(id);
    }

    await removePayment(paymentId);
    await audit({
      actor: g.user, action: 'payment.deleted', entityType: 'payment', entityId: paymentId, loanId: before.loan_id as number,
      summary: `Deleted payment ${desc}`, details: { snapshot: before },
    });
    revalidatePath(`/loans/${loanId}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Delete several payments, either on one loan (loanId) or across loans (loanId null, from All Payments).
 * When approval is required, one request covers them all.
 */
export async function deletePayments(paymentIds: number[], loanId: number | null, reason?: string): Promise<ActionResult> {
  try {
    const g = await gate('payment.delete');
    if ('denied' in g) return { ok: false, error: g.denied };
    const ids = [...new Set(paymentIds.filter(n => Number.isInteger(n)))];
    if (ids.length === 0) return { ok: false, error: 'No payments selected.' };

    const rows = await sql`
      SELECT p.id, p.loan_id, l.loan_number,
             TO_CHAR(p.payment_date, 'YYYY-MM-DD') AS payment_date,
             p.amount_paid::float AS amount_paid, p.principal_amount::float AS principal_amount,
             p.interest_amount::float AS interest_amount, p.late_fee::float AS late_fee,
             TO_CHAR(p.interest_month, 'YYYY-MM') AS interest_month, p.notes
      FROM payments p JOIN loans l ON l.id = p.loan_id
      WHERE p.id = ANY(${ids}::int[])
      ORDER BY p.payment_date
    `;
    if (rows.length !== ids.length || (loanId != null && rows.some(r => r.loan_id !== loanId))) {
      return { ok: false, error: 'Some selected payments were not found. Reload and try again.' };
    }
    const total = rows.reduce((s, r) => s + (r.amount_paid as number), 0);
    const loanIds = [...new Set(rows.map(r => r.loan_id as number))];
    const oneLoan = loanIds.length === 1 ? loanIds[0] : null;
    const loanNumbers = [...new Set(rows.map(r => r.loan_number as string))];
    const n = rows.length;

    if (g.mode === 'request') {
      const id = await createApprovalRequest({
        type: 'payment.delete', requester: g.user, loanId: oneLoan, reason, amount: total,
        summary: `Reverse ${n} payment${n !== 1 ? 's' : ''} totaling ${usd(total)} · ${oneLoan ? loanNumbers[0] : `${loanNumbers.length} loans`}`,
        changes: rows.map(r => ({
          field: `Payment ${r.payment_date}${oneLoan ? '' : ` · ${r.loan_number}`}`,
          before: `Posted ${usd(r.amount_paid as number)}`, after: 'Deleted',
        })),
        payload: { kind: 'payment.delete', paymentId: ids[0], paymentIds: ids, loanId: oneLoan ?? undefined },
      });
      return pendingResult(id);
    }

    const deleted = await removePayments(ids, loanId);
    for (const r of rows.filter(r => deleted.includes(r.id as number))) {
      await audit({
        actor: g.user, action: 'payment.deleted', entityType: 'payment', entityId: r.id as number, loanId: r.loan_id as number,
        summary: `Deleted payment ${usd(r.amount_paid as number)} on ${r.payment_date} · ${r.loan_number} (bulk delete of ${n})`,
        details: { snapshot: r },
      });
    }
    for (const id of loanIds) revalidatePath(`/loans/${id}`);
    revalidatePath('/payments');
    return { ok: true, message: `Deleted ${deleted.length} payment${deleted.length !== 1 ? 's' : ''}.` };
  } catch (err) {
    return fail(err);
  }
}

/* ── Audit reads ────────────────────────────────────────────── */

export async function getLoanAuditTrail(loanId: number): Promise<AuditEntry[]> {
  return getAuditLog({ loanId, limit: 50 });
}
