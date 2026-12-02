import { connection } from 'next/server';
import { getCurrentUser, modeFor } from '@/lib/authz';
import { parseYear } from '@/lib/reports';
import { getCandidates, getLender, listForms, missingLenderFields } from '@/lib/tax1098';
import { PageHeader } from '@/app/components/AppShell';
import TaxFormsView from './TaxFormsView';

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader eyebrow="Reports" title="Form 1098" />
      <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        <div className="mt-2 text-sm text-slate-600">{children}</div>
      </div>
    </div>
  );
}

export default async function TaxFormsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await connection();
  const user = await getCurrentUser();
  if (!user || modeFor(user.role, 'tax.manage') === 'deny') {
    return <Notice title="You don't have access to tax forms">Ask an administrator if you need to prepare Form 1098s.</Notice>;
  }

  const sp = await searchParams;
  const raw = Array.isArray(sp.year) ? sp.year[0] : sp.year;
  const year = parseYear(raw);

  let data: [Awaited<ReturnType<typeof getLender>>, Awaited<ReturnType<typeof getCandidates>>, Awaited<ReturnType<typeof listForms>>] | null = null;
  let msg = '';
  try {
    data = await Promise.all([getLender(), getCandidates(year), listForms(year)]);
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (!data) {
    const missing = /tax_forms|app_settings|borrower_type/.test(msg) && /does not exist/.test(msg);
    return missing ? (
      <Notice title="Database setup required">
        Run <code className="bg-slate-100 px-1 rounded text-xs">scripts/migrations/2026-12-01-tax-forms-1098.sql</code> in
        the Neon SQL Editor, then reload this page.
        <span className="block mt-3 text-xs text-red-600 font-mono break-words">Database said: {msg}</span>
      </Notice>
    ) : (
      <Notice title="Could not load tax forms"><span className="text-red-600 font-mono break-words">{msg}</span></Notice>
    );
  }

  const [lender, candidates, forms] = data;
  return (
    <TaxFormsView
      year={year}
      lender={lender}
      lenderMissing={missingLenderFields(lender)}
      candidates={candidates}
      forms={forms}
    />
  );
}
