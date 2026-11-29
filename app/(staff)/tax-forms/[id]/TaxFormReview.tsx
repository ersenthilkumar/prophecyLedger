'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import {
  approveAction, correctAction, markMailedAction, recalculateAction, reopenAction, saveBoxesAction, sendAction,
  voidAction, withdrawConsentAction, type TaxResult,
} from '@/app/actions/tax';
import { formatTin, hasConsent, maskedSsn, type TaxForm } from '@/lib/tax1098-shared';
import { STATUS_PILL } from '../TaxFormsView';

const BTN_PRIMARY = 'h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-50';
const BTN_SECONDARY = 'h-11 px-4 inline-flex items-center justify-center rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors disabled:opacity-50';
const BTN_DANGER = 'h-11 px-4 rounded-[10px] border border-red-200 bg-white text-red-700 text-sm font-semibold hover:bg-red-50 transition-colors disabled:opacity-50';
const INPUT = 'h-11 w-full border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] disabled:bg-slate-50 disabled:text-slate-700';

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const fmtDateTime = (s: string | null) =>
  s ? new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

function MoneyField({ name, label, value, disabled }: { name: string; label: string; value: number; disabled: boolean }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-slate-700">{label}</span>
      <input type="number" step="0.01" min="0" name={name} defaultValue={value ? value.toFixed(2) : ''} placeholder="0.00" disabled={disabled} className={INPUT} />
    </label>
  );
}

