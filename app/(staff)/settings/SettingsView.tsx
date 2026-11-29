'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { PageHeader } from '@/app/components/AppShell';
import { usePermissions } from '@/app/components/PermissionsContext';
import { importStatement, type ImportResult, type StatementUpload } from '@/app/actions/import';

function fmt(dateStr: string | null) {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

export default function SettingsView({
  uploads,
}: {
  uploads: StatementUpload[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<ImportResult | null>(null);
  const canImport = usePermissions().can('bank.manage');

  function handleSubmit(formData: FormData) {
    setResult(null);
    startTransition(async () => {
      const r = await importStatement(formData);
      setResult(r);
      router.refresh();
    });
  }

  return (
    <div>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        <PageHeader eyebrow="Settings" title="Settings" subtitle="Import bank statements to auto-match incoming interest payments." />

        {/* Upload card */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-slate-100 flex items-center gap-3">
            <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center">
              <svg className="w-4 h-4 text-indigo-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">Import Bank Statement</p>
              <p className="text-xs text-slate-400">Upload a Chase activity export (.csv / .tsv) to match deposits to active loans.</p>
            </div>
          </div>

          <div className="px-6 py-6 space-y-4">
            <form action={handleSubmit} className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                name="file"
                accept=".csv,.tsv,.txt"
                required
                disabled={pending || !canImport}
                className="text-sm text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-sm file:font-bold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 cursor-pointer disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={pending || !canImport}
                className="bg-[#1D4ED8] hover:bg-[#1E3A8A] disabled:opacity-60 active:scale-[0.98] transition-all text-white font-bold text-sm px-5 py-2.5 rounded-xl shadow-sm"
              >
                {pending ? 'Importing…' : 'Import'}
              </button>
            </form>
            {!canImport && <p className="text-xs text-slate-500">Your role can’t import statements. Ask a servicer, credit officer or administrator.</p>}

            {result && (result.ok ? (
              <div className="px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-100 text-xs text-emerald-700">
                Parsed <strong>{result.parsed}</strong> transactions ·{' '}
                imported <strong>{result.imported}</strong> deposit{result.imported !== 1 ? 's' : ''} ·{' '}
                matched <strong>{result.matched}</strong> to loans.
                {result.imported > 0 && (
                  <> {' '}<Link href="/suggestions" className="font-bold underline hover:text-emerald-900">Review →</Link></>
                )}
              </div>
            ) : (
              <div className="px-4 py-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700">
                {result.error}
              </div>
            ))}

            <div className="pt-2 border-t border-slate-100">
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest mb-2">Confidence ladder</p>
              <ul className="space-y-1.5">
                {[
                  { badge: 'High',   color: 'bg-emerald-100 text-emerald-700', text: 'Loan number (PC-…) in memo, OR borrower\'s first + last name in memo' },
                  { badge: 'Medium', color: 'bg-amber-100 text-amber-700',     text: 'Borrower last name in memo + amount within 3% of monthly interest' },
                  { badge: 'Low',    color: 'bg-orange-100 text-orange-700',   text: 'Amount within 3% of monthly interest, no name match' },
                  { badge: 'None',   color: 'bg-slate-100 text-slate-500',     text: 'No match — assign manually or dismiss' },
                ].map(({ badge, color, text }) => (
                  <li key={badge} className="flex items-start gap-2.5">
                    <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold ${color}`}>{badge}</span>
                    <p className="text-xs text-slate-500 leading-relaxed">{text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>

        {/* Recent uploads */}
        {uploads.length > 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Recent Uploads</p>
              <Link href="/suggestions" className="text-xs font-bold text-indigo-600 hover:text-indigo-800">
                View suggestions →
              </Link>
            </div>
            <ul className="divide-y divide-slate-100">
              {uploads.map(u => (
                <li key={u.id} className="px-6 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-700 truncate">{u.filename}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">{fmt(u.uploaded_at)}</p>
                  </div>
                  <div className="text-right text-[11px] text-slate-500 shrink-0">
                    <p><strong className="text-slate-700">{u.imported_count}</strong> imported · <strong className="text-slate-700">{u.matched_count}</strong> matched</p>
                    <p className="text-slate-400 mt-0.5">{u.txn_count} txns parsed</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </main>
    </div>
  );
}
