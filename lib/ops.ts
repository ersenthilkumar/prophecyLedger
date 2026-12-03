/* Database operations behind loan and payment actions. NOT a 'use server' module:
 * nothing here is callable from the browser. Server actions (app/actions.ts) check
 * permissions first, then call these directly or queue them as approval requests. */

import { sql } from './db';

/** Form fields as plain strings, so they can be stored in an approval request and replayed. */
export type Fields = Record<string, string>;

export function fdToFields(fd: FormData): Fields {
  const out: Fields = {};
  for (const [k, v] of fd.entries()) if (typeof v === 'string') out[k] = v;
  return out;
}

const s = (f: Fields, k: string) => (f[k] ?? '').trim();
const n = (f: Fields, k: string) => parseFloat(s(f, k)) || 0;
const optInt = (f: Fields, k: string) => { const v = s(f, k); return v ? parseInt(v) : null; };
const optStr = (f: Fields, k: string) => s(f, k) || null;
/** 'YYYY-MM' → first-of-month date for payments.interest_month */
const monthParam = (f: Fields) => { const v = s(f, 'interest_month'); return /^\d{4}-\d{2}$/.test(v) ? `${v}-01` : null; };

/* ── Field labels used for before/after diffs ───────────────── */

export const LOAN_TERM_LABELS: Record<string, string> = {
  loan_amount: 'Loan amount', wired_amount: 'Wired amount', interest_rate: 'Interest rate (%)',
  loan_term: 'Term (months)', loan_type: 'Loan type', origination_date: 'Origination date',
  maturity_date: 'Maturity date', status: 'Status', notes: 'Notes',
};

export const BORROWER_LABELS: Record<string, string> = {
  first_name: 'First name', last_name: 'Last name', email: 'Email', phone: 'Phone',
  borrower_address: 'Address', borrower_city: 'City', borrower_state: 'State', borrower_zip: 'ZIP',
  dob: 'Date of birth', ssn: 'SSN', coborrower_first_name: 'Co-borrower first name', coborrower_last_name: 'Co-borrower last name',
};

export const PAYMENT_LABELS: Record<string, string> = {
  payment_date: 'Payment date', amount_paid: 'Amount paid', principal_amount: 'Principal',
  interest_amount: 'Interest', late_fee: 'Late fee', interest_month: 'Interest for', notes: 'Notes',
};

/* ── Reads for diffs ────────────────────────────────────────── */

export async function getLoanTerms(loanId: number): Promise<Record<string, unknown> | null> {
  const [r] = await sql`
    SELECT id, loan_number, loan_amount::float AS loan_amount, wired_amount::float AS wired_amount,
           interest_rate::float AS interest_rate, loan_term, loan_type, status, notes,
           TO_CHAR(origination_date, 'YYYY-MM-DD') AS origination_date,
           TO_CHAR(maturity_date, 'YYYY-MM-DD') AS maturity_date
    FROM loans WHERE id = ${loanId}
  `;
  return r ?? null;
}

export async function getBorrowerRow(borrowerId: number): Promise<Record<string, unknown> | null> {
  const [r] = await sql`
    SELECT first_name, last_name, email, phone, address AS borrower_address, city AS borrower_city,
           state AS borrower_state, zip AS borrower_zip, dob, ssn, coborrower_first_name, coborrower_last_name
    FROM borrowers WHERE id = ${borrowerId}
  `;
  return r ?? null;
}

export async function getPaymentRow(paymentId: number): Promise<Record<string, unknown> | null> {
  const [r] = await sql`
    SELECT p.id, p.loan_id, l.loan_number,
           TO_CHAR(p.payment_date, 'YYYY-MM-DD') AS payment_date,
           p.amount_paid::float AS amount_paid, p.principal_amount::float AS principal_amount,
           p.interest_amount::float AS interest_amount, p.late_fee::float AS late_fee,
           TO_CHAR(p.interest_month, 'YYYY-MM') AS interest_month, p.notes
    FROM payments p JOIN loans l ON l.id = p.loan_id
    WHERE p.id = ${paymentId}
  `;
  return r ?? null;
}

export async function getLoanLabel(loanId: number): Promise<{ loan_number: string; borrower: string } | null> {
  const [r] = await sql`
    SELECT l.loan_number, b.first_name || ' ' || b.last_name AS borrower
    FROM loans l JOIN borrowers b ON b.id = l.borrower_id WHERE l.id = ${loanId}
  `;
  return r ? { loan_number: r.loan_number as string, borrower: r.borrower as string } : null;
}

/* ── Writes ─────────────────────────────────────────────────── */

