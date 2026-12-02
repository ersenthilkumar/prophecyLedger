'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import { usePermissions } from '@/app/components/PermissionsContext';
import {
  addDistributionAction, addMarkAction, addRoundAction, deleteCompanyAction, deleteDistributionAction, deleteMarkAction,
  deleteRoundAction, updateCompanyAction, updateRoundAction, type InvResult,
} from '@/app/actions/investments';
import {
  COMPANY_STATUS_LABELS, DIST_KINDS, DIST_KIND_LABELS, INSTRUMENT_LABELS, MARK_METHODS, MARK_METHOD_LABELS, ROUND_LABELS,
  ROUND_STATUS_LABELS, fmtMoic, moic, totalValue, type CompanySummary, type Distribution, type InvestmentRound, type Mark,
} from '@/lib/investments-shared';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, CompanyFields, Field, INPUT, Modal, RoundFields } from '../InvestmentForms';
import { STATUS_PILL } from '../InvestmentsView';

const usd0 = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const big = (n: number | null) => {
  if (n == null) return null;
  if (n >= 1e9) return `$${(n / 1e9).toFixed(n % 1e9 ? 2 : 0)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(n % 1e6 ? 2 : 0)}M`;
  return usd0(n);
};
const fmtDate = (s: string | null) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const today = () => new Date().toISOString().slice(0, 10);

function valuationText(r: InvestmentRound): string {
  if (r.instrument === 'safe' || r.instrument === 'convertible_note') {
    const parts = [r.valuation_cap != null ? `${big(r.valuation_cap)} cap` : null, r.discount_pct ? `${r.discount_pct}% discount` : null];
    if (r.instrument === 'convertible_note' && r.note_rate) parts.push(`${r.note_rate}% interest`);
    return parts.filter(Boolean).join(' · ') || '—';
  }
  return r.post_money != null ? `${big(r.post_money)} post` : r.pre_money != null ? `${big(r.pre_money)} pre` : '—';
}

