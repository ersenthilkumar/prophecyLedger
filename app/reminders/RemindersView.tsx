'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { LogoMark } from '@/app/components/Logo';
import { previewReminder, sendReminders } from '@/app/actions/reminders';
import type { ReminderCandidate, SendResult } from '@/lib/reminders';

function currency(n: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
}

function shortMonth(yyyyMM: string) {
  const [y, m] = yyyyMM.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

function fmtDateTime(s: string) {
  return new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function RemindersView({ candidates, userEmail }: { candidates: ReminderCandidate[]; userEmail: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const sendable = candidates.filter(c => c.email);

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [note, setNote]         = useState('');
  const [testTo, setTestTo]     = useState(userEmail);
  const [results, setResults]   = useState<Map<number, SendResult>>(new Map());
  const [banner, setBanner]     = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview]   = useState<{ loanId: number; subject: string; html: string } | null>(null);

  const totalDue = candidates.reduce((s, c) => s + c.total_due, 0);
  const allSelected = sendable.length > 0 && sendable.every(c => selected.has(c.loan_id));

  function toggle(id: number) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(sendable.map(c => c.loan_id)));
  }

  function openPreview(loanId: number) {
    startTransition(async () => {
      const p = await previewReminder(loanId, note);
      if (p) setPreview({ loanId, ...p });
      else setBanner({ ok: false, text: 'No interest is due on that loan any more — refresh the page.' });
    });
  }

  function send(loanIds: number[]) {
    const targets = candidates.filter(c => loanIds.includes(c.loan_id));
    const names = targets.map(c => `${c.first_name} ${c.last_name} <${c.email}>`).join('\n');
    if (!confirm(`Send interest reminder to ${targets.length} borrower${targets.length !== 1 ? 's' : ''}?\n\n${names}`)) return;
    setBanner(null);
    startTransition(async () => {
      const res = await sendReminders(loanIds, { note });
      setResults(prev => new Map([...prev, ...res.map(r => [r.loan_id, r] as const)]));
      const sent = res.filter(r => r.ok).length;
      const failed = res.length - sent;
      setBanner({
        ok: failed === 0,
        text: `${sent} reminder${sent !== 1 ? 's' : ''} sent${failed ? ` · ${failed} failed (see rows)` : ''}.`,
      });
      setSelected(new Set());
      router.refresh();
    });
  }

  function sendTest(loanId: number) {
    if (!testTo.trim()) { setBanner({ ok: false, text: 'Enter an address to send the test to.' }); return; }
    setBanner(null);
    startTransition(async () => {
      const [r] = await sendReminders([loanId], { note, testTo });
      setBanner(r?.ok
        ? { ok: true, text: `Test email sent to ${r.to}. Nothing was sent to the borrower.` }
        : { ok: false, text: `Test failed: ${r?.error ?? 'unknown error'}` });
    });
  }

  return (
    <div className="min-h-screen bg-[#F2F5FB]">
      <header className="bg-gradient-to-r from-[#080F2A] via-[#0D1D5C] to-[#080F2A] shadow-xl border-b border-white/5">
        <div className="max-w-7xl mx-auto px-6 py-5 flex items-center gap-4">
          <Link href="/" className="flex items-center gap-1.5 text-indigo-300/60 hover:text-indigo-200 transition-colors text-sm font-medium">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            Dashboard
          </Link>
          <span className="text-indigo-300/20 text-lg">/</span>
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-400 to-indigo-600 flex items-center justify-center text-white"><LogoMark className="w-4 h-4" /></div>
            <div>
              <p className="text-white font-bold text-[15px] leading-none">Interest Reminders</p>
              <p className="text-indigo-300/50 text-[10px] mt-0.5 tracking-[0.15em] font-medium">EMAIL BORROWERS · MANUAL SEND</p>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 py-7 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          <KPI label="Loans with interest due" value={String(candidates.length)} border="border-l-amber-500" />
          <KPI label="Total interest due" value={currency(totalDue)} border="border-l-indigo-500" />
          <KPI label="Missing borrower email" value={String(candidates.length - sendable.length)} border="border-l-red-400" />
        </div>

        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-slate-500 mb-1.5">Optional note (added to every email)</label>
            <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
              placeholder="e.g. Please send payment via wire to the usual account by the 10th."
              className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none" />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1.5">Send tests to</label>
            <input type="email" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder="you@example.com"
              className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400" />
            <p className="text-[11px] text-slate-400 mt-1">&quot;Test&quot; on a row emails that borrower&apos;s reminder here instead.</p>
          </div>
        </div>

        {banner && (
          <div className={`rounded-xl px-4 py-3 text-sm font-semibold border ${banner.ok ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-red-50 border-red-100 text-red-600'}`}>
            {banner.text}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Borrowers with interest due</h2>
              <p className="text-xs text-slate-400 mt-0.5">Amounts are recalculated when you send.</p>
            </div>
            <button onClick={() => send([...selected])} disabled={isPending || selected.size === 0}
              className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-sm transition-colors">
              {isPending ? 'Working…' : `Send to selected (${selected.size})`}
            </button>
          </div>

          {candidates.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">No active loans have interest due. 🎉</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-50/80 border-b border-slate-100">
                    <th className="px-5 py-3.5 w-10">
                      <input type="checkbox" checked={allSelected} onChange={toggleAll} disabled={sendable.length === 0}
                        aria-label="Select all" className="accent-indigo-600" />
                    </th>
                    {['Borrower', 'Email', 'Interest due for', 'Total due', 'Last reminder', ''].map(h => (
                      <th key={h} className="text-left text-sm font-bold text-slate-700 px-4 py-3.5 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {candidates.map(c => {
                    const r = results.get(c.loan_id);
                    return (
                      <tr key={c.loan_id} className="border-b border-slate-50 hover:bg-indigo-50/30 align-top">
                        <td className="px-5 py-4">
                          <input type="checkbox" checked={selected.has(c.loan_id)} onChange={() => toggle(c.loan_id)}
                            disabled={!c.email} aria-label={`Select ${c.first_name} ${c.last_name}`} className="accent-indigo-600" />
                        </td>
                        <td className="px-4 py-4">
                          <p className="font-bold text-slate-800 whitespace-nowrap">{c.first_name} {c.last_name}</p>
                          <Link href={`/loans/${c.loan_id}`} className="font-mono text-[11px] text-indigo-500 hover:text-indigo-700">{c.loan_number}</Link>
                        </td>
                        <td className="px-4 py-4 text-xs">
                          {c.email
                            ? <span className="text-slate-600">{c.email}</span>
                            : <span className="text-red-500 font-semibold">No email — add one on the loan</span>}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex flex-wrap gap-1">
                            {c.months.map(m => (
                              <span key={m.month} className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 text-[11px] font-semibold whitespace-nowrap">
                                {shortMonth(m.month)} · {currency(m.due)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-4 font-black text-slate-900 whitespace-nowrap">{currency(c.total_due)}</td>
                        <td className="px-4 py-4 text-xs whitespace-nowrap">
                          {r ? (
                            r.ok
                              ? <span className="text-emerald-600 font-semibold">Sent just now</span>
                              : <span className="text-red-500 font-semibold" title={r.error}>Failed: {r.error}</span>
                          ) : c.last_reminder_at ? (
                            <span className={c.last_reminder_status === 'sent' ? 'text-slate-500' : 'text-red-500'}>
                              {c.last_reminder_status === 'sent' ? 'Sent' : 'Failed'} {fmtDateTime(c.last_reminder_at)}
                            </span>
                          ) : <span className="text-slate-300">Never</span>}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center justify-end gap-3 text-xs font-semibold whitespace-nowrap">
                            <button onClick={() => openPreview(c.loan_id)} disabled={isPending} className="text-slate-500 hover:text-indigo-600 disabled:opacity-50">Preview</button>
                            <button onClick={() => sendTest(c.loan_id)} disabled={isPending} className="text-slate-500 hover:text-indigo-600 disabled:opacity-50">Test</button>
                            <button onClick={() => send([c.loan_id])} disabled={isPending || !c.email} className="text-indigo-600 hover:text-indigo-800 disabled:opacity-40">Send</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-sm"
          onMouseDown={e => { if (e.target === e.currentTarget) setPreview(null); }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Preview</p>
                <p className="text-sm font-bold text-slate-800 truncate">{preview.subject}</p>
              </div>
              <button onClick={() => setPreview(null)} className="text-slate-400 hover:text-slate-600 p-1 rounded-lg" aria-label="Close preview">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <iframe title="Email preview" srcDoc={preview.html} sandbox="" className="flex-1 min-h-[420px] w-full border-0 bg-slate-50" />
            <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-100">
              <button onClick={() => sendTest(preview.loanId)} disabled={isPending}
                className="border border-slate-200 text-slate-600 text-sm font-semibold px-4 py-2 rounded-xl hover:bg-slate-50 disabled:opacity-50">
                Send test
              </button>
              <button onClick={() => { const id = preview.loanId; setPreview(null); send([id]); }}
                disabled={isPending || !candidates.find(c => c.loan_id === preview.loanId)?.email}
                className="bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold px-4 py-2 rounded-xl disabled:opacity-40">
                Send to borrower
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KPI({ label, value, border }: { label: string; value: string; border: string }) {
  return (
    <div className={`bg-white rounded-2xl p-5 shadow-sm border border-slate-100 border-l-4 ${border}`}>
      <p className="text-[10.5px] font-bold text-slate-400 uppercase tracking-[0.1em]">{label}</p>
      <p className="text-xl font-black text-slate-800 mt-1 leading-none">{value}</p>
    </div>
  );
}
