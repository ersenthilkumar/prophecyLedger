'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import { usePermissions } from '@/app/components/PermissionsContext';
import { SortableHeader, sortRows, useSort } from '@/app/components/SortableHeader';
import { addCompanyAction } from '@/app/actions/investments';
import {
  COMPANY_STATUS_LABELS, ROUNDS, ROUND_LABELS, fmtMoic, moic, totalValue, type CompanyStatus, type CompanySummary, type Round,
} from '@/lib/investments-shared';
import { BTN_PRIMARY, BTN_SECONDARY, CompanyFields, INPUT, Modal, RoundFields } from './InvestmentForms';

const usd0 = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const MASK = '••••••';
const fmtDate = (s: string | null) => (s ? new Date(`${s}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '—');

export const STATUS_PILL: Record<CompanyStatus, string> = {
  active: 'bg-emerald-100 text-emerald-800',
  exited: 'bg-blue-100 text-blue-800',
  written_off: 'bg-slate-200 text-slate-700',
};

type SortKey = 'name' | 'round' | 'first' | 'invested' | 'value' | 'realized' | 'moic' | 'ownership' | 'status';

export default function InvestmentsView({
  companies, breakdown,
}: {
  companies: CompanySummary[];
  breakdown: { round: Round; invested: number; companies: number; checks: number }[];
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const canManage = can('investments.manage');
  const [show, setShow] = useState(false);
  const [adding, setAdding] = useState(false);
  const [withRound, setWithRound] = useState(true);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'' | CompanyStatus>('');
  const { sortKey, sortDir, toggleSort } = useSort<SortKey>('name');

  const v = (s: string) => (show ? s : MASK);

  const totals = useMemo(() => {
    const invested = companies.reduce((s, c) => s + c.invested, 0);
    const current = companies.reduce((s, c) => s + c.current_value, 0);
    const realized = companies.reduce((s, c) => s + c.realized, 0);
    return { invested, current, realized, moic: invested > 0 ? (current + realized) / invested : null };
  }, [companies]);
  const activeCount = companies.filter(c => c.status === 'active').length;

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = companies.filter(c =>
      (!status || c.status === status) &&
      (!q || [c.name, c.sector, c.location, c.founders].some(x => x?.toLowerCase().includes(q))));
    return sortRows(filtered, sortKey, sortDir, {
      name: c => c.name,
      round: c => (c.latest_round ? ROUNDS.indexOf(c.latest_round) : null),
      first: c => c.first_date,
      invested: c => c.invested,
      value: c => c.current_value,
      realized: c => c.realized,
      moic: c => moic(c),
      ownership: c => c.ownership_pct,
      status: c => c.status,
    });
  }, [companies, query, status, sortKey, sortDir]);

  const maxStage = Math.max(1, ...breakdown.map(b => b.invested));
  const stages = ROUNDS.map(r => breakdown.find(b => b.round === r)).filter((b): b is NonNullable<typeof b> => !!b);

  const columns: { key: SortKey; label: string; align?: 'right' }[] = [
    { key: 'name', label: 'Company' },
    { key: 'round', label: 'Latest round' },
    { key: 'first', label: 'First invested' },
    { key: 'invested', label: 'Invested', align: 'right' },
    { key: 'value', label: 'Current value', align: 'right' },
    { key: 'realized', label: 'Realized', align: 'right' },
    { key: 'moic', label: 'MOIC', align: 'right' },
    { key: 'ownership', label: 'Ownership', align: 'right' },
    { key: 'status', label: 'Status' },
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Investments"
        title="Company investments"
        subtitle="Equity, SAFE and note investments in companies, from pre-seed through later rounds."
        actions={canManage && <button type="button" onClick={() => { setAdding(true); setError(''); }} className={BTN_PRIMARY}>Add company</button>}
      />

      <section aria-labelledby="inv-summary-h" className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="inv-summary-h" className="text-[13px] font-bold text-slate-600 tracking-[0.08em] uppercase">Portfolio summary</h2>
          <button type="button" onClick={() => setShow(s => !s)} aria-pressed={show}
            className="inline-flex items-center gap-2 h-11 px-3.5 rounded-[10px] border border-slate-300 bg-white text-slate-700 text-[13px] font-semibold hover:bg-slate-50 transition-colors">
            {show ? 'Hide figures' : 'Show figures'}
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-4">
          {[
            { label: 'Total invested', value: usd0(totals.invested), sub: `${companies.length} compan${companies.length === 1 ? 'y' : 'ies'} · ${activeCount} active` },
            { label: 'Current value', value: usd0(totals.current), sub: 'Latest valuation, or cost if not yet valued' },
            { label: 'Realized proceeds', value: usd0(totals.realized), sub: 'Exits, secondary sales, dividends' },
            { label: 'Portfolio MOIC', value: fmtMoic(totals.moic), sub: '(Current value + realized) ÷ invested' },
          ].map(k => (
            <div key={k.label} className="bg-white border border-slate-200 rounded-[14px] p-5 flex flex-col gap-2">
              <p className="text-[13px] font-semibold text-slate-600">{k.label}</p>
              <p className={`font-display text-[28px] font-bold leading-none ${show ? 'text-slate-900 tracking-tight' : 'text-slate-400 tracking-[0.12em] select-none'}`}
                aria-label={show ? undefined : `${k.label} hidden`}>
                {v(k.value)}
              </p>
              <p className="text-xs text-slate-500">{k.sub}</p>
            </div>
          ))}
        </div>
      </section>

      {stages.length > 0 && (
        <section aria-labelledby="stage-h" className="bg-white border border-slate-200 rounded-[14px] p-5">
          <h2 id="stage-h" className="text-base font-bold text-slate-900">Invested by round</h2>
          <ul className="mt-4 space-y-3">
            {stages.map(b => (
              <li key={b.round} className="grid grid-cols-[100px_1fr_auto] items-center gap-3 text-sm">
                <span className="font-semibold text-slate-800">{ROUND_LABELS[b.round]}</span>
                <span className="h-2.5 rounded bg-slate-100 overflow-hidden">
                  <span className="block h-full rounded bg-[#1D4ED8]" style={{ width: `${(b.invested / maxStage) * 100}%` }} />
                </span>
                <span className="text-right tabular-nums text-slate-700 whitespace-nowrap">
                  {v(usd0(b.invested))} <span className="text-xs text-slate-500">· {b.companies} co.</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Companies" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5 flex-[1_1_240px]">
            <span className="text-xs font-semibold text-slate-700">Search</span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Company, sector, founder…" className={INPUT} />
          </label>
          <label className="flex flex-col gap-1.5 flex-[0_1_200px]">
            <span className="text-xs font-semibold text-slate-700">Status</span>
            <select value={status} onChange={e => setStatus(e.target.value as '' | CompanyStatus)} className={INPUT}>
              <option value="">All</option>
              {(Object.keys(COMPANY_STATUS_LABELS) as CompanyStatus[]).map(s => <option key={s} value={s}>{COMPANY_STATUS_LABELS[s]}</option>)}
            </select>
          </label>
        </div>
        {companies.length === 0 ? (
          <div className="px-5 pb-10 text-sm text-slate-500">
            No investments yet.{canManage && ' Click Add company to record your first one.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[1000px]">
              <thead>
                <tr className="bg-slate-50">
                  {columns.map((c, i) => (
                    <SortableHeader key={c.key} label={c.label} sortKey={c.key} activeKey={sortKey} dir={sortDir} onSort={toggleSort}
                      align={c.align} className={i === 0 ? 'px-5 py-3' : 'px-4 py-3'} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(c => {
                  const m = moic(c);
                  return (
                    <tr key={c.id} className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer" onClick={() => router.push(`/investments/${c.id}`)}>
                      <td className="px-5 py-3.5">
                        <Link href={`/investments/${c.id}`} className="block font-semibold text-slate-900 hover:text-[#1D4ED8]" onClick={e => e.stopPropagation()}>{c.name}</Link>
                        <span className="block text-xs text-slate-500">{[c.sector, c.location].filter(Boolean).join(' · ') || '—'}</span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-700">{c.latest_round ? ROUND_LABELS[c.latest_round] : '—'}</td>
                      <td className="px-4 py-3.5 text-slate-700 whitespace-nowrap">{fmtDate(c.first_date)}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums font-semibold text-slate-900">{v(usd0(c.invested))}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-slate-900">
                        {v(usd0(c.current_value))}
                        <span className="block text-[11px] text-slate-500">{c.marked ? `as of ${fmtDate(c.mark_date)}` : c.status === 'active' ? 'at cost' : ''}</span>
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{c.realized ? v(usd0(c.realized)) : <span className="text-slate-300">—</span>}</td>
                      <td className={`px-4 py-3.5 text-right tabular-nums font-semibold ${m == null ? 'text-slate-400' : m >= 1 ? 'text-emerald-700' : 'text-red-700'}`}>
                        {show ? fmtMoic(m) : MASK}
                      </td>
                      <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{c.ownership_pct != null ? `${c.ownership_pct.toFixed(2)}%` : '—'}</td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold ${STATUS_PILL[c.status]}`}>{COMPANY_STATUS_LABELS[c.status]}</span>
                      </td>
                    </tr>
                  );
                })}
                {rows.length === 0 && (
                  <tr><td colSpan={columns.length} className="px-5 py-8 text-sm text-slate-500">No companies match.</td></tr>
                )}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                    <td className="px-5 py-3.5" colSpan={3}>Total ({rows.length})</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">{v(usd0(rows.reduce((s, c) => s + c.invested, 0)))}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">{v(usd0(rows.reduce((s, c) => s + c.current_value, 0)))}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">{v(usd0(rows.reduce((s, c) => s + c.realized, 0)))}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums">
                      {show ? fmtMoic((() => { const i = rows.reduce((s, c) => s + c.invested, 0); return i ? rows.reduce((s, c) => s + totalValue(c), 0) / i : null; })()) : MASK}
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      {adding && (
        <Modal title="Add company" subtitle="Record a new portfolio company and, optionally, your first investment." onClose={() => setAdding(false)}>
          <form
            className="space-y-6"
            onSubmit={e => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              if (!withRound) for (const k of ['amount', 'investment_date']) fd.delete(k);
              setError('');
              start(async () => {
                const r = await addCompanyAction(fd);
                if (r.ok && r.id) router.push(`/investments/${r.id}`);
                else setError(r.error ?? 'Could not save.');
              });
            }}
          >
            <CompanyFields />
            <div className="border-t border-slate-100 pt-5 space-y-4">
              <label className="flex items-center gap-3">
                <input type="checkbox" checked={withRound} onChange={e => setWithRound(e.target.checked)} className="w-5 h-5 accent-[#1D4ED8]" />
                <span className="text-sm font-semibold text-slate-900">Also record the first investment</span>
              </label>
              {withRound && <RoundFields />}
            </div>
            {error && <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-3 py-2.5">{error}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setAdding(false)} className={BTN_SECONDARY}>Cancel</button>
              <button type="submit" disabled={pending} className={BTN_PRIMARY}>{pending ? 'Saving…' : 'Save company'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
