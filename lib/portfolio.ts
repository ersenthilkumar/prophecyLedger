/* Portfolio analytics for the dashboard, computed from loans + payments with the same
 * actual/365 accrual logic as Record Payment (lib/interest.ts). Read-only. */

import { sql } from './db';
import { interestOwed, monthKey, parseYMD, todayYMD, type PaymentLike } from './interest';

export type AgingBucket = { key: string; label: string; loans: number; amount: number };
export type MonthPoint  = { month: string; accrued: number; collected: number };
export type AttentionLoan = {
  loan_id: number;
  loan_number: string;
  borrower: string;
  principal: number;
  interest_due: number;
  months_due: number;
  days_past_due: number;
  maturity_date: string | null;
  days_to_maturity: number | null;
  reason: 'past_due' | 'maturing';
};

export type PortfolioAnalytics = {
  as_of: string;
  active_loans: number;
  outstanding_principal: number;
  unpaid_interest: number;
  loans_with_unpaid: number;
  loans_over_30: number;
  collected_this_month: number;
  weighted_rate: number | null;
  aging: AgingBucket[];
  months: MonthPoint[];
  attention: AttentionLoan[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

export async function getPortfolioAnalytics(asOf: string = todayYMD()): Promise<PortfolioAnalytics> {
  const loans = await sql`
    SELECT
      l.id, l.loan_number,
      l.loan_amount::float   AS loan_amount,
      l.interest_rate::float AS interest_rate,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      TO_CHAR(l.maturity_date,    'YYYY-MM-DD') AS maturity_date,
      b.first_name || ' ' || b.last_name AS borrower
    FROM loans l
    JOIN borrowers b ON b.id = l.borrower_id
    WHERE l.status = 'active'
  `;

  const ids = loans.map(l => l.id as number);
  const payRows = ids.length ? await sql`
    SELECT
      loan_id,
      TO_CHAR(payment_date, 'YYYY-MM-DD')   AS payment_date,
      COALESCE(principal_amount, 0)::float AS principal_amount,
      COALESCE(interest_amount, 0)::float  AS interest_amount,
      TO_CHAR(interest_month, 'YYYY-MM')   AS interest_month
    FROM payments
    WHERE loan_id = ANY(${ids}::int[])
  ` : [];
  const byLoan = new Map<number, PaymentLike[]>();
  for (const r of payRows) {
    const list = byLoan.get(r.loan_id as number) ?? [];
    list.push(r as PaymentLike);
    byLoan.set(r.loan_id as number, list);
  }

  const asOfDate = parseYMD(asOf)!;
  const thisMonth = asOf.slice(0, 7);
  // Last 6 completed accrual months, oldest first
  const chartMonths: string[] = [];
  for (let i = 6; i >= 1; i--) chartMonths.push(monthKey(new Date(asOfDate.getFullYear(), asOfDate.getMonth() - i, 1)));
  const monthTotals = new Map(chartMonths.map(m => [m, { accrued: 0, collected: 0 }]));

  const aging: AgingBucket[] = [
    { key: 'current', label: 'Current',    loans: 0, amount: 0 },
    { key: 'd1_30',   label: '1–30 days',  loans: 0, amount: 0 },
    { key: 'd31_60',  label: '31–60 days', loans: 0, amount: 0 },
    { key: 'd61_90',  label: '61–90 days', loans: 0, amount: 0 },
    { key: 'd90',     label: '90+ days',   loans: 0, amount: 0 },
  ];

  let outstanding = 0, unpaid = 0, withUnpaid = 0, over30 = 0, collected = 0, rateWeight = 0;
  const attention: AttentionLoan[] = [];

  for (const l of loans) {
    const payments = byLoan.get(l.id as number) ?? [];
    const principalPaid = payments.reduce((s, p) => s + p.principal_amount, 0);
    const balance = Math.max(0, (l.loan_amount as number) - principalPaid);
    outstanding += balance;
    rateWeight += balance * (l.interest_rate as number);
    collected += payments.filter(p => p.payment_date.startsWith(thisMonth)).reduce((s, p) => s + p.interest_amount, 0);

    const owed = interestOwed(asOf, {
      loan_amount: l.loan_amount as number,
      interest_rate: l.interest_rate as number,
      origination_date: l.origination_date as string | null,
    }, payments);

    for (const m of owed?.months ?? []) {
      const t = monthTotals.get(monthKey(m.periodStart));
      if (t) { t.accrued += m.accrued; t.collected += m.accrued - m.due; }
    }

    // Days past due = since the oldest unpaid month fell due (the 1st of the following month)
    let daysPastDue = 0;
    const due = owed?.totalDue ?? 0;
    if (owed && owed.periods.length > 0) {
      const oldest = owed.periods[0].periodStart;
      const dueDate = new Date(oldest.getFullYear(), oldest.getMonth() + 1, 1);
      daysPastDue = Math.max(0, Math.round((asOfDate.getTime() - dueDate.getTime()) / DAY));
      unpaid += due;
      withUnpaid++;
      if (daysPastDue > 30) over30++;
    }
    const bucket = due <= 0 ? aging[0]
      : daysPastDue <= 30 ? aging[1]
      : daysPastDue <= 60 ? aging[2]
      : daysPastDue <= 90 ? aging[3]
      : aging[4];
    bucket.loans++;
    bucket.amount += due;

    const maturity = parseYMD(l.maturity_date as string | null);
    const daysToMaturity = maturity ? Math.round((maturity.getTime() - asOfDate.getTime()) / DAY) : null;
    const maturingSoon = daysToMaturity !== null && daysToMaturity <= 90;
    if (due > 0 || maturingSoon) {
      attention.push({
        loan_id: l.id as number,
        loan_number: l.loan_number as string,
        borrower: l.borrower as string,
        principal: round2(balance),
        interest_due: round2(due),
        months_due: owed?.periods.length ?? 0,
        days_past_due: daysPastDue,
        maturity_date: l.maturity_date as string | null,
        days_to_maturity: daysToMaturity,
        reason: due > 0 ? 'past_due' : 'maturing',
      });
    }
  }

  attention.sort((a, b) =>
    (b.days_past_due - a.days_past_due) || (b.interest_due - a.interest_due) ||
    ((a.days_to_maturity ?? 1e9) - (b.days_to_maturity ?? 1e9)));

  return {
    as_of: asOf,
    active_loans: loans.length,
    outstanding_principal: round2(outstanding),
    unpaid_interest: round2(unpaid),
    loans_with_unpaid: withUnpaid,
    loans_over_30: over30,
    collected_this_month: round2(collected),
    weighted_rate: outstanding > 0 ? rateWeight / outstanding : null,
    aging: aging.map(b => ({ ...b, amount: round2(b.amount) })),
    months: chartMonths.map(m => ({ month: m, accrued: round2(monthTotals.get(m)!.accrued), collected: round2(monthTotals.get(m)!.collected) })),
    attention,
  };
}
