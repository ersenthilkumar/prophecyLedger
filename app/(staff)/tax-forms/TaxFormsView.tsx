'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import {
  generateDraftsAction, saveLenderAction, sendAllApprovedAction, setBorrowerTypeAction, type TaxResult,
} from '@/app/actions/tax';
import {
  LENDER_LABELS, TAX_THRESHOLD, hasConsent, type Candidate, type Lender, type TaxForm, type TaxFormStatus,
} from '@/lib/tax1098-shared';

const BTN_PRIMARY = 'h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-50';
const BTN_SECONDARY = 'h-11 px-4 inline-flex items-center rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors disabled:opacity-50';
const INPUT = 'h-11 w-full border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]';

export const STATUS_PILL: Record<TaxFormStatus, { label: string; cls: string }> = {
  draft: { label: 'Draft', cls: 'bg-slate-100 text-slate-700' },
  approved: { label: 'Approved', cls: 'bg-blue-100 text-blue-800' },
  sent: { label: 'Delivered', cls: 'bg-emerald-100 text-emerald-800' },
  void: { label: 'Void', cls: 'bg-red-100 text-red-800' },
  superseded: { label: 'Replaced', cls: 'bg-amber-100 text-amber-800' },
};

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '');

function Banner({ result }: { result: TaxResult | null }) {
  if (!result) return null;
  const text = result.error ?? result.message;
  if (!text) return null;
  return (
    <div role="status" className={`rounded-[12px] border px-4 py-3 text-sm ${result.error ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
      {text}
    </div>
  );
}

function delivery(f: TaxForm): string {
  const parts: string[] = [];
  if (f.sent_at) parts.push(`Emailed ${fmtDate(f.sent_at)}`);
  if (f.downloaded_at) parts.push('downloaded');
  else if (f.viewed_at) parts.push('opened');
  if (f.mailed_at) parts.push(`Mailed ${fmtDate(f.mailed_at)}`);
  return parts.join(' · ');
}

export default function TaxFormsView({
  year, lender, lenderMissing, candidates, forms,
}: {
  year: number;
  lender: Lender;
  lenderMissing: string[];
  candidates: Candidate[];
  forms: TaxForm[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<TaxResult | null>(null);

  const act = (fn: () => Promise<TaxResult>) => start(async () => {
    const r = await fn();
    setResult(r);
    router.refresh();
  });

  const toGenerate = candidates.filter(c => c.eligible && !c.form_id);
  const approvedToEmail = forms.filter(f => f.status === 'approved' && f.borrower_email);
  const exportable = forms.filter(f => f.status === 'approved' || f.status === 'sent').length;
  const active = forms.filter(f => f.status !== 'void' && f.status !== 'superseded');
  const counts = {
    draft: active.filter(f => f.status === 'draft').length,
    approved: active.filter(f => f.status === 'approved').length,
    sent: active.filter(f => f.status === 'sent').length,
  };
  const thisYear = new Date().getFullYear();
  const years = Array.from(new Set([thisYear, thisYear - 1, thisYear - 2, year])).sort((a, b) => b - a);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="Form 1098"
        subtitle={`Mortgage interest statements for tax year ${year}. Borrower copies are due January 31, ${year + 1}.`}
        actions={
          <>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              Tax year
              <select value={year} onChange={e => router.push(`/tax-forms?year=${e.target.value}`)}
                className="h-11 border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]">
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            {exportable > 0 && (
              <a href={`/tax-forms/export?year=${year}`} download className={BTN_SECONDARY}>
                IRS export (CSV)
              </a>
            )}
          </>
        }
      />

      <Banner result={result} />

      <section aria-label="Deadlines" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-[14px] p-5">
          <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">Borrower copies due</p>
          <p className="mt-2 font-display text-xl font-bold text-slate-900">January 31, {year + 1}</p>
          <p className="mt-1 text-xs text-slate-500">Email (with consent) or mail Copy B.</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-[14px] p-5">
          <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">IRS filing due</p>
          <p className="mt-2 font-display text-xl font-bold text-slate-900">March 31, {year + 1}</p>
          <p className="mt-1 text-xs text-slate-500">E-file through IRIS (Feb 28 on paper). Use the IRS export.</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-[14px] p-5">
          <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">Progress</p>
          <p className="mt-2 font-display text-xl font-bold text-slate-900">{counts.sent} of {active.length} delivered</p>
          <p className="mt-1 text-xs text-slate-500">{counts.draft} draft · {counts.approved} approved, not yet delivered</p>
        </div>
      </section>

      {/* Lender details */}
      <details open={lenderMissing.length > 0} className="bg-white border border-slate-200 rounded-[14px] group">
        <summary className="cursor-pointer list-none px-5 py-4 flex items-center justify-between gap-3">
          <span>
            <span className="block text-base font-bold text-slate-900">Lender details</span>
            <span className={`block text-xs mt-0.5 ${lenderMissing.length ? 'text-amber-700 font-semibold' : 'text-slate-500'}`}>
              {lenderMissing.length ? `Missing: ${lenderMissing.join(', ')}` : `${lender.name} · printed on every form as the recipient/lender`}
            </span>
          </span>
          <span className="text-sm font-semibold text-[#1D4ED8] group-open:hidden">Edit</span>
        </summary>
        <form
          className="px-5 pb-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          action={fd => act(() => saveLenderAction(fd))}
        >
          {(Object.keys(LENDER_LABELS) as (keyof Lender)[]).map(k => (
            <label key={k} className={`flex flex-col gap-1.5 ${k === 'name' || k === 'street' ? 'lg:col-span-2' : ''}`}>
              <span className="text-xs font-semibold text-slate-700">{LENDER_LABELS[k]}</span>
              <input name={k} defaultValue={lender[k]} className={INPUT}
                placeholder={k === 'tin' ? 'XX-XXXXXXX' : k === 'phone' ? '(555) 555-5555' : ''}
                inputMode={k === 'tin' || k === 'zip' ? 'numeric' : undefined} />
            </label>
          ))}
          <div className="sm:col-span-2 lg:col-span-4 flex items-center gap-3">
            <button type="submit" disabled={pending} className={BTN_PRIMARY}>Save lender details</button>
            <p className="text-xs text-slate-500">Changes apply to new drafts. Recalculate existing drafts to pick them up.</p>
          </div>
        </form>
      </details>

      {/* Step 1: who needs a form */}
      <section aria-labelledby="loans-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="loans-h" className="text-base font-bold text-slate-900">1 · Loans with interest received in {year}</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              A 1098 is required for individuals who paid ${TAX_THRESHOLD} or more on a loan. Companies don&apos;t get one.
            </p>
          </div>
          <button
            type="button"
            disabled={pending || toGenerate.length === 0}
            onClick={() => act(() => generateDraftsAction(year))}
            className={BTN_PRIMARY}
          >
            {toGenerate.length ? `Generate ${toGenerate.length} draft${toGenerate.length !== 1 ? 's' : ''}` : 'All drafts generated'}
          </button>
        </div>
        {candidates.length === 0 ? (
          <p className="px-5 pb-8 text-sm text-slate-500">No interest was recorded in {year}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[820px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Borrower</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Loan</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Borrower type</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Interest {year}</th>
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">1098</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map(c => (
                  <tr key={c.loan_id} className="border-t border-slate-100">
                    <td className="px-5 py-3 font-semibold text-slate-900">{c.borrower}</td>
                    <td className="px-4 py-3">
                      <Link href={`/loans/${c.loan_id}`} className="text-[#1D4ED8] hover:text-[#1E3A8A] font-semibold">{c.loan_number}</Link>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Borrower type for ${c.borrower}`}
                        value={c.borrower_type}
                        disabled={pending}
                        onChange={e => act(() => setBorrowerTypeAction(c.borrower_id, e.target.value as 'individual' | 'company', c.borrower))}
                        className="h-9 border border-slate-300 rounded-[8px] px-2 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      >
                        <option value="individual">Individual</option>
                        <option value="company">Company (LLC, corp.)</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900">{usd(c.interest)}</td>
                    <td className="px-5 py-3">
                      {c.form_id ? (
                        <Link href={`/tax-forms/${c.form_id}`} className="inline-flex items-center gap-2">
                          <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold ${STATUS_PILL[c.form_status!].cls}`}>
                            {STATUS_PILL[c.form_status!].label}
                          </span>
                          <span className="text-[13px] font-semibold text-[#1D4ED8]">Open</span>
                        </Link>
                      ) : c.eligible ? (
                        <span className="text-[13px] font-semibold text-amber-700">Needs a 1098</span>
                      ) : (
                        <span className="inline-flex items-center gap-3">
                          <span className="text-[13px] text-slate-500">Not required: {c.reason.toLowerCase()}</span>
                          <button type="button" disabled={pending} onClick={() => act(() => generateDraftsAction(year, [c.loan_id]))}
                            className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A] disabled:opacity-50">
                            Create anyway
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Step 2: review and deliver */}
      <section aria-labelledby="forms-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="forms-h" className="text-base font-bold text-slate-900">2 · Review and deliver</h2>
            <p className="text-xs text-slate-500 mt-0.5">Open each draft, check the boxes, approve, then email or print it.</p>
          </div>
          <button
            type="button"
            disabled={pending || approvedToEmail.length === 0}
            onClick={() => {
              if (confirm(`Email a secure link to ${approvedToEmail.length} borrower${approvedToEmail.length !== 1 ? 's' : ''}?`)) {
                act(() => sendAllApprovedAction(approvedToEmail.map(f => f.id)));
              }
            }}
            className={BTN_PRIMARY}
          >
            Email all approved ({approvedToEmail.length})
          </button>
        </div>
        {forms.length === 0 ? (
          <p className="px-5 pb-8 text-sm text-slate-500">No forms yet. Generate drafts above.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Borrower</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Account</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Box 1</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Status</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">E-delivery consent</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Delivery</th>
                  <th scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {forms.map(f => {
                  const dim = f.status === 'void' || f.status === 'superseded';
                  return (
                    <tr key={f.id} className={`border-t border-slate-100 ${dim ? 'opacity-60' : ''}`}>
                      <td className="px-5 py-3">
                        <span className="block font-semibold text-slate-900">{f.borrower_name}</span>
                        {!f.borrower_email && !dim && <span className="block text-xs text-amber-700">No email: mail on paper</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{f.account_number}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-slate-900">{usd(f.box1_interest)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold ${STATUS_PILL[f.status].cls}`}>
                          {STATUS_PILL[f.status].label}
                        </span>
                        {f.corrected && <span className="ml-1.5 text-xs font-bold text-violet-700">Corrected</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {hasConsent(f) ? <span className="text-emerald-700 font-semibold">Yes</span>
                          : f.consent_withdrawn_at ? <span className="text-red-700 font-semibold">Withdrawn</span>
                          : <span className="text-slate-500">Not yet</span>}
                      </td>
                      <td className="px-4 py-3 text-slate-600 text-[13px]">{delivery(f) || <span className="text-slate-300">—</span>}</td>
                      <td className="px-5 py-3 text-right">
                        <Link href={`/tax-forms/${f.id}`} className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">
                          {f.status === 'draft' ? 'Review' : 'Open'}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs text-slate-500 max-w-3xl">
        Forms are emailed as a secure link, never as an attachment. Borrowers confirm with the last 4 digits of their SSN and
        agree to electronic delivery before they can download. If a borrower hasn&apos;t consented by January 31, print their form
        and mail it. Box 1 shows recorded interest only (no late fees). Confirm the treatment with your accountant.
      </p>
    </div>
  );
}
