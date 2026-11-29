/* Year-end reporting. Cash basis: a payment counts in the calendar year of its payment date. */

import { sql } from './db';

export type InterestSummaryRow = {
  borrower_id: number;
  borrower: string;
  coborrower: string;
  email: string;
  address: string;
  city: string;
  state: string;
  zip: string;
  loans: string;
  payments: number;
  interest: number;
  late_fees: number;
  principal: number;
  total: number;
};

export type InterestSummary = {
  year: number;
  rows: InterestSummaryRow[];
  totals: { payments: number; interest: number; late_fees: number; principal: number; total: number };
};

const num = (v: unknown) => Number(v ?? 0) || 0;
const str = (v: unknown) => (v == null ? '' : String(v)).trim();

/** Calendar years that have at least one payment, newest first (always includes the current year). */
export async function getPaymentYears(): Promise<number[]> {
  const rows = await sql`SELECT DISTINCT EXTRACT(YEAR FROM payment_date)::int AS y FROM payments ORDER BY y DESC`;
  const years = rows.map(r => r.y as number);
  const current = new Date().getFullYear();
  if (!years.includes(current)) years.unshift(current);
  return years.sort((a, b) => b - a);
}

/** Interest, fees and principal received per borrower during one calendar year. */
export async function getInterestSummary(year: number): Promise<InterestSummary> {
  const rows = await sql`
    SELECT b.id AS borrower_id,
           TRIM(b.first_name || ' ' || b.last_name) AS borrower,
           TRIM(COALESCE(b.coborrower_first_name, '') || ' ' || COALESCE(b.coborrower_last_name, '')) AS coborrower,
           b.email, b.address, b.city, b.state, b.zip,
           STRING_AGG(DISTINCT COALESCE(l.loan_number, '#' || l.id), ', ') AS loans,
           COUNT(p.id)::int                       AS payments,
           COALESCE(SUM(p.interest_amount), 0)    AS interest,
           COALESCE(SUM(p.late_fee), 0)           AS late_fees,
           COALESCE(SUM(p.principal_amount), 0)   AS principal,
           COALESCE(SUM(p.amount_paid), 0)        AS total
    FROM payments p
    JOIN loans l     ON l.id = p.loan_id
    JOIN borrowers b ON b.id = l.borrower_id
    WHERE p.payment_date >= MAKE_DATE(${year}::int, 1, 1)
      AND p.payment_date <  MAKE_DATE(${year}::int + 1, 1, 1)
    GROUP BY b.id
    ORDER BY b.last_name, b.first_name, b.id
  `;

  const out: InterestSummaryRow[] = rows.map(r => ({
    borrower_id: r.borrower_id as number,
    borrower: str(r.borrower),
    coborrower: str(r.coborrower),
    email: str(r.email),
    address: str(r.address),
    city: str(r.city),
    state: str(r.state),
    zip: str(r.zip),
    loans: str(r.loans),
    payments: num(r.payments),
    interest: num(r.interest),
    late_fees: num(r.late_fees),
    principal: num(r.principal),
    total: num(r.total),
  }));

  const totals = out.reduce(
    (t, r) => ({
      payments: t.payments + r.payments,
      interest: t.interest + r.interest,
      late_fees: t.late_fees + r.late_fees,
      principal: t.principal + r.principal,
      total: t.total + r.total,
    }),
    { payments: 0, interest: 0, late_fees: 0, principal: 0, total: 0 },
  );

  return { year, rows: out, totals };
}

/** Parse a ?year= value; falls back to the previous calendar year (the usual year-end report). */
export function parseYear(v: string | null | undefined): number {
  const y = v && /^\d{4}$/.test(v) ? parseInt(v) : NaN;
  return y >= 2000 && y <= 2100 ? y : new Date().getFullYear() - 1;
}

function csvCell(v: string | number): string {
  if (typeof v === 'number') return v.toFixed(2);
  // Neutralise spreadsheet formulas, then quote if needed.
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function interestSummaryCsv(summary: InterestSummary): string {
  const header = [
    'Borrower', 'Co-borrower', 'Email', 'Address', 'City', 'State', 'ZIP', 'Loans',
    'Payments', `Interest received ${summary.year}`, 'Late fees received', 'Principal received', 'Total received',
  ];
  const lines = [header.map(csvCell).join(',')];
  for (const r of summary.rows) {
    lines.push([
      r.borrower, r.coborrower, r.email, r.address, r.city, r.state, r.zip, r.loans,
      String(r.payments), r.interest, r.late_fees, r.principal, r.total,
    ].map(csvCell).join(','));
  }
  const t = summary.totals;
  lines.push(['TOTAL', '', '', '', '', '', '', '', String(t.payments), t.interest, t.late_fees, t.principal, t.total].map(csvCell).join(','));
  return lines.join('\r\n') + '\r\n';
}
