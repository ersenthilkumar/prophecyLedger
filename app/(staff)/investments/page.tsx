import { connection } from 'next/server';
import { getRoundBreakdown, listCompanies } from '@/lib/investments';
import { PageHeader } from '@/app/components/AppShell';
import InvestmentsView from './InvestmentsView';

export default async function InvestmentsPage() {
  await connection();
  let data: [Awaited<ReturnType<typeof listCompanies>>, Awaited<ReturnType<typeof getRoundBreakdown>>] | null = null;
  let msg = '';
  try {
    data = await Promise.all([listCompanies(), getRoundBreakdown()]);
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (!data) {
    const missing = /inv_/.test(msg) && /does not exist/.test(msg);
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        <PageHeader eyebrow="Investments" title="Company investments" />
        <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
          <h2 className="text-base font-bold text-slate-900">{missing ? 'Database setup required' : 'Could not load investments'}</h2>
          {missing && (
            <p className="mt-2 text-sm text-slate-600">
              Run <code className="bg-slate-100 px-1 rounded text-xs">scripts/migrations/2026-12-01-investments.sql</code> in the
              Neon SQL Editor, then reload this page.
            </p>
          )}
          <p className="mt-3 text-xs text-red-600 font-mono break-words">Database said: {msg}</p>
        </div>
      </div>
    );
  }

  const [companies, breakdown] = data;
  return <InvestmentsView companies={companies} breakdown={breakdown} />;
}