/** Borrower, property and loan in one statement, so a failure leaves nothing half-created. */
export async function createLoan(f: Fields): Promise<{ loanId: number; loanNumber: string }> {
  const loanNumber = `PC-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`;
  const [row] = await sql`
    WITH b AS (
      INSERT INTO borrowers (first_name, last_name, email, phone, address, city, state, zip, dob, ssn, coborrower_first_name, coborrower_last_name)
      VALUES (${s(f, 'first_name')}, ${s(f, 'last_name')}, ${s(f, 'email')}, ${s(f, 'phone')},
              ${s(f, 'borrower_address')}, ${s(f, 'borrower_city')}, ${s(f, 'borrower_state')}, ${s(f, 'borrower_zip')},
              ${s(f, 'dob')}, ${s(f, 'ssn')}, ${optStr(f, 'coborrower_first_name')}, ${optStr(f, 'coborrower_last_name')})
      RETURNING id
    ), p AS (
      INSERT INTO properties (address, city, state, zip, property_type, estimated_value, year_built, square_footage)
      VALUES (${s(f, 'property_address')}, ${s(f, 'property_city')}, ${s(f, 'property_state')}, ${s(f, 'property_zip')},
              ${s(f, 'property_type')}, ${n(f, 'estimated_value')}, ${optInt(f, 'year_built')}, ${optInt(f, 'square_footage')})
      RETURNING id
    )
    INSERT INTO loans (loan_number, borrower_id, property_id, loan_amount, wired_amount, interest_rate, loan_term,
                       origination_date, maturity_date, loan_type, status, notes)
    SELECT ${loanNumber}, b.id, p.id, ${n(f, 'loan_amount')}, ${n(f, 'wired_amount')}, ${n(f, 'interest_rate')},
           ${parseInt(s(f, 'loan_term')) || 0}, ${optStr(f, 'origination_date')}, ${optStr(f, 'maturity_date')},
           ${s(f, 'loan_type')}, ${s(f, 'status') || 'application'}, ${s(f, 'notes')}
    FROM b, p
    RETURNING id
  `;
  return { loanId: row.id as number, loanNumber };
}

export async function applyLoanTerms(loanId: number, f: Fields): Promise<void> {
  await sql`
    UPDATE loans SET
      loan_amount      = ${n(f, 'loan_amount')},
      wired_amount     = ${n(f, 'wired_amount')},
      interest_rate    = ${n(f, 'interest_rate')},
      loan_term        = ${parseInt(s(f, 'loan_term')) || 0},
      loan_type        = ${s(f, 'loan_type')},
      origination_date = ${optStr(f, 'origination_date')},
      maturity_date    = ${optStr(f, 'maturity_date')},
      status           = ${s(f, 'status') || 'application'},
      notes            = ${optStr(f, 'notes')}
    WHERE id = ${loanId}
  `;
}

export async function applyBorrower(borrowerId: number, f: Fields): Promise<void> {
  await sql`
    UPDATE borrowers SET
      first_name            = ${s(f, 'first_name')},
      last_name             = ${s(f, 'last_name')},
      email                 = ${s(f, 'email')},
      phone                 = ${s(f, 'phone')},
      address               = ${s(f, 'borrower_address')},
      city                  = ${s(f, 'borrower_city')},
      state                 = ${s(f, 'borrower_state')},
      zip                   = ${s(f, 'borrower_zip')},
      dob                   = ${s(f, 'dob')},
      ssn                   = ${optStr(f, 'ssn')},
      coborrower_first_name = ${optStr(f, 'coborrower_first_name')},
      coborrower_last_name  = ${optStr(f, 'coborrower_last_name')}
    WHERE id = ${borrowerId}
  `;
}

export async function setLoanStatus(loanId: number, status: string): Promise<void> {
  await sql`UPDATE loans SET status = ${status} WHERE id = ${loanId}`;
}

export async function removeLoan(loanId: number): Promise<void> {
  const [loan] = await sql`SELECT borrower_id, property_id FROM loans WHERE id = ${loanId}`;
  if (!loan) return;
  await sql.transaction([
    sql`DELETE FROM loans      WHERE id = ${loanId}`,
    sql`DELETE FROM borrowers  WHERE id = ${loan.borrower_id}`,
    sql`DELETE FROM properties WHERE id = ${loan.property_id}`,
  ]);
}

