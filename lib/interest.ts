/* Interest accrual model: interest for month M is collected in month M+1.
   Day count is actual/365: balance × (rate / 365) × actual calendar days in the period.
   In the loan's first month, interest accrues from the origination date. */

export type AccrualPeriod = {
  periodStart: Date;
  periodEnd: Date;
  days: number;
  notStarted: boolean;
};

export function parseYMD(s: string | null | undefined): Date | null {
  if (!s) return null;
  const [y, m, d] = s.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}

/** The accrual period collected by a payment dated `paymentDate` (YYYY-MM-DD): the prior calendar month. */
export function accrualPeriod(paymentDate: string, originationDate?: string | null): AccrualPeriod | null {
  const pay = parseYMD(paymentDate);
  if (!pay) return null;
  const monthStart = new Date(pay.getFullYear(), pay.getMonth() - 1, 1);
  const periodEnd  = new Date(pay.getFullYear(), pay.getMonth(), 0);
  const orig = parseYMD(originationDate);

  const notStarted  = !!orig && orig > periodEnd;
  const periodStart = orig && orig > monthStart && !notStarted ? orig : monthStart;
  const days = notStarted ? 0
    : Math.round((periodEnd.getTime() - periodStart.getTime()) / 86_400_000) + 1;

  return { periodStart, periodEnd, days, notStarted };
}

export function dailyRate(annualRatePct: number): number {
  return annualRatePct / 100 / 365;
}

export function accruedInterest(balance: number, annualRatePct: number, days: number): number {
  return Math.round(balance * dailyRate(annualRatePct) * days * 100) / 100;
}

/** Interest expected on a payment dated `paymentDate` (0 if the loan hadn't originated yet). */
export function expectedInterest(
  paymentDate: string,
  balance: number,
  annualRatePct: number,
  originationDate?: string | null,
): number {
  const period = accrualPeriod(paymentDate, originationDate);
  return period ? accruedInterest(balance, annualRatePct, period.days) : 0;
}

export function todayYMD(): string {
  return new Date().toLocaleDateString('en-CA');
}

function ymd(d: Date): string {
  return d.toLocaleDateString('en-CA');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type PaymentLike = {
  payment_date: string;
  principal_amount: number;
  interest_amount: number;
  /** 'YYYY-MM' the interest was paid for; null/undefined for older untagged payments. */
  interest_month?: string | null;
};

/** 'YYYY-MM' key for a date. */
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}
export type LoanTerms   = { loan_amount: number; interest_rate: number; origination_date?: string | null };
/** A stretch of days at one principal balance. */
export type BalanceSegment = { from: Date; to: Date; days: number; balance: number };
/** `balance` is the balance on the first day; `segments` has more than one entry when principal was paid mid-period. */
export type PeriodInterest = AccrualPeriod & { balance: number; accrued: number; due: number; segments: BalanceSegment[] };

export type InterestOwed = {
  /** Completed accrual months (through the month before the payment) that still have interest unpaid. */
  periods: PeriodInterest[];
  /** Every completed accrual month, paid or not, with `due` after recorded interest is applied. */
  months: PeriodInterest[];
  totalDue: number;
  /** Interest accruing in the payment's own month, up to the payment date — not due until next month. */
  accruing: PeriodInterest | null;
};

function balanceBefore(loan: LoanTerms, payments: PaymentLike[], dateExclusive: string): number {
  const principal = payments
    .filter(p => p.payment_date < dateExclusive)
    .reduce((s, p) => s + p.principal_amount, 0);
  return Math.max(0, loan.loan_amount - principal);
}

/**
 * Actual/365 interest from `start` through `end` (inclusive), on the daily principal balance:
 * principal paid on day D lowers the balance from day D on, so a partial paydown mid-month is prorated.
 */
function accrueDaily(loan: LoanTerms, payments: PaymentLike[], start: Date, end: Date) {
  const startYmd = ymd(start), endYmd = ymd(end);
  let balance = Math.max(0, loan.loan_amount - payments
    .filter(p => p.payment_date <= startYmd)
    .reduce((s, p) => s + p.principal_amount, 0));
  const opening = balance;
  // Principal changes strictly inside the period, by date
  const changes = new Map<string, number>();
  for (const p of payments) {
    if (p.principal_amount && p.payment_date > startYmd && p.payment_date <= endYmd) {
      changes.set(p.payment_date, (changes.get(p.payment_date) ?? 0) + p.principal_amount);
    }
  }
  const segments: BalanceSegment[] = [];
  let from = start;
  for (const date of [...changes.keys()].sort()) {
    const d = parseYMD(date)!;
    const to = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    if (days > 0) segments.push({ from, to, days, balance });
    balance = Math.max(0, balance - changes.get(date)!);
    from = d;
  }
  const days = Math.round((end.getTime() - from.getTime()) / 86_400_000) + 1;
  if (days > 0) segments.push({ from, to: end, days, balance });
  const accrued = round2(segments.reduce((t, x) => t + x.balance * dailyRate(loan.interest_rate) * x.days, 0));
  return { balance: opening, accrued, segments };
}

/**
 * All interest owed as of `paymentDate`. Accrues every month from origination (or the month before the
 * first payment, if origination is unknown). Interest tagged with an `interest_month` is applied to that
 * month; untagged interest is applied to the month before its payment date. Any excess is applied
 * oldest-month-first. Small residuals (≤ max($1, 3%)) — e.g. from older payments recorded
 * at rate/12 — are not treated as arrears.
 */
