'use client';

import { useState, useTransition, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  addPayment, updatePayment, deletePayment, deletePayments,
  updateLoanStatus, deleteLoan, updateBorrower, updateLoan,
} from '@/app/actions';
import type { LoanRecord, Payment, ActionResult } from '@/app/actions';
import type { AuditEntry } from '@/lib/audit';
import { usePermissions } from '@/app/components/PermissionsContext';
import { SortableHeader, sortRows, useSort } from '@/app/components/SortableHeader';
import { interestOwed, interestForMonth, monthKey, monthLabel, todayYMD } from '@/lib/interest';

const STATUSES = ['application', 'in_review', 'approved', 'active', 'paid_off', 'defaulted'] as const;
const DEFAULT_LATE_FEE = 50;

type PaySortKey = 'no' | 'date' | 'amount' | 'principal' | 'interest' | 'month' | 'fee' | 'balance' | 'notes';
const PAY_COLUMNS: { key: PaySortKey; label: string }[] = [
  { key: 'no', label: '#' }, { key: 'date', label: 'Date' }, { key: 'amount', label: 'Amount Paid' },
  { key: 'principal', label: 'Principal' }, { key: 'interest', label: 'Interest' }, { key: 'month', label: 'Interest For' },
  { key: 'fee', label: 'Late Fee' }, { key: 'balance', label: 'Balance After' }, { key: 'notes', label: 'Notes' },
];
/** Payments dated after this day of the month may carry a late fee. */
const LATE_AFTER_DAY = 5;

function isLateDate(date: string) {
  const day = Number(date.slice(8, 10));
  return day > LATE_AFTER_DAY;
}

/** The late fee that applies: only after the 5th, and only when staff choose to charge it. */
function feeFor(date: string, charge: boolean, input: string) {
  return isLateDate(date) && charge ? input : '0';
}
const LOAN_TYPES = ['Hard Money', 'Bridge', 'Conventional', 'FHA', 'VA', 'DSCR', 'Interest Only', 'Other'];

const STATUS_CONFIG: Record<string, { label: string; bg: string; text: string; dot: string }> = {
  application: { label: 'Application', bg: 'bg-slate-100',  text: 'text-slate-600',   dot: 'bg-slate-400'   },
  in_review:   { label: 'In Review',   bg: 'bg-amber-50',   text: 'text-amber-700',   dot: 'bg-amber-400'   },
  approved:    { label: 'Approved',    bg: 'bg-blue-50',    text: 'text-blue-700',    dot: 'bg-blue-500'    },
  active:      { label: 'Active',      bg: 'bg-emerald-50', text: 'text-emerald-700', dot: 'bg-emerald-500' },
  paid_off:    { label: 'Paid Off',    bg: 'bg-teal-50',    text: 'text-teal-700',    dot: 'bg-teal-500'    },
  defaulted:   { label: 'Defaulted',   bg: 'bg-red-50',     text: 'text-red-700',     dot: 'bg-red-500'     },
};

function currency(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
}
function currencyCompact(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
}
function pct(n: number) { return n.toFixed(2) + '%'; }
function ltv(loan: number, value: number) {
  if (!value) return '—';
  return (loan / value * 100).toFixed(1) + '%';
}

function calcMonthlyPayment(principal: number, annualRate: number, termMonths: number, interestOnly: boolean): number {
  if (!annualRate) return interestOnly ? 0 : principal / termMonths;
  const r = annualRate / 100 / 12;
  if (interestOnly) return principal * r;
  return principal * (r * Math.pow(1 + r, termMonths)) / (Math.pow(1 + r, termMonths) - 1);
}

/** Default "interest for" month: the oldest unpaid month, else the month before the payment date. */
function defaultInterestMonth(paymentDate: string, loan: LoanRecord, payments: Payment[]): string {
  const owed = interestOwed(paymentDate, loan, payments);
  if (owed?.periods.length) return monthKey(owed.periods[0].periodStart);
  const [y, m] = paymentDate.split('-').map(Number);
  return y && m ? monthKey(new Date(y, m - 2, 1)) : '';
}