function insertPaymentQuery(f: Fields) {
  return sql`
    INSERT INTO payments (loan_id, payment_date, amount_paid, principal_amount, interest_amount, late_fee, interest_month, notes)
    VALUES (${parseInt(s(f, 'loan_id'))}, ${s(f, 'payment_date')}, ${n(f, 'amount_paid')}, ${n(f, 'principal_amount')},
            ${n(f, 'interest_amount')}, ${n(f, 'late_fee')}, ${monthParam(f)}, ${optStr(f, 'notes')})
    RETURNING id
  `;
}

export async function insertPayment(f: Fields): Promise<number> {
  const [row] = await insertPaymentQuery(f);
  return row.id as number;
}

/** Several payment rows in one transaction (a deposit split across interest months). Returns ids in order. */
export async function insertPayments(list: Fields[]): Promise<number[]> {
  const results = await sql.transaction(list.map(insertPaymentQuery));
  return results.map(rows => (rows as Record<string, unknown>[])[0].id as number);
}

export type MonthSplit = { month: string; interest: number };

/** Parse the multi-month split sent by the payment form: [{ month: 'YYYY-MM', interest }], oldest first. */
export function parseSplit(raw: string | undefined): MonthSplit[] | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return null;
    const out = v
      .filter((x): x is MonthSplit => !!x && typeof x.month === 'string' && /^\d{4}-\d{2}$/.test(x.month) && Number.isFinite(Number(x.interest)))
      .map(x => ({ month: x.month, interest: Math.round(Number(x.interest) * 100) / 100 }))
      .sort((a, b) => a.month.localeCompare(b.month));
    return new Set(out.map(x => x.month)).size === out.length && out.length > 1 ? out : null;
  } catch {
    return null;
  }
}

/** One deposit → one payment row per interest month. The late fee goes on the first row, principal on the last. */
export function splitPaymentFields(f: Fields, split: MonthSplit[]): Fields[] {
  const fee = n(f, 'late_fee');
  const principal = n(f, 'principal_amount');
  const labels = split.map(x => x.month).join(', ');
  const rows = split.map((x, i) => {
    const rowFee = i === 0 ? fee : 0;
    const rowPrincipal = i === split.length - 1 ? principal : 0;
    const part = `Part ${i + 1} of ${split.length} of one deposit (interest for ${labels})`;
    return {
      ...f,
      interest_month: x.month,
      interest_amount: x.interest.toFixed(2),
      late_fee: rowFee.toFixed(2),
      principal_amount: rowPrincipal.toFixed(2),
      amount_paid: (x.interest + rowFee + rowPrincipal).toFixed(2),
      notes: s(f, 'notes') ? `${s(f, 'notes')} · ${part}` : part,
    };
  });
  // Rows must add up to the amount actually received; any difference stays on the last row.
  const gap = Math.round((n(f, 'amount_paid') - rows.reduce((t, r) => t + n(r, 'amount_paid'), 0)) * 100) / 100;
  if (gap !== 0) {
    const last = rows[rows.length - 1];
    last.amount_paid = (n(last, 'amount_paid') + gap).toFixed(2);
  }
  return rows;
}

export async function applyPaymentEdit(paymentId: number, f: Fields): Promise<void> {
  await sql`
    UPDATE payments SET
      payment_date     = ${s(f, 'payment_date')},
      amount_paid      = ${n(f, 'amount_paid')},
      principal_amount = ${n(f, 'principal_amount')},
      interest_amount  = ${n(f, 'interest_amount')},
      late_fee         = ${n(f, 'late_fee')},
      interest_month   = ${monthParam(f)},
      notes            = ${optStr(f, 'notes')}
    WHERE id = ${paymentId}
  `;
}

export async function removePayment(paymentId: number): Promise<void> {
  await sql`DELETE FROM payments WHERE id = ${paymentId}`;
}

/** Delete several payments at once (restricted to one loan when loanId is given); returns the ids actually deleted. */
export async function removePayments(paymentIds: number[], loanId: number | null): Promise<number[]> {
  const rows = loanId == null
    ? await sql`DELETE FROM payments WHERE id = ANY(${paymentIds}::int[]) RETURNING id`
    : await sql`DELETE FROM payments WHERE id = ANY(${paymentIds}::int[]) AND loan_id = ${loanId} RETURNING id`;
  return rows.map(r => r.id as number);
}

/** Set a payment's late fee to 0 and note what was waived and by whom. */
export async function waiveLateFee(paymentId: number, note: string): Promise<void> {
  await sql`
    UPDATE payments SET
      late_fee = 0,
      notes = CASE WHEN COALESCE(notes, '') = '' THEN ${note} ELSE notes || ' · ' || ${note} END
    WHERE id = ${paymentId}
  `;
}

export function usd(nv: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(nv);
}
