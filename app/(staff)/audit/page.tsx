import Link from 'next/link';
import { connection } from 'next/server';
import { getCurrentUser, modeFor } from '@/lib/authz';
import { getAuditLog, type AuditEntry } from '@/lib/audit';
import { PageHeader } from '@/app/components/AppShell';

const ACTION_FILTERS: { value: string; label: string }[] = [
  { value: '', label: 'All actions' },
  { value: 'payment', label: 'Payments' },
  { value: 'loan', label: 'Loans' },
  { value: 'borrower', label: 'Borrowers' },
  { value: 'approval', label: 'Approvals' },
  { value: 'user', label: 'Users' },
  { value: 'bank', label: 'Bank imports' },
  { value: 'rent', label: 'Rent' },
  { value: 'reminders', label: 'Reminders' },
  { value: 'report', label: 'Report exports' },
  { value: 'tax', label: 'Tax forms' },
  { value: 'investment', label: 'Investments' },
];

const PILL: Record<string, string> = {
  payment: 'bg-emerald-100 text-emerald-800',
  loan: 'bg-blue-100 text-blue-800',
  borrower: 'bg-blue-100 text-blue-800',
  approval: 'bg-violet-100 text-violet-800',
  user: 'bg-slate-100 text-slate-700',
  bank: 'bg-teal-100 text-teal-800',
  rent: 'bg-orange-100 text-orange-800',
  reminders: 'bg-amber-100 text-amber-800',
  report: 'bg-sky-100 text-sky-800',
  tax: 'bg-indigo-100 text-indigo-800',
  investment: 'bg-lime-100 text-lime-800',
};

function humanize(action: string) {
  const [, verb = action] = action.split('.');
  const noun = action.split('.')[0];
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} · ${verb.replace(/_/g, ' ')}`;
}

function fmtDateTime(s: string) {
  return new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function first(v: string | string[] | undefined) {
  return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader eyebrow="Controls" title="Audit log" />
      <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
        <h2 className="text-base font-bold text-slate-900">{title}</h2>
        <div className="mt-2 text-sm text-slate-600">{children}</div>
      </div>
    </div>
  );
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await connection();
  const user = await getCurrentUser();
  if (!user || modeFor(user.role, 'audit.view') === 'deny') {
    return <Notice title="You don't have access to the audit log">Ask an administrator if you need to review the change history.</Notice>;
  }

  const sp = await searchParams;
  const actor = first(sp.actor);
  const action = first(sp.action);
  const loanParam = first(sp.loan);
  const loanId = loanParam && /^\d+$/.test(loanParam) ? parseInt(loanParam) : undefined;

  let entries: AuditEntry[] | null = null;
  let msg = '';
  try {
    entries = await getAuditLog({ actor, action, loanId, limit: 300 });
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (!entries) {
    const missing = msg.includes('audit_log') && msg.includes('does not exist');
    return missing ? (
      <Notice title="Database setup required">
        Run <code className="bg-slate-100 px-1 rounded text-xs">scripts/migrations/2026-11-30-phase2-roles-approvals-audit.sql</code> in
        the Neon SQL Editor, then reload this page.
      </Notice>
    ) : (
      <Notice title="Could not load the audit log"><span className="text-red-600 font-mono break-words">{msg}</span></Notice>
    );
  }

  const filtered = !!(actor || action || loanId);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Controls"
        title="Audit log"
        subtitle="Every change, who made it, and who approved it. Most recent first."
      />

      <form method="get" className="bg-white border border-slate-200 rounded-[14px] p-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1.5 flex-[1_1_220px]">
          <span className="text-xs font-semibold text-slate-700">Person</span>
          <input type="text" name="actor" defaultValue={actor ?? ''} placeholder="Name contains…"
            className="h-11 border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]" />
        </label>
        <label className="flex flex-col gap-1.5 flex-[1_1_200px]">
          <span className="text-xs font-semibold text-slate-700">Action</span>
          <select name="action" defaultValue={action ?? ''}
            className="h-11 border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]">
            {ACTION_FILTERS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </label>
        {loanId && <input type="hidden" name="loan" value={loanId} />}
        <button type="submit" className="h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors">Apply</button>
        {filtered && (
          <Link href="/audit" className="h-11 px-4 inline-flex items-center rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50">
            Clear
          </Link>
        )}
        {loanId && <p className="w-full text-xs text-slate-500">Showing entries for loan #{loanId}.</p>}
      </form>

      <section aria-label="Audit entries" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4 text-[13px] text-slate-600">
          {entries.length} entr{entries.length === 1 ? 'y' : 'ies'}{entries.length === 300 ? ' (latest 300)' : ''}
        </div>
        {entries.length === 0 ? (
          <p className="px-5 pb-8 text-sm text-slate-500">No entries match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">When</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Who</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Action</th>
                  <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Summary</th>
                  <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Loan</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(e => {
                  const changes = Array.isArray(e.details?.changes) ? e.details!.changes : [];
                  const noun = e.action.split('.')[0];
                  return (
                    <tr key={e.id} className="border-t border-slate-100 align-top">
                      <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">{fmtDateTime(e.at)}</td>
                      <td className="px-4 py-3.5">
                        <span className="block font-semibold text-slate-900">{e.actor_name ?? 'System'}</span>
                        {e.actor_role && <span className="block text-xs text-slate-500">{e.actor_role}</span>}
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold whitespace-nowrap ${PILL[noun] ?? 'bg-slate-100 text-slate-700'}`}>
                          {humanize(e.action)}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-slate-900">
                        {e.summary}
                        {changes.length > 0 && (
                          <details className="mt-1.5">
                            <summary className="cursor-pointer text-xs font-semibold text-[#1D4ED8]">
                              {changes.length} change{changes.length !== 1 ? 's' : ''}
                            </summary>
                            <ul className="mt-1.5 space-y-0.5 text-xs text-slate-600">
                              {changes.map((c, i) => (
                                <li key={i}>
                                  <span className="font-semibold text-slate-700">{c.field}:</span> {c.before} → {c.after}
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        {e.loan_id ? (
                          <Link href={`/loans/${e.loan_id}`} className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">#{e.loan_id}</Link>
                        ) : <span className="text-slate-300">—</span>}
                      </td>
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