export default function CompanyView({
  company: c, rounds, marks, distributions,
}: {
  company: CompanySummary;
  rounds: InvestmentRound[];
  marks: Mark[];
  distributions: Distribution[];
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const canManage = can('investments.manage');
  const [pending, start] = useTransition();
  const [result, setResult] = useState<InvResult | null>(null);
  const [modal, setModal] = useState<null | 'company' | 'round' | { edit: InvestmentRound } | { copy: InvestmentRound }>(null);
  const [modalError, setModalError] = useState('');
  const [formKey, setFormKey] = useState(0);

  const act = (fn: () => Promise<InvResult>, after?: () => void) => start(async () => {
    const r = await fn();
    setResult(r);
    if (r.ok) after?.();
    router.refresh();
  });

  const submitModal = (fn: (fd: FormData) => Promise<InvResult>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setModalError('');
    start(async () => {
      const r = await fn(fd);
      if (r.ok) { setModal(null); setResult(r); router.refresh(); }
      else setModalError(r.error ?? 'Could not save.');
    });
  };

  const m = moic(c);
  const gain = totalValue(c) - c.invested;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <Link href="/investments" className="text-sm font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">← All investments</Link>
      <PageHeader
        eyebrow={[c.sector, c.location].filter(Boolean).join(' · ') || 'Portfolio company'}
        title={c.name}
        subtitle={
          <>
            {c.description && <span className="block">{c.description}</span>}
            {c.website && <a href={c.website} target="_blank" rel="noopener noreferrer" className="text-[#1D4ED8] font-semibold">{c.website.replace(/^https?:\/\//, '')}</a>}
          </>
        }
        actions={
          <>
            <span className={`inline-flex items-center h-7 px-3 rounded-full text-xs font-bold ${STATUS_PILL[c.status]}`}>{COMPANY_STATUS_LABELS[c.status]}</span>
            {canManage && <button type="button" onClick={() => { setModal('company'); setModalError(''); }} className={BTN_SECONDARY}>Edit company</button>}
            {canManage && <button type="button" onClick={() => { setModal('round'); setModalError(''); }} className={BTN_PRIMARY}>Add investment</button>}
          </>
        }
      />

      {result && (result.error || result.message) && (
        <div role="status" className={`rounded-[12px] border px-4 py-3 text-sm ${result.error ? 'bg-red-50 border-red-200 text-red-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          {result.error ?? result.message}
        </div>
      )}

      <section aria-label="Totals" className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-4">
        {[
          { label: 'Invested', value: usd0(c.invested), sub: `${c.rounds} investment${c.rounds !== 1 ? 's' : ''}` },
          { label: 'Current value', value: usd0(c.current_value), sub: c.marked ? `Valued ${fmtDate(c.mark_date)}` : c.status === 'active' ? 'At cost (not yet valued)' : '' },
          { label: 'Realized', value: usd0(c.realized), sub: 'Cash returned' },
          { label: 'Gain / loss', value: `${gain >= 0 ? '+' : '−'}${usd0(Math.abs(gain))}`, sub: 'Value + realized − invested' },
          { label: 'MOIC', value: fmtMoic(m), sub: c.ownership_pct != null ? `Ownership ${c.ownership_pct.toFixed(2)}%` : '' },
        ].map(k => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-[14px] p-5">
            <p className="text-[13px] font-semibold text-slate-600">{k.label}</p>
            <p className="mt-2 font-display text-2xl font-bold text-slate-900">{k.value}</p>
            {k.sub && <p className="mt-1 text-xs text-slate-500">{k.sub}</p>}
          </div>
        ))}
      </section>

      {/* Investments */}
      <section aria-labelledby="rounds-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4"><h2 id="rounds-h" className="text-base font-bold text-slate-900">Investments</h2></div>
        {rounds.length === 0 ? (
          <p className="px-5 pb-8 text-sm text-slate-500">No investments recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Date</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Round</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Amount</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Terms</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Ownership</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Entity / lead</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Status</th>
                  {canManage && <th scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>}
                </tr>
              </thead>
              <tbody>
                {rounds.map(r => (
                  <tr key={r.id} className="border-t border-slate-100 align-top">
                    <td className="px-5 py-3.5 whitespace-nowrap text-slate-700">{fmtDate(r.investment_date)}</td>
                    <td className="px-4 py-3.5">
                      <span className="block font-semibold text-slate-900">{ROUND_LABELS[r.round]}</span>
                      <span className="block text-xs text-slate-500">{INSTRUMENT_LABELS[r.instrument]}</span>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums font-semibold text-slate-900">{usd(r.amount)}</td>
                    <td className="px-4 py-3.5 text-slate-700">
                      {valuationText(r)}
                      {r.shares != null && <span className="block text-xs text-slate-500">{r.shares.toLocaleString('en-US')} sh{r.price_per_share != null ? ` @ $${r.price_per_share}` : ''}</span>}
                      {r.round_size != null && <span className="block text-xs text-slate-500">Round {big(r.round_size)}</span>}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{r.ownership_pct != null ? `${r.ownership_pct.toFixed(2)}%` : '—'}</td>
                    <td className="px-4 py-3.5 text-slate-700">
                      {r.investing_entity ?? '—'}
                      {r.lead_investor && <span className="block text-xs text-slate-500">Lead: {r.lead_investor}</span>}
                    </td>
                    <td className="px-4 py-3.5 text-slate-700">{ROUND_STATUS_LABELS[r.status]}</td>
                    {canManage && (
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => { setModal({ edit: r }); setModalError(''); }} className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A] min-h-11 px-2">Edit</button>
                        <button type="button" onClick={() => { setModal({ copy: r }); setModalError(''); }} className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A] min-h-11 px-2">Copy</button>
                        <button type="button" disabled={pending}
                          onClick={() => { if (confirm(`Delete the ${ROUND_LABELS[r.round]} investment of ${usd(r.amount)}?`)) act(() => deleteRoundAction(r.id)); }}
                          className="text-[13px] font-semibold text-red-700 hover:text-red-800 min-h-11 px-2 disabled:opacity-50">Delete</button>
                      </td>
                    )}
                  </tr>
                ))}
                {rounds.some(r => r.notes) && (
                  <tr className="border-t border-slate-100">
                    <td colSpan={canManage ? 8 : 7} className="px-5 py-3 text-xs text-slate-600">
                      {rounds.filter(r => r.notes).map(r => <p key={r.id}><span className="font-semibold">{ROUND_LABELS[r.round]}:</span> {r.notes}</p>)}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Valuations */}
        <section aria-labelledby="marks-h" className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-4">
          <div>
            <h2 id="marks-h" className="text-base font-bold text-slate-900">Valuation history</h2>
            <p className="text-xs text-slate-500 mt-0.5">What all your holdings in {c.name} are worth. The latest entry is the current value.</p>
          </div>
          {canManage && (
            <form key={`mark-${formKey}`} className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[12px] bg-slate-50 p-4"
              action={fd => act(() => addMarkAction(c.id, fd), () => setFormKey(k => k + 1))}>
              <Field label="As of"><input type="date" name="mark_date" required defaultValue={today()} className={INPUT} /></Field>
              <Field label="Value of your holdings"><input type="number" name="value" min="0" step="0.01" required className={INPUT} /></Field>
              <Field label="Method">
                <select name="method" defaultValue="last_round" className={INPUT}>
                  {MARK_METHODS.map(x => <option key={x} value={x}>{MARK_METHOD_LABELS[x]}</option>)}
                </select>
              </Field>
              <Field label="Note"><input name="note" className={INPUT} placeholder="e.g. Series B at $40M post" /></Field>
              <div className="sm:col-span-2"><button type="submit" disabled={pending} className={BTN_PRIMARY}>Record valuation</button></div>
            </form>
          )}
          {marks.length === 0 ? (
            <p className="text-sm text-slate-500">Not valued yet, so the current value is shown at cost.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {marks.map((mk, i) => (
                <li key={mk.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 tabular-nums">{usd0(mk.value)} {i === 0 && <span className="ml-1 text-xs font-bold text-emerald-700">Current</span>}</p>
                    <p className="text-xs text-slate-500">{fmtDate(mk.mark_date)} · {MARK_METHOD_LABELS[mk.method]}{mk.note ? ` · ${mk.note}` : ''}</p>
                  </div>
                  {canManage && (
                    <button type="button" disabled={pending} onClick={() => { if (confirm('Delete this valuation?')) act(() => deleteMarkAction(mk.id)); }}
                      className="text-[13px] font-semibold text-red-700 hover:text-red-800 min-h-11 px-2 disabled:opacity-50">Delete</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Distributions */}
        <section aria-labelledby="dist-h" className="bg-white border border-slate-200 rounded-[14px] p-5 space-y-4">
          <div>
            <h2 id="dist-h" className="text-base font-bold text-slate-900">Proceeds received</h2>
            <p className="text-xs text-slate-500 mt-0.5">Cash returned from exits, secondary sales and dividends.</p>
          </div>
          {canManage && (
            <form key={`dist-${formKey}`} className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[12px] bg-slate-50 p-4"
              action={fd => act(() => addDistributionAction(c.id, fd), () => setFormKey(k => k + 1))}>
              <Field label="Date received"><input type="date" name="dist_date" required defaultValue={today()} className={INPUT} /></Field>
              <Field label="Amount"><input type="number" name="amount" min="0" step="0.01" required className={INPUT} /></Field>
              <Field label="Type">
                <select name="kind" defaultValue="exit" className={INPUT}>
                  {DIST_KINDS.map(x => <option key={x} value={x}>{DIST_KIND_LABELS[x]}</option>)}
                </select>
              </Field>
              <Field label="Note"><input name="note" className={INPUT} placeholder="e.g. Acquired by BigCo" /></Field>
              <div className="sm:col-span-2 text-xs text-slate-500">
                After a full exit, set the company status to Exited and record a $0 valuation so it isn&apos;t counted twice.
              </div>
              <div className="sm:col-span-2"><button type="submit" disabled={pending} className={BTN_PRIMARY}>Record proceeds</button></div>
            </form>
          )}
          {distributions.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing received yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {distributions.map(d => (
                <li key={d.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900 tabular-nums">{usd(d.amount)}</p>
                    <p className="text-xs text-slate-500">{fmtDate(d.dist_date)} · {DIST_KIND_LABELS[d.kind]}{d.note ? ` · ${d.note}` : ''}</p>
                  </div>
                  {canManage && (
                    <button type="button" disabled={pending} onClick={() => { if (confirm('Delete this entry?')) act(() => deleteDistributionAction(d.id)); }}
                      className="text-[13px] font-semibold text-red-700 hover:text-red-800 min-h-11 px-2 disabled:opacity-50">Delete</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Company details */}
      <section aria-labelledby="details-h" className="bg-white border border-slate-200 rounded-[14px] p-5">
        <h2 id="details-h" className="text-base font-bold text-slate-900">Company details</h2>
        <dl className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3 text-sm">
          {[
            ['Legal name', c.legal_name], ['Founders', c.founders], ['Contact', c.contact_name],
            ['Contact email', c.contact_email], ['Location', c.location], ['Sector', c.sector],
          ].map(([k, val]) => (
            <div key={k}>
              <dt className="text-xs font-semibold text-slate-500">{k}</dt>
              <dd className="text-slate-900 break-words">{k === 'Contact email' && val ? <a href={`mailto:${val}`} className="text-[#1D4ED8]">{val}</a> : val || '—'}</dd>
            </div>
          ))}
        </dl>
        {c.notes && <p className="mt-4 text-sm text-slate-700 whitespace-pre-line">{c.notes}</p>}
      </section>

      {modal === 'company' && (
        <Modal title="Edit company" subtitle={c.name} onClose={() => setModal(null)}>
          <form className="space-y-5" onSubmit={submitModal(fd => updateCompanyAction(c.id, fd))}>
            <CompanyFields c={c} />
            {modalError && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-3 py-2.5">{modalError}</p>}
            <div className="flex flex-wrap justify-between gap-3">
              <button type="button" disabled={pending} className={BTN_DANGER}
                onClick={() => {
                  if (confirm(`Delete ${c.name} and all its investments, valuations and proceeds? This can't be undone.`)) {
                    start(async () => {
                      const r = await deleteCompanyAction(c.id);
                      if (r.ok) router.push('/investments'); else setModalError(r.error ?? 'Could not delete.');
                    });
                  }
                }}>
                Delete company
              </button>
              <div className="flex gap-3">
                <button type="button" onClick={() => setModal(null)} className={BTN_SECONDARY}>Cancel</button>
                <button type="submit" disabled={pending} className={BTN_PRIMARY}>Save</button>
              </div>
            </div>
          </form>
        </Modal>
      )}

      {(modal === 'round' || (modal && typeof modal === 'object')) && (
        <Modal
          title={typeof modal === 'object' ? ('edit' in modal ? 'Edit investment' : 'Copy investment') : 'Add investment'}
          subtitle={typeof modal === 'object' && 'copy' in modal
            ? `${c.name} · new record based on the ${ROUND_LABELS[modal.copy.round]} investment of ${fmtDate(modal.copy.investment_date)}`
            : c.name}
          onClose={() => setModal(null)}
        >
          <form className="space-y-5"
            onSubmit={submitModal(fd => (typeof modal === 'object' && 'edit' in modal ? updateRoundAction(modal.edit.id, fd) : addRoundAction(c.id, fd)))}>
            <RoundFields
              key={typeof modal === 'object' ? ('edit' in modal ? `e${modal.edit.id}` : `c${modal.copy.id}`) : 'new'}
              r={typeof modal === 'object' ? ('edit' in modal ? modal.edit : modal.copy) : undefined}
              copy={typeof modal === 'object' && 'copy' in modal}
            />
            {modalError && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-3 py-2.5">{modalError}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setModal(null)} className={BTN_SECONDARY}>Cancel</button>
              <button type="submit" disabled={pending} className={BTN_PRIMARY}>Save investment</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
