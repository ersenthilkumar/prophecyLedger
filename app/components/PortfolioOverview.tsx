'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { PortfolioAnalytics } from '@/lib/portfolio';

const usd0 = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const usd2 = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
const monthShort = (m: string) => {
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'short' });
};
const fmtDate = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const AGING_COLORS: Record<string, string> = {
  current: 'bg-emerald-600/25', d1_30: 'bg-[#1D4ED8]', d31_60: 'bg-amber-700', d61_90: 'bg-red-700', d90: 'bg-red-900',
};

const MASK = '••••••';

export default function PortfolioOverview({ analytics: a }: { analytics: PortfolioAnalytics }) {
  // Hidden on every load so figures aren't exposed when screen sharing
  const [show, setShow] = useState(false);
  const v = (s: string) => (show ? s : MASK);

  const kpis = [
    { label: 'Outstanding principal', value: usd0(a.outstanding_principal), sub: `${a.active_loans} active loan${a.active_loans !== 1 ? 's' : ''}` },
    { label: 'Unpaid interest', value: usd2(a.unpaid_interest), sub: `${a.loans_with_unpaid} loan${a.loans_with_unpaid !== 1 ? 's' : ''} · ${a.loans_over_30} over 30 days` },
    { label: 'Interest collected this month', value: usd2(a.collected_this_month), sub: 'Payments received this month' },
    { label: 'Weighted average rate', value: a.weighted_rate != null ? a.weighted_rate.toFixed(2) + '%' : '—', sub: 'By outstanding principal · actual/365' },
  ];

  const chartMax = Math.max(1, ...a.months.map(m => Math.max(m.accrued, m.collected)));
  const agingMax = Math.max(1, ...a.aging.filter(b => b.key !== 'current').map(b => b.amount));

  return (
    <div className="space-y-6">
      <section aria-labelledby="summary-h" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="summary-h" className="text-[13px] font-bold text-slate-600 tracking-[0.08em] uppercase">Portfolio summary</h2>
          <button
            type="button"
            onClick={() => setShow(s => !s)}
            aria-pressed={show}
            className="inline-flex items-center gap-2 h-11 px-3.5 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-[13px] font-semibold hover:bg-slate-50 transition-colors"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
              {show && <path d="M3 3l18 18" />}
            </svg>
            {show ? 'Hide figures' : 'Show figures'}
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
          {kpis.map(k => (
            <div key={k.label} className="bg-white border border-slate-200 rounded-[14px] p-5 flex flex-col gap-2">
              <p className="text-[13px] font-semibold text-slate-600">{k.label}</p>
              {/* When hidden, the real value is not rendered at all */}
              <p className={`font-display text-[28px] font-bold leading-none ${show ? 'text-slate-900 tracking-tight' : 'text-slate-400 tracking-[0.12em] select-none'}`}
                aria-label={show ? undefined : `${k.label} hidden`}>
                {v(k.value)}
              </p>
              <p className="text-xs text-slate-500">{k.sub}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="flex flex-wrap gap-4">
        <section aria-labelledby="income-h" className="flex-[2_1_520px] min-w-0 bg-white border border-slate-200 rounded-[14px] p-5 flex flex-col gap-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h2 id="income-h" className="text-base font-bold text-slate-900">Interest accrued vs collected</h2>
              <p className="mt-1 text-[13px] text-slate-600">Last 6 completed months · by the month the interest is for</p>
            </div>
            <div className="flex gap-4 text-xs text-slate-700">
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-blue-200" />Accrued</span>
              <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px] bg-[#1D4ED8]" />Collected</span>
            </div>
          </div>
          <div className="flex items-end gap-3 sm:gap-5 h-[200px] px-1 border-b border-slate-200">
            {a.months.map(m => (
              <div key={m.month} className="flex-1 flex items-end justify-center gap-1 h-full">
                <div className="w-3 sm:w-5 rounded-t-[5px] bg-blue-200" style={{ height: `${(m.accrued / chartMax) * 100}%` }}
                  title={show ? `${monthShort(m.month)} accrued ${usd2(m.accrued)}` : undefined} />
                <div className="w-3 sm:w-5 rounded-t-[5px] bg-[#1D4ED8]" style={{ height: `${(m.collected / chartMax) * 100}%` }}
                  title={show ? `${monthShort(m.month)} collected ${usd2(m.collected)}` : undefined} />
              </div>
            ))}
          </div>
          <div className="flex gap-3 sm:gap-5 px-1">
            {a.months.map(m => (
              <div key={m.month} className="flex-1 text-center">
                <p className="text-xs font-semibold text-slate-700">{monthShort(m.month)}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {m.accrued > 0 ? `${Math.round((m.collected / m.accrued) * 100)}% collected` : '—'}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="aging-h" className="flex-[1_1_320px] min-w-0 bg-white border border-slate-200 rounded-[14px] p-5 flex flex-col gap-3.5">
          <div>
            <h2 id="aging-h" className="text-base font-bold text-slate-900">Delinquency aging</h2>
            <p className="mt-1 text-[13px] text-slate-600">Active loans by days since the oldest unpaid month fell due</p>
          </div>
          {a.aging.map(b => (
            <div key={b.key} className="flex flex-col gap-1.5">
              <div className="flex justify-between text-[13px]">
                <span className="font-semibold text-slate-900">{b.label}</span>
                <span className="text-slate-600">
                  {b.loans} loan{b.loans !== 1 ? 's' : ''}
                  {b.key !== 'current' && <> · <strong className="text-slate-900">{v(usd0(b.amount))}</strong></>}
                </span>
              </div>
              <div className="h-2 rounded bg-slate-100 overflow-hidden">
                <div className={`h-full rounded ${AGING_COLORS[b.key]}`}
                  style={{ width: b.key === 'current' ? (b.loans ? '100%' : '0%') : `${(b.amount / agingMax) * 100}%` }} />
              </div>
            </div>
          ))}
          <Link href="/reminders" className="mt-auto text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">Send interest reminders →</Link>
        </section>
      </div>

      <section aria-labelledby="attn-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="flex flex-wrap justify-between items-center gap-3 px-5 py-4">
          <div>
            <h2 id="attn-h" className="text-base font-bold text-slate-900">Loans needing attention</h2>
            <p className="mt-1 text-[13px] text-slate-600">Unpaid interest, or maturing within 90 days</p>
          </div>
          <span className="text-[13px] text-slate-600">{a.attention.length} loan{a.attention.length !== 1 ? 's' : ''}</span>
        </div>
        {a.attention.length === 0 ? (
          <p className="px-5 pb-6 text-sm text-slate-500">Nothing needs attention — all interest is paid and no loans mature in the next 90 days.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Loan</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Borrower</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Principal</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Interest due</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Status</th>
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Maturity</th>
                </tr>
              </thead>
              <tbody>
                {a.attention.map(l => {
                  const status = l.reason === 'maturing'
                    ? { text: `Matures in ${l.days_to_maturity} days`, cls: 'bg-slate-100 text-slate-700' }
                    : l.days_past_due > 60 ? { text: `${l.days_past_due} days past due`, cls: 'bg-red-100 text-red-800' }
                    : l.days_past_due > 30 ? { text: `${l.days_past_due} days past due`, cls: 'bg-orange-100 text-orange-800' }
                    : l.days_past_due > 0  ? { text: `${l.days_past_due} days past due`, cls: 'bg-blue-100 text-blue-800' }
                    : { text: 'Due now', cls: 'bg-blue-100 text-blue-800' };
                  return (
                    <tr key={l.loan_id} className="border-t border-slate-100 hover:bg-blue-50/40">
                      <td className="px-5 py-3.5">
                        <Link href={`/loans/${l.loan_id}`} className="font-mono text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">{l.loan_number}</Link>
                      </td>
                      <td className="px-4 py-3.5 font-semibold text-slate-900">{l.borrower}</td>
                      <td className="px-4 py-3.5 text-right text-slate-700">{usd0(l.principal)}</td>
                      <td className="px-4 py-3.5 text-right font-bold text-slate-900">
                        {l.interest_due > 0 ? usd2(l.interest_due) : '—'}
                        {l.months_due > 1 && <span className="block text-[11px] font-semibold text-amber-700">{l.months_due} months</span>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold whitespace-nowrap ${status.cls}`}>{status.text}</span>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">{l.maturity_date ? fmtDate(l.maturity_date) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