export function interestOwed(
  paymentDate: string,
  loan: LoanTerms,
  payments: PaymentLike[],
  maxMonths = 120,
): InterestOwed | null {
  const pay = parseYMD(paymentDate);
  if (!pay) return null;
  const orig = parseYMD(loan.origination_date);

  const lastMonth = new Date(pay.getFullYear(), pay.getMonth() - 1, 1);
  let firstMonth: Date;
  if (orig) {
    firstMonth = new Date(orig.getFullYear(), orig.getMonth(), 1);
  } else {
    const earliest = payments.map(p => p.payment_date).sort()[0];
    const e = parseYMD(earliest);
    firstMonth = e ? new Date(e.getFullYear(), e.getMonth() - 1, 1) : lastMonth;
  }
  const minMonth = new Date(lastMonth.getFullYear(), lastMonth.getMonth() - maxMonths + 1, 1);
  if (firstMonth < minMonth) firstMonth = minMonth;

  const all: PeriodInterest[] = [];
  for (let m = firstMonth; m <= lastMonth; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
    const collectDate = ymd(new Date(m.getFullYear(), m.getMonth() + 1, 1));
    const period = accrualPeriod(collectDate, loan.origination_date);
    if (!period || period.notStarted || period.days <= 0) continue;
    const { balance, accrued, segments } = accrueDaily(loan, payments, period.periodStart, period.periodEnd);
    all.push({ ...period, balance, accrued, due: accrued, segments });
  }

  // Current month, accrued up to (not including) the payment date
  const monthStart   = new Date(pay.getFullYear(), pay.getMonth(), 1);
  const accrueStart  = orig && orig > monthStart ? orig : monthStart;
  const accruingDays = Math.round((pay.getTime() - accrueStart.getTime()) / 86_400_000);
  let accruing: PeriodInterest | null = null;
  if (accruingDays > 0) {
    const periodEnd = new Date(pay.getFullYear(), pay.getMonth(), pay.getDate() - 1);
    const { balance, accrued, segments } = accrueDaily(loan, payments, accrueStart, periodEnd);
    accruing = {
      periodStart: accrueStart, periodEnd,
      days: accruingDays, notStarted: false, balance, accrued, due: accrued, segments,
    };
  }

  // Interest pays its tagged month first; an untagged payment pays the month before its payment date
  // (interest for M is collected in M+1). Any excess goes to a pool.
  const tagged = new Map<string, number>();
  let pool = 0;
  for (const p of payments) {
    if (p.payment_date > paymentDate) continue;
    const d = parseYMD(p.payment_date);
    const key = p.interest_month || (d ? monthKey(new Date(d.getFullYear(), d.getMonth() - 1, 1)) : '');
    if (key) tagged.set(key, (tagged.get(key) ?? 0) + p.interest_amount);
    else pool += p.interest_amount;
  }
  const targets = accruing ? [...all, accruing] : all;
  for (const p of targets) {
    const key = monthKey(p.periodStart);
    const available = tagged.get(key) ?? 0;
    const applied = Math.min(available, p.due);
    p.due = round2(p.due - applied);
    tagged.set(key, available - applied);
  }
  for (const left of tagged.values()) pool += left;

  // Then apply the pool oldest-first
  for (const p of targets) {
    const applied = Math.min(pool, p.due);
    p.due = round2(p.due - applied);
    pool -= applied;
  }

  const periods = all.filter(p => p.due > Math.max(1, p.accrued * 0.03));
  return {
    periods,
    months: all,
    totalDue: round2(periods.reduce((s, p) => s + p.due, 0)),
    accruing,
  };
}

export type MonthInterest = PeriodInterest & {
  month: string;
  /** Interest already recorded against this month. */
  paid: number;
  /** True when the month is the payment's own month, so it accrues only up to the payment date. */
  partial: boolean;
};

/**
 * Accrued interest for one chosen month ('YYYY-MM') as of `paymentDate`:
 * a past month accrues in full; the payment's own month accrues up to the payment date;
 * a future month is projected in full on the current balance.
 */
export function interestForMonth(
  month: string,
  paymentDate: string,
  loan: LoanTerms,
  payments: PaymentLike[],
): MonthInterest | null {
  const pay = parseYMD(paymentDate);
  const [y, m] = month.split('-').map(Number);
  if (!pay || !y || !m) return null;
  const payMonth = monthKey(pay);
  const empty = (p: Partial<MonthInterest>): MonthInterest => ({
    month, periodStart: new Date(y, m - 1, 1), periodEnd: new Date(y, m, 0), days: 0, notStarted: true,
    balance: 0, accrued: 0, due: 0, paid: 0, partial: false, segments: [], ...p,
  });

  if (month <= payMonth) {
    const owed = interestOwed(paymentDate, loan, payments);
    if (!owed) return null;
    const period = month === payMonth
      ? owed.accruing
      : owed.months.find(p => monthKey(p.periodStart) === month);
    if (!period) return empty({ partial: month === payMonth });
    return { ...period, month, paid: round2(period.accrued - period.due), partial: month === payMonth };
  }

  // Future month: project a full month on the balance as of the payment date
  const orig = parseYMD(loan.origination_date);
  const monthStart = new Date(y, m - 1, 1);
  const periodEnd = new Date(y, m, 0);
  if (orig && orig > periodEnd) return empty({});
  const periodStart = orig && orig > monthStart ? orig : monthStart;
  const days = Math.round((periodEnd.getTime() - periodStart.getTime()) / 86_400_000) + 1;
  const balance = balanceBefore(loan, payments, paymentDate);
  const accrued = accruedInterest(balance, loan.interest_rate, days);
  const paid = round2(payments
    .filter(p => p.interest_month === month)
    .reduce((s, p) => s + p.interest_amount, 0));
  return {
    month, periodStart, periodEnd, days, notStarted: false, balance, accrued,
    paid, due: Math.max(0, round2(accrued - paid)), partial: false,
    segments: [{ from: periodStart, to: periodEnd, days, balance }],
  };
}
