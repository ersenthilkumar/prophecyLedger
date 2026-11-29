import Link from 'next/link';
import { connection } from 'next/server';
import { getCurrentUser, modeFor } from '@/lib/authz';
import { getInterestSummary, getPaymentYears, parseYear, type InterestSummary } from '@/lib/reports';
import { PageHeader } from '@/app/components/AppShell';

function usd(n: number) {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

function first(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-[14px] p-5">
      <p className="text-xs font-semibold text-slate-600 tracking-[0.06em] uppercase">{label}</p>
      <p className="mt-2 font-display text-2xl font-bold text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await connection();
  const sp = await searchParams;
  const year = parseYear(first(sp.year));

  const [user, years] = await Promise.all([getCurrentUser(), getPaymentYears()]);
  const canExport = !!user && modeFor(user.role, 'reports.export') === 'allow';
  if (!years.includes(year)) years.push(year);
  years.sort((a, b) => b - a);

  let summary: InterestSummary | null = null;
  let error = '';
  try {
    summary = await getInterestSummary(year);
  } catch (e: unknown) {
    error = e instanceof Error ? e.message : String(e);
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="Year-end interest summary"
        subtitle="Interest, late fees and principal received from each borrower, by payment date (cash basis)."
        actions={
          <>
            <form method="get" className="flex items-center gap-2">
              <label htmlFor="year" className="text-sm font-semibold text-slate-700">Tax year</label>
              <select id="year" name="year" defaultValue={year}
                className="h-11 border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]">
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <button type="submit" className="h-11 px-4 rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50">
                Show
              </button>
            </form>
            {canExport && summary && summary.rows.length > 0 && (
              <a href={`/reports/export?year=${year}`} download
                className="h-11 px-4 inline-flex items-center rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors">
                Download CSV
              </a>
            )}
          </>
        }
      />

      {!summary ? (
        <div className="bg-white border border-slate-200 rounded-[14px] p-6">
          <h2 className="text-base font-bold text-slate-900">Could not load the report</h2>
          <p className="mt-2 text-sm text-red-600 font-mono break-words">{error}</p>
        </div>
      ) : (
        <>
          <section aria-label="Totals" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label={`Interest received ${year}`} value={usd(summary.totals.interest)} hint={`${summary.rows.length} borrower${summary.rows.length !== 1 ? 's' : ''}`} />
            <Stat label="Late fees received" value={usd(summary.totals.late_fees)} />
            <Stat label="Principal received" value={usd(summary.totals.principal)} />
            <Stat label="Total received" value={usd(summary.totals.total)} hint={`${summary.totals.payments} payment${summary.totals.payments !== 1 ? 's' : ''}`} />
          </section>

          <section aria-label="Interest by borrower" className="bg-white border border-slate-200 rounded-[14px]">
            {summary.rows.length === 0 ? (
              <p className="px-5 py-8 text-sm text-slate-500">No payments were recorded in {year}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[960px]">
                  <thead>
                    <tr className="bg-slate-50 text-left">
                      <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Borrower</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Mailing address</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Loans</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Payments</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Interest</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Late fees</th>
                      <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700 text-right">Principal</th>
                      <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700 text-right">Total received</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.rows.map(r => {
                      const cityLine = [r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
                      return (
                        <tr key={r.borrower_id} className="border-t border-slate-100 align-top">
                          <td className="px-5 py-3.5">
                            <span className="block font-semibold text-slate-900">{r.borrower}</span>
                            {r.coborrower && <span className="block text-xs text-slate-500">with {r.coborrower}</span>}
                          </td>
                          <td className="px-4 py-3.5 text-slate-700">
                            {r.address || cityLine ? (
                              <>
                                {r.address && <span className="block">{r.address}</span>}
                                {cityLine && <span className="block text-xs text-slate-500">{cityLine}</span>}
                              </>
                            ) : <span className="text-amber-700 text-xs font-semibold">Address missing</span>}
                          </td>
                          <td className="px-4 py-3.5 text-slate-700">{r.loans}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{r.payments}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums font-bold text-slate-900">{usd(r.interest)}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{r.late_fees ? usd(r.late_fees) : <span className="text-slate-300">—</span>}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{r.principal ? usd(r.principal) : <span className="text-slate-300">—</span>}</td>
                          <td className="px-5 py-3.5 text-right tabular-nums text-slate-900">{usd(r.total)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-900">
                      <td className="px-5 py-3.5" colSpan={3}>Total</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{summary.totals.payments}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{usd(summary.totals.interest)}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{usd(summary.totals.late_fees)}</td>
                      <td className="px-4 py-3.5 text-right tabular-nums">{usd(summary.totals.principal)}</td>
                      <td className="px-5 py-3.5 text-right tabular-nums">{usd(summary.totals.total)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          <p className="text-xs text-slate-500 max-w-3xl">
            Amounts are what was recorded on each payment, counted in the year it was received. Interest for December that was
            paid in January counts in the following year. Use this to prepare Form 1098 or your own tax filings, and confirm
            which borrowers need a form with your accountant. SSNs are never shown or exported.
            {user && modeFor(user.role, 'tax.manage') !== 'deny' && (
              <> To prepare, review and send the forms themselves, go to <Link href={`/tax-forms?year=${year}`} className="font-semibold text-[#1D4ED8]">Form 1098</Link>.</>
            )}
          </p>
        </>
      )}
    </div>
  );
}