function shortDate(d: Date) {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function shortMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

export default function LedgerView({ loan, payments: initialPayments, audit = [] }: { loan: LoanRecord; payments: Payment[]; audit?: AuditEntry[] }) {
  const router = useRouter();
  const payments = initialPayments;
  const { can, needsApproval, mode } = usePermissions();
  const [banner, setBanner] = useState<{ kind: 'info' | 'pending' | 'error'; text: string } | null>(null);

  /** Show the outcome of an action at the top of the page. */
  function showResult(res: ActionResult, fallbackError: string) {
    if (!res.ok) setBanner({ kind: 'error', text: res.error ?? fallbackError });
    else if (res.pending) setBanner({ kind: 'pending', text: res.message ?? 'Sent for approval.' });
    else if (res.message) setBanner({ kind: 'info', text: res.message });
    else setBanner(null);
  }

  const [showAdd, setShowAdd]              = useState(false);
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [yearFilter, setYearFilter]        = useState(() => todayYMD().slice(0, 4));
  const [selected, setSelected]            = useState<Set<number>>(new Set());
  const [isPending, startTransition]       = useTransition();
  const [formError, setFormError]          = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  const [showEdit, setShowEdit]   = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [editTab, setEditTab]     = useState<'borrower' | 'loan'>('borrower');
  const [editError, setEditError] = useState('');

  const sc = STATUS_CONFIG[loan.status] ?? STATUS_CONFIG.application;

  const totalPaid       = payments.reduce((s, p) => s + p.amount_paid, 0);
  const totalPrincipal  = payments.reduce((s, p) => s + p.principal_amount, 0);
  const totalInterest   = payments.reduce((s, p) => s + p.interest_amount, 0);
  const totalLateFees   = payments.reduce((s, p) => s + p.late_fee, 0);
  const outstanding     = Math.max(0, loan.loan_amount - totalPrincipal);
  const paidPct         = loan.loan_amount ? (totalPrincipal / loan.loan_amount) * 100 : 0;
  const isInterestOnly  = loan.loan_type?.toLowerCase().replace(/\s+/g, '_') === 'interest_only';
  const suggestedMonthly = calcMonthlyPayment(loan.loan_amount, loan.interest_rate, loan.loan_term, isInterestOnly);

  // The current year is always offered, even before any payment is recorded in it
  const years = [...new Set([todayYMD().slice(0, 4), ...payments.map(p => p.payment_date.slice(0, 4))])].sort((a, b) => b.localeCompare(a));
  const filteredPayments  = yearFilter === 'all' ? payments : payments.filter(p => p.payment_date.startsWith(yearFilter));
  const filteredPaid      = filteredPayments.reduce((s, p) => s + p.amount_paid, 0);
  const filteredPrincipal = filteredPayments.reduce((s, p) => s + p.principal_amount, 0);
  const filteredInterest  = filteredPayments.reduce((s, p) => s + p.interest_amount, 0);
  const filteredLateFees  = filteredPayments.reduce((s, p) => s + p.late_fee, 0);

  // Payment number follows recording order (payments arrive oldest first); the table shows newest first by default
  const paymentNo = new Map(payments.map((p, i) => [p.id, i + 1]));
  const { sortKey, sortDir, toggleSort } = useSort<PaySortKey>('date', 'desc');
  const sortedPayments = sortRows(filteredPayments, sortKey, sortDir, {
    no: p => paymentNo.get(p.id),
    // Same-day payments keep their recording order
    date: p => `${p.payment_date}#${String(paymentNo.get(p.id)).padStart(6, '0')}`,
    amount: p => p.amount_paid,
    principal: p => p.principal_amount,
    interest: p => p.interest_amount,
    month: p => p.interest_month,
    fee: p => p.late_fee,
    balance: p => p.balance_after,
    notes: p => p.notes,
  });

  const [amtInput, setAmtInput]        = useState('');
  const [principalInput, setPrincipal] = useState('');
  const [interestInput, setInterest]   = useState('');
  const [lateFeeInput, setLateFee]     = useState(DEFAULT_LATE_FEE.toFixed(2));
  const [chargeLateFee, setChargeLateFee] = useState(false);
  const today = todayYMD();
  const [payDate, setPayDate]          = useState(today);

  const [interestMonth, setInterestMonth] = useState('');
  // Further months paid by the same deposit (the form saves one payment per month)
  const [extraMonths, setExtraMonths]     = useState<string[]>([]);
  const [monthTouched, setMonthTouched]   = useState(false);

  const owed        = interestOwed(payDate, loan, payments);
  const selectedMonths = [interestMonth, ...extraMonths].filter(Boolean);
  const multiMonth  = selectedMonths.length > 1;
  const monthInfo   = interestMonth ? interestForMonth(interestMonth, payDate, loan, payments) : null;
  const monthInfos  = multiMonth ? selectedMonths.map(m => ({ month: m, info: interestForMonth(m, payDate, loan, payments) })) : [];
  const interestDue = multiMonth ? sumDue(selectedMonths, payDate) : monthInfo?.due ?? 0;
  // Interest-only loans pay exactly the accrued interest, which varies with days in the month
  const suggestedAmount = isInterestOnly && monthInfo ? interestDue : suggestedMonthly;

  function dueFor(month: string, date: string) {
    return month ? interestForMonth(month, date, loan, payments)?.due ?? 0 : 0;
  }

  function sumDue(months: string[], date: string) {
    return months.reduce((t, m) => t + dueFor(m, date), 0);
  }

  /** Select several interest months at once; the oldest becomes the primary month. */
  function setSelection(months: string[]) {
    const list = [...new Set(months)].sort();
    setInterestMonth(list[0] ?? '');
    setExtraMonths(list.slice(1));
    setMonthTouched(true);
    splitAmount(amtInput, sumDue(list, payDate));
  }

  function toggleMonth(month: string) {
    setSelection(selectedMonths.includes(month) ? selectedMonths.filter(m => m !== month) : [...selectedMonths, month]);
  }

  function openAddPayment() {
    // Reset the form; default to the oldest unpaid month and pre-fill its accrued interest
    const month = defaultInterestMonth(today, loan, payments);
    setPayDate(today);
    setInterestMonth(month);
    setExtraMonths([]);
    setMonthTouched(false);
    setAmtInput('');
    setPrincipal('');
    setInterest(dueFor(month, today).toFixed(2));
    setLateFee(DEFAULT_LATE_FEE.toFixed(2));
    setChargeLateFee(false);
    setFormError('');
    setShowAdd(true);
  }

  function handleMonthChange(month: string) {
    setInterestMonth(month);
    setExtraMonths([]);
    setMonthTouched(true);
    splitAmount(amtInput, dueFor(month, payDate));
  }

  // Amount paid is applied to the late fee first, then interest, then principal (also on interest-only loans,
  // where anything above the interest is a principal paydown)
  function splitAmount(val: string, interestDue: number, fee: string = feeFor(payDate, chargeLateFee, lateFeeInput)) {
    const amt = parseFloat(val) || 0;
    const remaining = Math.max(0, amt - (parseFloat(fee) || 0));
    const interest = val ? Math.min(remaining, interestDue) : interestDue;
    setInterest(interest.toFixed(2));
    setPrincipal(val ? Math.max(0, remaining - interest).toFixed(2) : '');
  }

  const isLate       = isLateDate(payDate);
  const feeNum       = parseFloat(feeFor(payDate, chargeLateFee, lateFeeInput)) || 0;
  const principalNum = parseFloat(principalInput) || 0;
  const interestNum  = parseFloat(interestInput) || 0;
  const balanceAfter = Math.round((outstanding - principalNum) * 100) / 100;
  const overpaid     = principalNum > outstanding + 0.005;

  /** Editing principal or interest directly keeps Amount Paid equal to fee + interest + principal. */
  function syncAmount(principal: number, interest: number, fee = feeNum) {
    setAmtInput((Math.round((fee + interest + principal) * 100) / 100).toFixed(2));
  }

  function handlePrincipalChange(val: string) {
    setPrincipal(val);
    syncAmount(parseFloat(val) || 0, interestNum);
  }

  function handleInterestChange(val: string) {
    setInterest(val);
    syncAmount(principalNum, parseFloat(val) || 0);
  }

  function setPrincipalTo(amount: number) {
    setPrincipal((Math.round(amount * 100) / 100).toFixed(2));
    syncAmount(amount, interestNum);
  }

  function handleAmountChange(val: string) {
    setAmtInput(val);
    splitAmount(val, interestDue);
  }

  function handleLateFeeChange(val: string) {
    setLateFee(val);
    splitAmount(amtInput, interestDue, feeFor(payDate, chargeLateFee, val));
  }

  function handleChargeChange(charge: boolean) {
    setChargeLateFee(charge);
    splitAmount(amtInput, interestDue, feeFor(payDate, charge, lateFeeInput));
  }

  function handleDateChange(val: string) {
    setPayDate(val);
    const fee = feeFor(val, chargeLateFee, lateFeeInput);
    // Follow the payment date unless the user picked a month themselves
    if (multiMonth) { splitAmount(amtInput, sumDue(selectedMonths, val), fee); return; }
    const month = monthTouched ? interestMonth : defaultInterestMonth(val, loan, payments);
    setInterestMonth(month);
    splitAmount(amtInput, dueFor(month, val), fee);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!formRef.current) return;
    setFormError('');
    const fd = new FormData(formRef.current);
    fd.set('loan_id', String(loan.id));
    if (principalNum < 0 || interestNum < 0) { setFormError('Principal and interest cannot be negative.'); return; }
    if (overpaid) { setFormError(`Principal (${currency(principalNum)}) is more than the outstanding balance of ${currency(outstanding)}.`); return; }
    const amountNum = parseFloat(amtInput) || 0;
    if (Math.abs(amountNum - (feeNum + interestNum + principalNum)) > 0.01) {
      setFormError(`Amount paid (${currency(amountNum)}) must equal late fee + interest + principal (${currency(feeNum + interestNum + principalNum)}).`);
      return;
    }
    fd.set('late_fee', feeNum.toFixed(2));
    if (multiMonth) {
      // Spread the interest across the months oldest-first; anything beyond the total due stays on the last month
      let left = Math.round((parseFloat(interestInput) || 0) * 100) / 100;
      const split = selectedMonths.map((m, i) => {
        const take = i === selectedMonths.length - 1 ? left : Math.min(left, Math.round(dueFor(m, payDate) * 100) / 100);
        left = Math.round((left - take) * 100) / 100;
        return { month: m, interest: take };
      });
      fd.set('interest_month', selectedMonths[0]);
      fd.set('interest_split', JSON.stringify(split));
    }
    startTransition(async () => {
      const res = await addPayment(fd);
      if (res.ok) { setShowAdd(false); showResult(res, ''); router.refresh(); }
      else setFormError(res.error ?? 'Failed to record payment.');
    });
  }

  const canEditBorrower = can('loan.edit_borrower');
  const canEditTerms    = can('loan.edit_terms');

  function removePayment(p: Payment) {
    if (!confirm(needsApproval('payment.delete')
      ? 'Request reversal of this payment? An approver must confirm it.'
      : 'Delete this payment record?')) return;
    let reason: string | undefined;
    if (needsApproval('payment.delete')) {
      const r = window.prompt('Reason for reversing this payment (sent to an approver):');
      if (r === null) return;
      reason = r;
    }
    startTransition(async () => {
      const res = await deletePayment(p.id, loan.id, reason);
      showResult(res, 'Failed to delete payment.');
      router.refresh();
    });
  }

  // Multi-select delete: only payments visible under the current year filter count as selected
  const canDelete        = can('payment.delete');
  const selectedPayments = filteredPayments.filter(p => selected.has(p.id));
  const allSelected      = filteredPayments.length > 0 && selectedPayments.length === filteredPayments.length;

  function toggleSelected(id: number) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(filteredPayments.map(p => p.id)));
  }

  function removeSelected() {
    const n = selectedPayments.length;
    if (n === 0) return;
    const total = currency(selectedPayments.reduce((t, p) => t + p.amount_paid, 0));
    const label = `${n} payment${n !== 1 ? 's' : ''} (${total})`;
    if (!confirm(needsApproval('payment.delete')
      ? `Request reversal of ${label}? An approver must confirm it.`
      : `Delete ${label}? This cannot be undone.`)) return;
    let reason: string | undefined;
    if (needsApproval('payment.delete')) {
      const r = window.prompt('Reason for reversing these payments (sent to an approver):');
      if (r === null) return;
      reason = r;
    }
    startTransition(async () => {
      const res = await deletePayments(selectedPayments.map(p => p.id), loan.id, reason);
      showResult(res, 'Failed to delete payments.');
      if (res.ok) setSelected(new Set());
      router.refresh();
    });
  }

  const owedToday    = interestOwed(today, loan, payments);
  const accruingNow  = owedToday?.accruing?.due ?? 0;
  const metrics = [
    { label: 'Principal balance', value: currency(outstanding), sub: `${pct(paidPct)} repaid` },
    { label: 'Interest due now', value: currency(owedToday?.totalDue ?? 0),
      sub: owedToday?.periods.length ? owedToday.periods.map(p => shortMonth(monthKey(p.periodStart))).join(' + ') : 'Nothing past due' },
    { label: 'Accruing this month', value: currency(accruingNow), sub: owedToday?.accruing ? `${owedToday.accruing.days} days so far` : '—' },
    { label: 'Rate', value: `${loan.interest_rate}%`, sub: 'Actual/365' },
    { label: 'Matures', value: loan.maturity_date || '—', sub: `${loan.loan_term}-month term` },
  ];

  return (
    <div>
      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 py-7 space-y-5">

        <nav aria-label="Breadcrumb" className="text-[13px] text-slate-600">
          <Link href="/" className="text-[#1D4ED8] hover:text-[#1E3A8A]">Portfolio</Link>
          <span aria-hidden="true" className="mx-1.5">/</span>
          <span className="font-semibold text-slate-900 font-mono">{loan.loan_number}</span>
        </nav>

        {/* ── Loan header ── */}
        <header className="bg-white border border-slate-200 rounded-[14px] px-6 py-5 flex flex-wrap gap-5 justify-between items-start">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-[28px] font-bold text-slate-900 leading-tight">{loan.first_name} {loan.last_name}</h1>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold ${sc.bg} ${sc.text}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                {sc.label}
              </span>
              {(owedToday?.totalDue ?? 0) > 0 && (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-orange-100 text-orange-800">
                  {owedToday!.periods.length} month{owedToday!.periods.length !== 1 ? 's' : ''} interest unpaid
                </span>
              )}
            </div>
            <p className="text-sm text-slate-600">
              <span className="font-mono">{loan.loan_number}</span>
              {' · '}{loan.loan_type || 'Loan'}
              {loan.property_address ? ` · ${[loan.property_address, loan.property_city, loan.property_state].filter(Boolean).join(', ')}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {(canEditBorrower || canEditTerms) && (
              <button type="button" onClick={() => { setEditTab(canEditBorrower ? 'borrower' : 'loan'); setEditError(''); setShowEdit(true); }}
                className="h-11 px-4 rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors">
                Edit
              </button>
            )}
            {mode('loan.delete') === 'allow' && (
              <button type="button" disabled={isPending}
                onClick={() => {
                  if (!confirm('Delete this loan record? This cannot be undone.')) return;
                  startTransition(async () => {
                    const res = await deleteLoan(loan.id);
                    if (res.ok) router.push('/');
                    else showResult(res, 'Failed to delete loan.');
                  });
                }}
                className="h-11 px-4 rounded-[10px] border border-red-200 bg-white text-red-700 text-sm font-semibold hover:bg-red-50 transition-colors disabled:opacity-50">
                Delete
              </button>
            )}
            {can('payment.record') && (
              <button type="button" onClick={openAddPayment}
                className="h-11 px-5 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors">
                Record payment
              </button>
            )}
          </div>
        </header>

        {banner && (
          <div role="status" className={`flex items-start justify-between gap-3 rounded-xl px-4 py-3 text-sm font-medium border ${
            banner.kind === 'error' ? 'bg-red-50 border-red-200 text-red-700'
              : banner.kind === 'pending' ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}>
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss" className="shrink-0 text-current opacity-60 hover:opacity-100">✕</button>
          </div>
        )}

        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
          {metrics.map(m => (
            <div key={m.label} className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-slate-600">{m.label}</p>
              <p className="mt-1.5 font-display text-[22px] font-bold text-slate-900">{m.value}</p>
              <p className="mt-1 text-xs text-slate-500">{m.sub}</p>
            </div>
          ))}
        </div>

        {/* ── Loan Detail Card ── */}
        <div className="bg-white rounded-[14px] border border-slate-200 overflow-hidden">
          <button type="button" onClick={() => setShowDetails(v => !v)} aria-expanded={showDetails} aria-controls="loan-details"
            className="w-full flex items-center justify-between gap-3 px-6 py-4 text-left hover:bg-slate-50 transition-colors">
            <span>
              <span className="block text-sm font-bold text-slate-900">Borrower, property &amp; loan details</span>
              {!showDetails && <span className="block text-xs text-slate-500 mt-0.5">Hidden · contact details, SSN, property and loan terms</span>}
            </span>
            <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] shrink-0">
              {showDetails ? 'Hide' : 'Show'}
              <svg className={`w-3.5 h-3.5 transition-transform ${showDetails ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
              </svg>
            </span>
          </button>

          {/* detail sections */}
          {showDetails && (
          <div id="loan-details" className="p-6 space-y-6 border-t border-slate-100">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">

              {/* Borrower Information */}
              <div>
                <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em] mb-3">Borrower Information</p>
                <div className="space-y-3">
                  <DR label="Borrower"      value={`${loan.first_name} ${loan.last_name}`} />
                  <DR label="Co-Borrower"   value={loan.coborrower_first_name ? `${loan.coborrower_first_name} ${loan.coborrower_last_name ?? ''}`.trim() : '—'} />
                  <DR label="Email"         value={loan.email} />
                  <DR label="Phone"         value={loan.phone} />
                  <DR label="Date of Birth" value={loan.dob} />
                  <DR label="SSN"           value={loan.ssn ? `***-**-${loan.ssn.slice(-4)}` : '—'} />
                  <DR label="Address"       value={[loan.borrower_address, loan.borrower_city, loan.borrower_state, loan.borrower_zip].filter(Boolean).join(', ')} />
                </div>
              </div>

              {/* Property Details */}
              <div>
                <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em] mb-3">Property Details</p>
                <div className="space-y-3">
                  <DR label="Address"    value={[loan.property_address, loan.property_city, loan.property_state, loan.property_zip].filter(Boolean).join(', ')} />
                  <DR label="Type"       value={loan.property_type} />
                  <DR label="Est. Value" value={currencyCompact(loan.estimated_value)} />
                  <DR label="Year Built" value={loan.year_built?.toString() ?? '—'} />
                  <DR label="Sq Footage" value={loan.square_footage ? loan.square_footage.toLocaleString() + ' sq ft' : '—'} />
                </div>
              </div>

              {/* Loan Details */}
              <div>
                <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em] mb-3">Loan Details</p>
                <div className="space-y-3">
                  <DR label="Loan Amount"      value={currencyCompact(loan.loan_amount)} />
                  <DR label="Wired Amount"     value={loan.wired_amount ? currencyCompact(loan.wired_amount) : '—'} />
                  <DR label="Interest Rate"    value={loan.interest_rate + '%'} />
                  <DR label="LTV"              value={ltv(loan.loan_amount, loan.estimated_value)} />
                  <DR label="Term"             value={loan.loan_term + ' months'} />
                  <DR label="Loan Type"        value={loan.loan_type} />
                  <DR label="Origination"      value={loan.origination_date || '—'} />
                  <DR label="Maturity"         value={loan.maturity_date || '—'} />
                  <DR label="Suggested Monthly" value={currencyCompact(suggestedMonthly)} />
                  {loan.notes && <DR label="Notes" value={loan.notes} />}
                </div>
              </div>
            </div>

            {/* Status update */}
            {can('loan.status') && (
            <div className="pt-4 border-t border-slate-100">
              <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em] mb-3">Update Status</p>
              <div className="flex flex-wrap gap-2">
                {STATUSES.map(s => {
                  const c = STATUS_CONFIG[s];
                  const active = loan.status === s;
                  return (
                    <button key={s} disabled={isPending}
                      onClick={() => {
                        let reason: string | undefined;
                        if (needsApproval('loan.status') && s !== loan.status) {
                          const r = window.prompt(`Reason for changing status to ${c.label} (sent to an approver):`);
                          if (r === null) return;
                          reason = r;
                        }
                        startTransition(async () => {
                          const res = await updateLoanStatus(loan.id, s, reason);
                          showResult(res, 'Failed to update status.');
                          router.refresh();
                        });
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all duration-150 disabled:opacity-50 ${
                        active
                          ? `${c.bg} ${c.text} border-transparent ring-1 ring-current`
                          : 'border-slate-200 text-slate-500 hover:border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${active ? c.dot : 'bg-slate-300'}`} />
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
            )}
          </div>
          )}
        </div>

        {/* ── KPI row ── */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <LedgerKPI label="Outstanding Balance" value={currency(outstanding)}   color="border-l-indigo-500" sub={`${pct(paidPct)} paid off`} />
          <LedgerKPI label="Total Paid"          value={currency(totalPaid)}     color="border-l-emerald-500" sub={`${payments.length} payment${payments.length !== 1 ? 's' : ''}`} />
          <LedgerKPI label="Interest Paid"       value={currency(totalInterest)} color="border-l-amber-500" sub="lifetime" />
          <LedgerKPI label="Late Fees"           value={currency(totalLateFees)} color="border-l-red-400" sub="total charged" />
        </div>

        {/* ── Progress bar ── */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5">
          <div className="flex justify-between items-center mb-2">
            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Payoff Progress</span>
            <span className="text-xs font-bold text-indigo-600">{pct(paidPct)}</span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, paidPct)}%` }}
            />
          </div>
          <div className="flex justify-between mt-1.5 text-[11px] text-slate-400 font-medium">
            <span>{currency(totalPrincipal)} principal paid</span>
            <span>{currency(outstanding)} remaining</span>
          </div>
        </div>

        {/* ── Payment table ── */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Payment History</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {yearFilter === 'all'
                  ? `${payments.length} recorded payment${payments.length !== 1 ? 's' : ''}`
                  : `${filteredPayments.length} of ${payments.length} payment${payments.length !== 1 ? 's' : ''} · ${yearFilter}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {years.length > 0 && (
                <select
                  value={yearFilter}
                  onChange={e => setYearFilter(e.target.value)}
                  className="border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-600 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all"
                >
                  <option value="all">All Years</option>
                  {years.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              )}
              {can('payment.record') && (
                <button
                  onClick={openAddPayment}
                  className="flex items-center gap-1.5 bg-[#1D4ED8] hover:bg-[#1E3A8A] active:scale-95 transition-all text-white text-xs font-bold px-4 py-2 rounded-xl shadow-sm"
                >
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                  </svg>
                  Record Payment
                </button>
              )}
            </div>
          </div>

          {canDelete && selectedPayments.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 bg-red-50/60 border-b border-red-100">
              <p className="text-xs font-semibold text-slate-700">
                {selectedPayments.length} selected · {currency(selectedPayments.reduce((t, p) => t + p.amount_paid, 0))}
              </p>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setSelected(new Set())} disabled={isPending}
                  className="text-xs font-semibold text-slate-600 hover:text-slate-900 px-3 py-2 rounded-xl disabled:opacity-50">
                  Clear
                </button>
                <button type="button" onClick={removeSelected} disabled={isPending}
                  className="text-xs font-bold text-white bg-red-600 hover:bg-red-700 px-4 py-2 rounded-xl shadow-sm disabled:opacity-50">
                  {needsApproval('payment.delete') ? 'Request deletion' : 'Delete selected'}
                </button>
              </div>
            </div>
          )}

          {/* Mobile payment cards */}
          <div className="sm:hidden">
            {payments.length === 0 ? (
              <div className="py-16 flex flex-col items-center gap-3 text-slate-400 px-4">
                <svg className="w-10 h-10 text-slate-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                    d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
                <p className="text-sm text-center">No payments recorded yet.</p>
              </div>
            ) : filteredPayments.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-400">No payments in {yearFilter}.</div>
            ) : (
              <>
                {canDelete && (
                  <label className="flex items-center gap-2 px-4 py-2.5 border-b border-slate-100 text-xs font-semibold text-slate-600">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} className="w-4 h-4 accent-[#1D4ED8]" />
                    Select all
                  </label>
                )}
                <div className="divide-y divide-slate-50">
                  {sortedPayments.map(p => (
                    <div key={p.id} className={`px-4 py-4 ${selected.has(p.id) ? 'bg-indigo-50/50' : ''}`}>
                      <div className="flex items-start justify-between gap-3">
                        {canDelete && (
                          <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSelected(p.id)}
                            aria-label={`Select payment of ${p.payment_date}`} className="w-4 h-4 mt-1 shrink-0 accent-[#1D4ED8]" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-[11px] font-bold text-slate-400">#{paymentNo.get(p.id)}</span>
                            <span className="text-sm font-semibold text-slate-700">{p.payment_date}</span>
                          </div>
                          <p className="text-lg font-black text-slate-900">{currency(p.amount_paid)}</p>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1.5 text-xs">
                            <span className="text-slate-500">Principal <span className="font-bold text-emerald-700">{currency(p.principal_amount)}</span></span>
                            <span className="text-slate-500">Interest <span className="font-bold text-amber-700">{currency(p.interest_amount)}</span>{p.interest_month && <span className="text-slate-400"> for {shortMonth(p.interest_month)}</span>}</span>
                            {p.late_fee > 0 && <span className="text-slate-500">Late fee <span className="font-bold text-red-500">{currency(p.late_fee)}</span></span>}
                          </div>
                          <p className="text-xs font-semibold text-indigo-700 mt-1">Balance: {currency(p.balance_after)}</p>
                          {p.notes && <p className="text-xs text-slate-400 mt-1">{p.notes}</p>}
                        </div>
                        <div className="flex flex-col items-end gap-2 shrink-0">
                          {can('payment.edit') && (
                            <button disabled={isPending}
                              onClick={() => { setFormError(''); setEditingPayment(p); }}
                              className="text-xs font-semibold text-indigo-500 hover:text-indigo-700 disabled:opacity-50">
                              Edit
                            </button>
                          )}
                          {can('payment.delete') && (
                            <button disabled={isPending}
                              onClick={() => removePayment(p)}
                              className="text-xs font-semibold text-slate-500 hover:text-red-500 disabled:opacity-50">
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="px-4 py-3 bg-slate-50/60 border-t border-slate-100">
                  <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">{yearFilter === 'all' ? 'Totals' : `${yearFilter} Totals`}</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
                    <span className="text-slate-500">Paid <span className="font-black text-slate-900">{currency(filteredPaid)}</span></span>
                    <span className="text-slate-500">Principal <span className="font-black text-emerald-700">{currency(filteredPrincipal)}</span></span>
                    <span className="text-slate-500">Interest <span className="font-black text-amber-700">{currency(filteredInterest)}</span></span>
                    {filteredLateFees > 0 && <span className="text-slate-500">Late fees <span className="font-black text-red-500">{currency(filteredLateFees)}</span></span>}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-100">
                  {canDelete && (
                    <th scope="col" className="pl-5 py-3.5 w-8">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={filteredPayments.length === 0}
                        aria-label="Select all payments" className="w-4 h-4 accent-[#1D4ED8]" />
                    </th>
                  )}
                  {PAY_COLUMNS.map(c => (
                    <SortableHeader key={c.key} label={c.label} sortKey={c.key} activeKey={sortKey} dir={sortDir}
                      onSort={toggleSort} className="px-4 py-3.5 text-xs" />
                  ))}
                  <th scope="col" className="px-4 py-3.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={canDelete ? 11 : 10} className="py-20 text-center">
                      <div className="flex flex-col items-center gap-3 text-slate-400">
                        <svg className="w-10 h-10 text-slate-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1}
                            d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                        </svg>
                        <p className="text-sm">No payments recorded yet. Click &ldquo;Record payment&rdquo; to add one.</p>
                      </div>
                    </td>
                  </tr>
                ) : filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={canDelete ? 11 : 10} className="py-16 text-center">
                      <p className="text-sm text-slate-400">No payments in {yearFilter}.</p>
                    </td>
                  </tr>
                ) : sortedPayments.map((p, idx) => (
                  <tr key={p.id} className={`group transition-colors hover:bg-indigo-50/40 ${selected.has(p.id) ? 'bg-indigo-50/50' : ''} ${idx < sortedPayments.length - 1 ? 'border-b border-slate-50' : ''}`}>
                    {canDelete && (
                      <td className="pl-5 py-4">
                        <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggleSelected(p.id)}
                          aria-label={`Select payment of ${p.payment_date}`} className="w-4 h-4 accent-[#1D4ED8]" />
                      </td>
                    )}
                    <td className="px-4 py-4 text-xs font-bold text-slate-400">{paymentNo.get(p.id)}</td>
                    <td className="px-4 py-4 text-slate-700 font-semibold whitespace-nowrap">{p.payment_date}</td>
                    <td className="px-4 py-4 font-bold text-slate-900 whitespace-nowrap">{currency(p.amount_paid)}</td>
                    <td className="px-4 py-4 text-emerald-700 font-semibold whitespace-nowrap">{currency(p.principal_amount)}</td>
                    <td className="px-4 py-4 text-amber-700 font-semibold whitespace-nowrap">{currency(p.interest_amount)}</td>
                    <td className="px-4 py-4 text-slate-600 text-xs font-semibold whitespace-nowrap">{p.interest_month ? shortMonth(p.interest_month) : <span className="text-slate-300">—</span>}</td>
                    <td className="px-4 py-4 text-red-500 font-semibold whitespace-nowrap">{p.late_fee > 0 ? currency(p.late_fee) : <span className="text-slate-300">—</span>}</td>
                    <td className="px-4 py-4 font-bold text-indigo-700 whitespace-nowrap">{currency(p.balance_after)}</td>
                    <td className="px-4 py-4 text-slate-400 max-w-[280px] truncate text-xs">{p.notes || <span className="text-slate-200">—</span>}</td>
                    <td className="px-4 py-4 text-right">
                      <div className="flex items-center justify-end gap-3">
                        {can('payment.edit') && (
                          <button disabled={isPending}
                            onClick={() => { setFormError(''); setEditingPayment(p); }}
                            className="text-slate-500 hover:text-indigo-600 transition-colors text-xs font-semibold disabled:opacity-50">
                            Edit
                          </button>
                        )}
                        {can('payment.delete') && (
                          <button disabled={isPending}
                            onClick={() => removePayment(p)}
                            className="text-slate-500 hover:text-red-500 transition-colors text-xs font-semibold disabled:opacity-50">
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              {filteredPayments.length > 0 && (
                <tfoot className="border-t border-slate-100 bg-slate-50/60">
                  <tr>
                    <td colSpan={canDelete ? 3 : 2} className="px-5 py-3 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      {yearFilter === 'all' ? 'Totals' : `${yearFilter} Totals`}
                    </td>
                    <td className="px-5 py-3 font-black text-slate-900 text-sm">{currency(filteredPaid)}</td>
                    <td className="px-5 py-3 font-black text-emerald-700 text-sm">{currency(filteredPrincipal)}</td>
                    <td className="px-5 py-3 font-black text-amber-700 text-sm">{currency(filteredInterest)}</td>
                    <td />
                    <td className="px-5 py-3 font-black text-red-500 text-sm">{filteredLateFees > 0 ? currency(filteredLateFees) : <span className="text-slate-300">—</span>}</td>
                    <td colSpan={3} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
        <AuditTrail entries={audit} />
      </main>

      {/* ── Edit Loan/Borrower Modal ── */}
      {showEdit && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onMouseDown={e => { if (e.target === e.currentTarget) setShowEdit(false); }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl flex flex-col max-h-[92vh] ring-1 ring-black/5">
            <div className="px-6 py-5 border-b border-slate-100 flex items-center justify-between shrink-0">
              <div>
                <h2 className="text-base font-bold text-slate-900">Edit Record</h2>
                <p className="text-xs text-slate-400 mt-0.5">{loan.first_name} {loan.last_name} · {loan.loan_number}</p>
              </div>
              <button
                onClick={() => setShowEdit(false)}
                className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors text-lg"
              >✕</button>
            </div>

            <div className="px-6 pt-4 flex gap-1 shrink-0">
              {(['borrower', 'loan'] as const).filter(tab => tab === 'borrower' ? canEditBorrower : canEditTerms).map(tab => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => { setEditTab(tab); setEditError(''); }}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition-colors ${
                    editTab === tab ? 'bg-indigo-600 text-white' : 'text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  {tab === 'borrower' ? 'Borrower Details' : 'Loan Details'}
                </button>
              ))}
            </div>

            <form
              key={loan.id + '-' + editTab}
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                setEditError('');
                startTransition(async () => {
                  const res = editTab === 'borrower'
                    ? await updateBorrower(loan.borrower_id, fd)
                    : await updateLoan(loan.id, fd);
                  if (res.ok) { setShowEdit(false); showResult(res, ''); router.refresh(); }
                  else setEditError(res.error ?? 'Failed to save.');
                });
              }}
              className="flex flex-col flex-1 overflow-hidden"
            >
              <div className="overflow-y-auto flex-1 px-6 py-5 space-y-4">
                {editTab === 'borrower' ? (
                  <>
                    <FormSection>Personal Information</FormSection>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="First Name" name="first_name" required defaultValue={loan.first_name} />
                      <Field label="Last Name"  name="last_name"  required defaultValue={loan.last_name} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Email" name="email" type="email" defaultValue={loan.email} />
                      <Field label="Phone" name="phone" type="tel"   defaultValue={loan.phone} />
                    </div>
                    <FormSection>Address</FormSection>
                    <Field label="Street Address" name="borrower_address" defaultValue={loan.borrower_address} />
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      <Field label="City"  name="borrower_city"  defaultValue={loan.borrower_city} />
                      <Field label="State" name="borrower_state" defaultValue={loan.borrower_state} />
                      <Field label="ZIP"   name="borrower_zip"   defaultValue={loan.borrower_zip} />
                    </div>
                    <FormSection>Co-Borrower (optional)</FormSection>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Co-Borrower First Name" name="coborrower_first_name" defaultValue={loan.coborrower_first_name ?? ''} />
                      <Field label="Co-Borrower Last Name"  name="coborrower_last_name"  defaultValue={loan.coborrower_last_name ?? ''} />
                    </div>
                    <FormSection>Identity</FormSection>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Date of Birth" name="dob" type="date" defaultValue={loan.dob} />
                      <Field label="SSN" name="ssn" placeholder="XXX-XX-XXXX" defaultValue={loan.ssn ?? ''} />
                    </div>
                  </>
                ) : (
                  <>
                    <FormSection>Loan Terms</FormSection>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Loan Amount ($)"   name="loan_amount"   type="number" required defaultValue={loan.loan_amount?.toString()} />
                      <Field label="Wired Amount ($)"  name="wired_amount"  type="number" defaultValue={loan.wired_amount?.toString()} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Interest Rate (%)" name="interest_rate" type="number" required defaultValue={loan.interest_rate?.toString()} step="0.01" />
                      <Field label="Term (months)"     name="loan_term"     type="number" required defaultValue={loan.loan_term?.toString()} />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <SelectField label="Loan Type" name="loan_type" options={LOAN_TYPES} defaultValue={loan.loan_type} />
                    </div>
                    <FormSection>Timeline</FormSection>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="Origination Date" name="origination_date" type="date" defaultValue={loan.origination_date ?? ''} />
                      <Field label="Maturity Date"    name="maturity_date"    type="date" defaultValue={loan.maturity_date ?? ''} />
                    </div>
                    <FormSection>Status & Notes</FormSection>
                    <SelectField label="Status" name="status" options={STATUSES.map(s => STATUS_CONFIG[s].label)} values={[...STATUSES]} defaultValue={loan.status} />
                    <div>
                      <label className="block text-xs font-bold text-slate-500 mb-1.5">Notes</label>
                      <textarea
                        name="notes" rows={3}
                        defaultValue={loan.notes ?? ''}
                        placeholder="Optional loan notes…"
                        className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent resize-none transition shadow-sm"
                      />
                    </div>
                    {needsApproval('loan.edit_terms') && (
                      <ApprovalReason notice="Changes to loan terms will be sent for approval before they take effect." />
                    )}
                  </>
                )}
                {editError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-red-500 text-xs">{editError}</div>
                )}
              </div>
              <div className="flex justify-between items-center px-6 py-4 border-t border-slate-100 bg-slate-50/50 rounded-b-2xl shrink-0">
                <button type="button" onClick={() => setShowEdit(false)} className="text-sm text-slate-500 hover:text-slate-800 font-semibold transition-colors">
                  Cancel
                </button>
                <button type="submit" disabled={isPending}
                  className="bg-indigo-600 hover:bg-indigo-500 active:scale-95 transition-all text-white text-sm font-bold px-5 py-2.5 rounded-xl shadow-sm disabled:opacity-50 disabled:cursor-not-allowed">
                  {isPending ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Edit Payment Modal ── */}
      {editingPayment && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onMouseDown={e => { if (e.target === e.currentTarget) setEditingPayment(null); }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg ring-1 ring-black/5">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">Edit Payment</h2>
                <p className="text-xs text-slate-400 mt-0.5">{loan.loan_number} · {editingPayment.payment_date}</p>
              </div>
              <button onClick={() => setEditingPayment(null)} className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors text-lg">✕</button>
            </div>
            <form
              key={editingPayment.id}
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                fd.set('loan_id', String(loan.id));
                setFormError('');
                startTransition(async () => {
                  const res = await updatePayment(editingPayment.id, fd);
                  if (res.ok) { setEditingPayment(null); showResult(res, ''); router.refresh(); }
                  else setFormError(res.error ?? 'Failed to update payment.');
                });
              }}
              className="p-6 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Payment Date <span className="text-red-400">*</span></label>
                  <input type="date" name="payment_date" required defaultValue={editingPayment.payment_date}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Amount Paid ($) <span className="text-red-400">*</span></label>
                  <input type="number" name="amount_paid" required step="0.01" defaultValue={editingPayment.amount_paid.toFixed(2)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Interest For (month){multiMonth && <span className="ml-1 text-amber-700">+ {extraMonths.map(shortMonth).join(", ")}</span>}</label>
                <input type="month" name="interest_month" defaultValue={editingPayment.interest_month ?? ''}
                  className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
              </div>
              <div className="grid grid-cols-3 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Principal ($)</label>
                  <input type="number" name="principal_amount" step="0.01" defaultValue={editingPayment.principal_amount.toFixed(2)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Interest ($)</label>
                  <input type="number" name="interest_amount" step="0.01" defaultValue={editingPayment.interest_amount.toFixed(2)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Late Fee ($)</label>
                  <input type="number" name="late_fee" step="0.01" defaultValue={editingPayment.late_fee.toFixed(2)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Notes</label>
                <input type="text" name="notes" defaultValue={editingPayment.notes ?? ''} placeholder="e.g. Check #1234, wire transfer…"
                  className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
              </div>
              {needsApproval('payment.edit') && (
                <ApprovalReason notice="Changes to a recorded payment will be sent for approval before they take effect." />
              )}
              {formError && <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-red-500 text-xs">{formError}</div>}
              <div className="flex justify-between items-center pt-1">
                <button type="button" onClick={() => setEditingPayment(null)} className="text-sm text-slate-500 hover:text-slate-800 font-semibold transition-colors">Cancel</button>
                <button type="submit" disabled={isPending}
                  className="bg-indigo-600 hover:bg-indigo-500 active:scale-95 transition-all text-white text-sm font-bold px-5 py-2.5 rounded-xl shadow-sm disabled:opacity-50">
                  {isPending ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Add Payment Modal ── */}
      {showAdd && (
        <div
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onMouseDown={e => { if (e.target === e.currentTarget) setShowAdd(false); }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg ring-1 ring-black/5">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">Record Payment</h2>
                <p className="text-xs text-slate-400 mt-0.5">{loan.loan_number} · {loan.first_name} {loan.last_name}</p>
              </div>
              <button onClick={() => setShowAdd(false)} className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors text-lg">✕</button>
            </div>
            <form ref={formRef} onSubmit={handleSubmit} className="p-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Payment Date <span className="text-red-400">*</span></label>
                  <input type="date" name="payment_date" required
                    value={payDate} onChange={e => handleDateChange(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Amount Paid ($) <span className="text-red-400">*</span></label>
                  <input type="number" name="amount_paid" required placeholder={suggestedAmount.toFixed(2)} step="0.01"
                    value={amtInput}
                    onChange={e => handleAmountChange(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
              </div>
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-100">
                <svg className="w-3.5 h-3.5 text-indigo-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p className="text-[11px] text-indigo-600">
                  {isInterestOnly ? 'Interest-only loan — ' : ''}Suggested: <strong>{currency(suggestedAmount)}</strong> · Outstanding: <strong>{currency(outstanding)}</strong>
                  {isInterestOnly && <span className="ml-1 text-indigo-400">(anything above the interest pays down principal)</span>}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Interest For (month){multiMonth && <span className="ml-1 text-amber-700">+ {extraMonths.map(shortMonth).join(", ")}</span>}</label>
                  <input type="month" name="interest_month"
                    value={interestMonth} onChange={e => handleMonthChange(e.target.value)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Accrued Interest ($)</label>
                  <div className="w-full border border-amber-200 bg-amber-50/60 rounded-xl px-3.5 py-2.5 text-sm font-bold text-amber-900">
                    {multiMonth
                      ? currency(monthInfos.reduce((t, x) => t + (x.info?.accrued ?? 0), 0))
                      : monthInfo ? currency(monthInfo.accrued) : '—'}
                  </div>
                </div>
              </div>
              {monthInfo && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-3.5 py-2.5 space-y-1 text-xs">
                  {multiMonth ? (
                    <>
                      {monthInfos.map(({ month, info }) => (
                        <AccrualRow key={month}
                          label={`${shortMonth(month)}${info ? ` · ${info.days} days · accrued ${currency(info.accrued)}${info.paid > 0 ? ` − ${currency(info.paid)} recorded` : ''}` : ''}`}
                          value={currency(info?.due ?? 0)} />
                      ))}
                      <div className="flex items-center justify-between pt-1.5 mt-1 border-t border-amber-200">
                        <span className="font-bold text-amber-900">Interest due for {selectedMonths.length} months</span>
                        <span className="font-black text-amber-900">{currency(interestDue)}</span>
                      </div>
                      <p className="text-amber-800/70">Saved as {selectedMonths.length} payments, one per month, so each month shows as paid.</p>
                    </>
                  ) : monthInfo.notStarted ? (
                    <p className="text-amber-800/70">Loan had not originated in {monthLabel(interestMonth)} — no interest accrued.</p>
                  ) : (
                    <>
                      <AccrualRow
                        label={monthInfo.partial
                          ? `${shortDate(monthInfo.periodStart)} – ${shortDate(monthInfo.periodEnd)} (through payment date)`
                          : monthInfo.periodStart.getDate() === 1
                            ? monthLabel(interestMonth)
                            : `${shortDate(monthInfo.periodStart)} – ${shortDate(monthInfo.periodEnd)}`}
                        value={`${monthInfo.days} days`}
                      />
                      {monthInfo.segments.length > 1 ? monthInfo.segments.map(seg => (
                        <AccrualRow key={seg.from.getTime()}
                          label={`${shortDate(seg.from)} – ${shortDate(seg.to)} · ${seg.days} days on ${currency(seg.balance)}`}
                          value={currency(seg.balance * loan.interest_rate / 100 / 365 * seg.days)} />
                      )) : (
                        <>
                          <AccrualRow label="Principal balance" value={currency(monthInfo.balance)} />
                          <AccrualRow label={`Daily interest (${loan.interest_rate}% ÷ 365)`} value={currency(monthInfo.balance * loan.interest_rate / 100 / 365)} />
                        </>
                      )}
                      <AccrualRow label="Accrued interest" value={currency(monthInfo.accrued)} strong />
                      {monthInfo.paid > 0 && (
                        <AccrualRow label={`Already recorded for ${shortMonth(interestMonth)}`} value={`− ${currency(monthInfo.paid)}`} />
                      )}
                      <div className="flex items-center justify-between pt-1.5 mt-1 border-t border-amber-200">
                        <span className="font-bold text-amber-900">Interest due for {shortMonth(interestMonth)}</span>
                        <span className="font-black text-amber-900">{currency(interestDue)}</span>
                      </div>
                    </>
                  )}
                  {owed && owed.periods.length > 0 && (
                    <div className="pt-2 mt-1 border-t border-amber-200">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <p className="text-amber-800/70">
                          Unpaid months · {currency(owed.totalDue)} total past due · tap to select one or more
                        </p>
                        {owed.periods.length > 1 && (
                          <button type="button" onClick={() => setSelection(owed.periods.map(p => monthKey(p.periodStart)))}
                            className="shrink-0 text-[11px] font-bold text-amber-900 underline hover:text-amber-700">
                            Select all
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {owed.periods.map(p => {
                          const key = monthKey(p.periodStart);
                          return (
                            <button key={key} type="button" onClick={() => toggleMonth(key)} aria-pressed={selectedMonths.includes(key)}
                              className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                                selectedMonths.includes(key)
                                  ? 'bg-amber-600 text-white border-amber-600'
                                  : 'bg-white text-amber-800 border-amber-200 hover:border-amber-400'
                              }`}>
                              {shortMonth(key)} · {currency(p.due)}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="grid grid-cols-3 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Principal ($)</label>
                  <input type="number" name="principal_amount" step="0.01" placeholder="0.00"
                    value={principalInput} onChange={e => handlePrincipalChange(e.target.value)} min="0" max={outstanding.toFixed(2)}
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Interest ($)</label>
                  <input type="number" name="interest_amount" step="0.01" placeholder="0.00"
                    value={interestInput} onChange={e => handleInterestChange(e.target.value)} min="0"
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1.5">Late Fee ($)</label>
                  <input type="number" name="late_fee" step="0.01" min="0" placeholder="0.00"
                    value={isLate && chargeLateFee ? lateFeeInput : '0.00'} onChange={e => handleLateFeeChange(e.target.value)}
                    disabled={!isLate || !chargeLateFee}
                    className={`w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all ${
                      isLate && chargeLateFee ? 'text-slate-700' : 'bg-slate-50 text-slate-400'
                    }`} />
                  {isLate ? (
                    <label className="mt-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 cursor-pointer select-none">
                      <input type="checkbox" checked={chargeLateFee}
                        onChange={e => handleChargeChange(e.target.checked)}
                        className="accent-indigo-600" />
                      Charge late fee (paid after the {LATE_AFTER_DAY}th)
                    </label>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-slate-400">Paid by the {LATE_AFTER_DAY}th — no late fee</p>
                  )}
                </div>
              </div>
              <div className={`rounded-xl border px-3.5 py-2.5 text-xs space-y-1.5 ${overpaid ? 'border-red-200 bg-red-50' : 'border-emerald-200 bg-emerald-50/60'}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-emerald-900">Principal payment</span>
                  <div className="flex items-center gap-1.5">
                    {outstanding > 0 && (
                      <button type="button" onClick={() => setPrincipalTo(outstanding)}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold border border-emerald-300 bg-white text-emerald-800 hover:border-emerald-500">
                        Pay off {currency(outstanding)}
                      </button>
                    )}
                    {principalNum > 0 && (
                      <button type="button" onClick={() => setPrincipalTo(0)}
                        className="px-2 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 bg-white text-slate-600 hover:border-slate-400">
                        No principal
                      </button>
                    )}
                  </div>
                </div>
                <AccrualRow label="Balance before" value={currency(outstanding)} />
                <AccrualRow label="Principal paid" value={`− ${currency(principalNum)}`} />
                <div className="flex items-center justify-between pt-1.5 border-t border-emerald-200">
                  <span className="font-bold text-emerald-900">Balance after this payment</span>
                  <span className={`font-black ${overpaid ? 'text-red-600' : 'text-emerald-900'}`}>{currency(Math.max(0, balanceAfter))}</span>
                </div>
                {overpaid
                  ? <p className="text-red-600 font-semibold">Principal is more than the outstanding balance.</p>
                  : principalNum > 0 && <p className="text-emerald-800/70">Interest accrues on the lower balance from {payDate || 'the payment date'} on.{balanceAfter <= 0 ? ' This pays the loan off.' : ''}</p>}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1.5">Notes</label>
                <input type="text" name="notes" placeholder="e.g. Check #1234, wire transfer…"
                  className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all" />
              </div>
              {needsApproval('payment.record') && (
                <ApprovalReason notice="This payment will be sent for approval before it is posted." />
              )}
              {formError && <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-red-500 text-xs">{formError}</div>}
              <div className="flex justify-between items-center pt-1">
                <button type="button" onClick={() => setShowAdd(false)} className="text-sm text-slate-500 hover:text-slate-800 font-semibold transition-colors">Cancel</button>
                <button type="submit" disabled={isPending}
                  className="bg-indigo-600 hover:bg-indigo-500 active:scale-95 transition-all text-white text-sm font-bold px-5 py-2.5 rounded-xl shadow-sm disabled:opacity-50">
                  {isPending ? 'Saving…' : 'Save Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

/** Amber notice plus the optional "reason for approval" field (submitted as approval_reason). */
function ApprovalReason({ notice }: { notice: string }) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 space-y-2">
      <p className="text-xs font-semibold text-amber-900">{notice}</p>
      <label className="block">
        <span className="block text-xs font-bold text-amber-900 mb-1">Reason for approval</span>
        <textarea name="approval_reason" rows={2} placeholder="Explain why, for the approver"
          className="w-full border border-amber-200 bg-white rounded-lg px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none" />
      </label>
    </div>
  );
}

function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  return (
    <section aria-labelledby="audit-h" className="bg-white rounded-[14px] border border-slate-200">
      <div className="px-6 py-4 border-b border-slate-100">
        <h2 id="audit-h" className="text-sm font-bold text-slate-900">Audit trail</h2>
        <p className="text-xs text-slate-500 mt-0.5">Every change to this loan, who made it, and who approved it</p>
      </div>
      {entries.length === 0 ? (
        <p className="px-6 py-6 text-sm text-slate-500">No recorded changes yet.</p>
      ) : (
        <ol className="divide-y divide-slate-100">
          {entries.map(e => (
            <li key={e.id} className="px-6 py-3">
              <p className="text-sm text-slate-900">{e.summary}</p>
              <p className="mt-0.5 text-xs text-slate-500">
                {[e.actor_name, e.actor_role, new Date(e.at).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })].filter(Boolean).join(' · ')}
              </p>
              {!!e.details?.changes?.length && (
                <ul className="mt-1.5 space-y-0.5">
                  {e.details.changes.map((c, i) => (
                    <li key={i} className="text-xs text-slate-600">
                      <span className="font-semibold">{c.field}:</span> <span className="line-through text-slate-400">{c.before}</span> → <span className="text-slate-900">{c.after}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function DR({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.08em]">{label}</p>
      <p className="text-sm font-semibold text-slate-700 mt-0.5 break-words">{value || '—'}</p>
    </div>
  );
}

function AccrualRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-amber-800/70">{label}</span>
      <span className={strong ? 'font-bold text-amber-900' : 'font-semibold text-amber-900/80'}>{value}</span>
    </div>
  );
}

function FormSection({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 pt-1">
      <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em] whitespace-nowrap">{children}</span>
      <div className="flex-1 h-px bg-slate-100" />
    </div>
  );
}

function Field({ label, name, type = 'text', required = false, placeholder = '', step, defaultValue }: {
  label: string; name: string; type?: string; required?: boolean; placeholder?: string; step?: string; defaultValue?: string;
}) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-500 mb-1.5">
        {label}{required && <span className="text-red-400 ml-0.5">*</span>}
      </label>
      <input
        type={type} name={name} required={required} placeholder={placeholder} step={step} defaultValue={defaultValue}
        className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 placeholder:text-slate-400 shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all"
      />
    </div>
  );
}

function SelectField({ label, name, options, values, defaultValue }: {
  label: string; name: string; options: string[]; values?: string[]; defaultValue?: string;
}) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-500 mb-1.5">{label}</label>
      <select
        name={name}
        defaultValue={defaultValue}
        className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 bg-white shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-all"
      >
        {options.map((opt, i) => (
          <option key={opt} value={values ? values[i] : opt.toLowerCase().replace(/\s+/g, '_')}>{opt}</option>
        ))}
      </select>
    </div>
  );
}

function LedgerKPI({ label, value, color, sub }: { label: string; value: string; color: string; sub: string }) {
  return (
    <div className={`bg-white rounded-2xl p-5 shadow-sm border border-slate-100 border-l-4 ${color}`}>
      <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em]">{label}</p>
      <p className="text-xl font-black text-slate-800 mt-1 leading-none truncate">{value}</p>
      <p className="text-[11px] text-slate-400 mt-1.5">{sub}</p>
    </div>
  );
}