export default function TaxFormReview({ form: f, checks }: { form: TaxForm; checks: { blocking: string[]; warnings: string[] } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<TaxResult | null>(null);
  const editable = f.status === 'draft';
  const delivered = f.status === 'sent';
  const closed = f.status === 'void' || f.status === 'superseded';
  const consent = hasConsent(f);

  const act = (fn: () => Promise<TaxResult>) => start(async () => {
    const r = await fn();
    setResult(r);
    router.refresh();
  });

  const cityLine = [f.borrower_city, [f.borrower_state, f.borrower_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const L = f.lender;
  const timeline: [string, string | null, string | null][] = [
    ['Generated', f.created_at, f.created_by],
    ['Approved', f.approved_at, f.approved_by],
    ['Emailed', f.sent_at, f.sent_by ? `${f.sent_by} → ${f.sent_to}` : null],
    ['Opened by borrower', f.viewed_at, null],
    ['Downloaded by borrower', f.downloaded_at, null],
    ['Mailed on paper', f.mailed_at, f.mailed_by],
    ['Voided', f.voided_at, f.voided_by ? `${f.voided_by}: ${f.void_reason ?? ''}` : null],
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <Link href={`/tax-forms?year=${f.tax_year}`} className="text-sm font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">← All {f.tax_year} forms</Link>
      <PageHeader
        eyebrow={`Form 1098 · Tax year ${f.tax_year}`}
        title={f.borrower_name}
        subtitle={<>Account {f.account_number} · <Link href={`/loans/${f.loan_id}`} className="text-[#1D4ED8] font-semibold">Open loan</Link></>}
        actions={
          <span className="inline-flex items-center gap-2">
            {f.corrected && <span className="inline-flex items-center h-7 px-3 rounded-full text-xs font-bold bg-violet-100 text-violet-800">Corrected</span>}
            <span className={`inline-flex items-center h-7 px-3 rounded-full text-xs font-bold ${STATUS_PILL[f.status].cls}`}>{STATUS_PILL[f.status].label}</span>
          </span>
        }
      />

      {result && (result.error || result.message) && (
        <div role="status" className={`rounded-[12px] border px-4 py-3 text-sm ${result.error ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          {result.error ?? result.message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-6 items-start">
        <div className="space-y-6">
          {/* Parties */}
          <section aria-label="Lender and borrower" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-[14px] p-5">
              <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">Recipient / lender</p>
              <p className="mt-2 font-semibold text-slate-900">{L.name || <span className="text-amber-700">Missing</span>}</p>
              <p className="text-sm text-slate-700">{L.street}</p>
              <p className="text-sm text-slate-700">{[L.city, [L.state, L.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</p>
              <p className="text-sm text-slate-700">{L.phone}</p>
              <p className="mt-2 text-xs text-slate-500">TIN {L.tin ? formatTin(L.tin, 'ein') : '—'}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-[14px] p-5">
              <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">Payer / borrower</p>
              <p className="mt-2 font-semibold text-slate-900">{f.borrower_name}</p>
              {f.borrower_name2 && <p className="text-sm text-slate-700">{f.borrower_name2}</p>}
              <p className="text-sm text-slate-700">{f.borrower_street || <span className="text-amber-700">Street missing</span>}</p>
              <p className="text-sm text-slate-700">{cityLine}</p>
              <p className="mt-2 text-xs text-slate-500">TIN {maskedSsn(f.borrower_tin_last4) || 'not on file'} · {f.borrower_email || 'no email'}</p>
              {editable && (
                <p className="mt-2 text-xs text-slate-500">
                  To fix these, edit the borrower on the <Link href={`/loans/${f.loan_id}`} className="text-[#1D4ED8] font-semibold">loan page</Link>, then recalculate.
                </p>
              )}
            </div>
          </section>

          {/* Boxes */}
          <form
            key={JSON.stringify([f.status, f.box1_interest, f.box2_principal, f.box3_origination, f.box4_refund, f.box5_mip, f.box6_points,
              f.box7_same_address, f.box8_property, f.box9_properties, f.box10_other, f.box11_acquisition])}
            aria-label="Form boxes"
            className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-4"
            action={fd => act(() => saveBoxesAction(f.id, fd))}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-bold text-slate-900">Boxes</h2>
              {editable && (
                <button type="button" disabled={pending} onClick={() => act(() => recalculateAction(f.id))} className={BTN_SECONDARY}>
                  Recalculate from ledger
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <MoneyField name="box1_interest" label="1 · Mortgage interest received" value={f.box1_interest} disabled={!editable} />
              <MoneyField name="box2_principal" label="2 · Outstanding principal (Jan 1, or at origination)" value={f.box2_principal} disabled={!editable} />
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-700">3 · Mortgage origination date</span>
                <input type="date" name="box3_origination" defaultValue={f.box3_origination ?? ''} disabled={!editable} className={INPUT} />
              </label>
              <MoneyField name="box4_refund" label="4 · Refund of overpaid interest" value={f.box4_refund} disabled={!editable} />
              <MoneyField name="box5_mip" label="5 · Mortgage insurance premiums" value={f.box5_mip} disabled={!editable} />
              <MoneyField name="box6_points" label="6 · Points paid on purchase of principal residence" value={f.box6_points} disabled={!editable} />
              <label className="sm:col-span-2 flex items-start gap-3 rounded-[10px] border border-slate-200 p-3">
                <input type="checkbox" name="box7_same_address" defaultChecked={f.box7_same_address} disabled={!editable} className="mt-0.5 w-5 h-5 accent-[#1D4ED8]" />
                <span className="text-sm text-slate-700">
                  <span className="font-semibold text-slate-900">7 · </span>
                  Property securing the mortgage is at the borrower&apos;s mailing address (leave box 8 blank).
                </span>
              </label>
              <label className="sm:col-span-2 flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-700">8 · Address or description of property securing mortgage</span>
                <input name="box8_property" defaultValue={f.box8_property ?? ''} disabled={!editable} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-700">9 · Number of properties (only if more than 1)</span>
                <input type="number" min="0" step="1" name="box9_properties" defaultValue={f.box9_properties ?? ''} disabled={!editable} className={INPUT} />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-700">11 · Mortgage acquisition date (if bought this year)</span>
                <input type="date" name="box11_acquisition" defaultValue={f.box11_acquisition ?? ''} disabled={!editable} className={INPUT} />
              </label>
              <label className="sm:col-span-2 flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-slate-700">10 · Other (optional, e.g. property taxes paid from escrow)</span>
                <input name="box10_other" defaultValue={f.box10_other ?? ''} disabled={!editable} className={INPUT} />
              </label>
            </div>
            {editable ? (
              <div className="flex items-center gap-3">
                <button type="submit" disabled={pending} className={BTN_PRIMARY}>Save changes</button>
                <p className="text-xs text-slate-500">Box 1 is the interest recorded on payments dated in {f.tax_year}. Late fees aren&apos;t included.</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                {f.status === 'approved' ? 'Approved forms are locked. Reopen it to make changes.'
                  : delivered ? 'Delivered forms are locked. Issue a corrected form if something is wrong.'
                  : 'This form is closed.'}
              </p>
            )}
          </form>
        </div>

        {/* Side panel */}
        <aside className="space-y-4">
          {!closed && (checks.blocking.length > 0 || checks.warnings.length > 0) && (
            <section aria-label="Checks" className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-2">
              <h2 className="text-sm font-bold text-slate-900">Review checks</h2>
              {checks.blocking.map(m => <p key={m} className="text-sm text-red-700 bg-red-50 rounded-[8px] px-3 py-2">{m}</p>)}
              {checks.warnings.map(m => <p key={m} className="text-sm text-amber-800 bg-amber-50 rounded-[8px] px-3 py-2">{m}</p>)}
            </section>
          )}

          <section aria-label="Actions" className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Actions</h2>
            <a href={`/tax-forms/${f.id}/pdf`} target="_blank" rel="noopener" className={`${BTN_SECONDARY} w-full`}>
              {f.status === 'approved' || delivered ? 'Open PDF (print to mail)' : 'Preview PDF'}
            </a>

            {editable && (
              <button type="button" disabled={pending || checks.blocking.length > 0} onClick={() => act(() => approveAction(f.id))} className={`${BTN_PRIMARY} w-full`}>
                Approve
              </button>
            )}

            {(f.status === 'approved' || delivered) && (
              <>
                <button
                  type="button"
                  disabled={pending || !f.borrower_email}
                  onClick={() => {
                    if (confirm(`${delivered ? 'Re-send' : 'Send'} a secure link to ${f.borrower_email}?${delivered ? ' The previous link will stop working.' : ''}`)) {
                      act(() => sendAction(f.id));
                    }
                  }}
                  className={`${BTN_PRIMARY} w-full`}
                >
                  {f.borrower_email ? `${f.sent_at ? 'Re-send' : 'Email'} to ${f.borrower_email}` : 'No email on file'}
                </button>
                {!f.mailed_at && (
                  <button type="button" disabled={pending} onClick={() => act(() => markMailedAction(f.id))} className={`${BTN_SECONDARY} w-full`}>
                    Mark as mailed on paper
                  </button>
                )}
              </>
            )}

            {f.status === 'approved' && (
              <button type="button" disabled={pending} onClick={() => act(() => reopenAction(f.id))} className={`${BTN_SECONDARY} w-full`}>
                Reopen for editing
              </button>
            )}

            {delivered && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  if (!confirm('Create a CORRECTED form from the current ledger? This form will be marked replaced and its link will stop working.')) return;
                  start(async () => {
                    const r = await correctAction(f.id);
                    setResult(r);
                    if (r.ok && r.id) router.push(`/tax-forms/${r.id}`); else router.refresh();
                  });
                }}
                className={`${BTN_SECONDARY} w-full`}
              >
                Issue corrected form
              </button>
            )}

            {!closed && (
              <button
                type="button"
                disabled={pending}
                onClick={() => {
                  const reason = prompt(delivered
                    ? 'Void this delivered form? If it was already filed with the IRS you will need to file a correction there too. Reason:'
                    : 'Reason for voiding this form:');
                  if (reason) act(() => voidAction(f.id, reason));
                }}
                className={`${BTN_DANGER} w-full`}
              >
                Void
              </button>
            )}

            {f.status === 'superseded' && <p className="text-sm text-slate-600">Replaced by a corrected form. See the list for the new one.</p>}
          </section>

          <section aria-label="Electronic delivery consent" className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-2">
            <h2 className="text-sm font-bold text-slate-900">Electronic delivery consent</h2>
            {consent ? (
              <>
                <p className="text-sm text-emerald-700 font-semibold">Consented {fmtDateTime(f.consent_at)}</p>
                <p className="text-xs text-slate-500">If the borrower asks to stop electronic delivery, record it here.</p>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => { if (confirm('Record that the borrower withdrew consent? Future statements must be mailed.')) act(() => withdrawConsentAction(f.id)); }}
                  className="text-sm font-semibold text-red-700 hover:text-red-800 disabled:opacity-50"
                >
                  Record withdrawal
                </button>
              </>
            ) : (
              <p className="text-sm text-slate-600">
                {f.consent_withdrawn_at ? `Withdrawn ${fmtDateTime(f.consent_withdrawn_at)}. ` : 'Not given yet. '}
                The borrower is asked to agree when they open the emailed link. Without consent by January 31, mail a paper copy.
              </p>
            )}
          </section>

          <section aria-label="History" className="bg-white border border-slate-200 rounded-[14px] p-5">
            <h2 className="text-sm font-bold text-slate-900">History</h2>
            <ol className="mt-3 space-y-2.5">
              {timeline.filter(([, at]) => at).map(([what, at, who]) => (
                <li key={what} className="text-sm">
                  <span className="font-semibold text-slate-900">{what}</span>
                  <span className="block text-xs text-slate-500">{fmtDateTime(at)}{who ? ` · ${who}` : ''}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-slate-500">
              Box 1 {usd(f.box1_interest)}. Full change history is in the{' '}
              <Link href={`/audit?loan=${f.loan_id}`} className="text-[#1D4ED8] font-semibold">audit log</Link>.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
