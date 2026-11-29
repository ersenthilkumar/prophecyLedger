'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import { usePermissions } from '@/app/components/PermissionsContext';
import { approveRequest, cancelRequest, rejectRequest } from '@/app/actions/approvals';
import type { ApprovalRequest, ApprovalStatus, ApprovalType } from '@/lib/approvals';

const BTN_PRIMARY = 'h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-50';
const BTN_SECONDARY = 'h-11 px-4 rounded-[10px] border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors disabled:opacity-50';

const TYPE_PILL: Record<ApprovalType, string> = {
  'loan.create': 'bg-blue-100 text-blue-800',
  'loan.edit_terms': 'bg-violet-100 text-violet-800',
  'loan.status': 'bg-violet-100 text-violet-800',
  'payment.record': 'bg-emerald-100 text-emerald-800',
  'payment.waive_fee': 'bg-amber-100 text-amber-800',
  'payment.edit': 'bg-orange-100 text-orange-800',
  'payment.delete': 'bg-red-100 text-red-800',
};

const STATUS_PILL: Record<ApprovalStatus, string> = {
  pending: 'bg-blue-100 text-blue-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-red-100 text-red-800',
  cancelled: 'bg-slate-100 text-slate-700',
  failed: 'bg-amber-100 text-amber-800',
};

const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);

function fmtDateTime(s: string | null) {
  if (!s) return '—';
  return new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function relative(s: string) {
  const mins = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

export default function ApprovalsView({
  pending, decided, currentUserId, typeLabels,
}: {
  pending: ApprovalRequest[];
  decided: ApprovalRequest[];
  currentUserId: number;
  typeLabels: Record<ApprovalType, string>;
}) {
  const router = useRouter();
  const { can } = usePermissions();
  const canDecide = can('approvals.decide');
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [selectedId, setSelectedId] = useState<number | null>(pending[0]?.id ?? null);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isPending, startTransition] = useTransition();

  const selected = pending.find(r => r.id === selectedId) ?? null;
  const ownRequest = selected ? selected.requested_by === currentUserId : false;

  function select(id: number) {
    setSelectedId(id);
    setComment('');
    setError('');
  }

  function decide(kind: 'approve' | 'reject' | 'cancel') {
    if (!selected) return;
    if (kind === 'reject' && !comment.trim()) {
      setError('Add a comment explaining why you are rejecting this request.');
      return;
    }
    setError('');
    setNotice('');
    const id = selected.id;
    startTransition(async () => {
      const res = kind === 'approve' ? await approveRequest(id, comment)
        : kind === 'reject' ? await rejectRequest(id, comment)
        : await cancelRequest(id);
      if (res.ok) {
        setNotice(kind === 'approve' ? `Request #${id} approved and applied.` : kind === 'reject' ? `Request #${id} rejected.` : `Request #${id} cancelled.`);
        setSelectedId(null);
        setComment('');
        router.refresh();
      } else {
        setError(res.error ?? 'Something went wrong.');
      }
    });
  }

  const tabClass = (active: boolean) =>
    `min-h-11 px-4 -mb-px border-b-2 text-sm font-semibold transition-colors ${active ? 'border-[#1D4ED8] text-[#1D4ED8]' : 'border-transparent text-slate-600 hover:text-slate-900'}`;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Controls"
        title="Approvals"
        subtitle="Money-moving and terms-changing actions by some roles need a second person's approval. Nothing is applied until approved."
      />

      {notice && (
        <div role="status" className="rounded-xl px-4 py-3 text-sm font-semibold border bg-emerald-50 border-emerald-100 text-emerald-700">{notice}</div>
      )}

      <div className="flex gap-1 border-b border-slate-200" role="group" aria-label="Approval views">
        <button type="button" aria-pressed={tab === 'pending'} onClick={() => setTab('pending')} className={tabClass(tab === 'pending')}>
          Pending ({pending.length})
        </button>
        <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')} className={tabClass(tab === 'history')}>
          History
        </button>
      </div>

      {tab === 'pending' ? (
        pending.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-[14px] py-16 text-center text-sm text-slate-500">
            Nothing is waiting for approval.
          </div>
        ) : (
          <div className="flex flex-wrap gap-4 items-start">
            <section aria-label="Pending requests" className="flex-[1_1_380px] min-w-0 bg-white border border-slate-200 rounded-[14px] overflow-hidden">
              {pending.map(r => {
                const active = r.id === selectedId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => select(r.id)}
                    aria-pressed={active}
                    className={`w-full flex flex-wrap items-center gap-3 px-5 py-3.5 text-left border-t border-slate-100 first:border-t-0 transition-colors ${
                      active ? 'bg-blue-50 shadow-[inset_3px_0_0_#1D4ED8]' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold whitespace-nowrap ${TYPE_PILL[r.type] ?? 'bg-slate-100 text-slate-700'}`}>
                      {typeLabels[r.type] ?? r.type}
                    </span>
                    <span className="flex-[1_1_160px] min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">{r.summary}</span>
                      <span className="block mt-0.5 text-xs text-slate-500" title={fmtDateTime(r.requested_at)}>
                        {r.requested_by_name ?? 'Unknown'} · {relative(r.requested_at)}
                        {r.requested_by === currentUserId && ' · your request'}
                      </span>
                    </span>
                    <span className="text-sm font-bold text-slate-900">{r.amount != null ? usd(r.amount) : '—'}</span>
                  </button>
                );
              })}
            </section>

            <section aria-labelledby="detail-h" className="flex-[1.3_1_440px] min-w-0 bg-white border border-slate-200 rounded-[14px] p-6 flex flex-col gap-5">
              {!selected ? (
                <p className="text-sm text-slate-500">Select a request to review it.</p>
              ) : (
                <>
                  <div className="flex flex-wrap justify-between gap-3 items-start">
                    <div className="min-w-0">
                      <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold ${TYPE_PILL[selected.type] ?? 'bg-slate-100 text-slate-700'}`}>
                        {typeLabels[selected.type] ?? selected.type}
                      </span>
                      <h2 id="detail-h" className="mt-2.5 text-xl font-bold text-slate-900">{selected.summary}</h2>
                      <p className="mt-1 text-[13px] text-slate-600">
                        Request #{selected.id} · requested by {selected.requested_by_name ?? 'Unknown'} · {fmtDateTime(selected.requested_at)}
                      </p>
                    </div>
                    {selected.loan_id && (
                      <Link href={`/loans/${selected.loan_id}`} className="text-[13px] font-semibold text-[#1D4ED8] hover:text-[#1E3A8A]">
                        Open loan{selected.loan_number ? ` ${selected.loan_number}` : ''} →
                      </Link>
                    )}
                  </div>

                  {selected.changes.length > 0 && (
                    <div className="border border-slate-200 rounded-xl overflow-x-auto">
                      <table className="w-full text-sm min-w-[420px]">
                        <thead>
                          <tr className="bg-slate-50 text-left">
                            <th scope="col" className="px-3.5 py-2.5 text-[13px] font-bold text-slate-700">Field</th>
                            <th scope="col" className="px-3.5 py-2.5 text-[13px] font-bold text-slate-700">Before</th>
                            <th scope="col" className="px-3.5 py-2.5 text-[13px] font-bold text-slate-700">After</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selected.changes.map((c, i) => (
                            <tr key={i} className="border-t border-slate-100">
                              <td className="px-3.5 py-3 text-slate-600">{c.field}</td>
                              <td className="px-3.5 py-3 text-red-800 line-through">{c.before}</td>
                              <td className="px-3.5 py-3 text-emerald-800 font-bold">{c.after}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="bg-slate-50 rounded-xl px-4 py-3.5">
                    <p className="text-xs font-bold text-slate-700">Reason from requester</p>
                    <p className="mt-1.5 text-sm text-slate-900 whitespace-pre-line">{selected.reason || 'No reason given.'}</p>
                  </div>

                  {ownRequest ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-sm text-slate-600">Waiting for another approver. You cannot approve your own request.</p>
                      <button type="button" disabled={isPending} onClick={() => decide('cancel')} className={BTN_SECONDARY}>
                        Cancel request
                      </button>
                    </div>
                  ) : canDecide ? (
                    <>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-[13px] font-semibold text-slate-700">Comment (required to reject)</span>
                        <textarea
                          rows={3}
                          value={comment}
                          onChange={e => setComment(e.target.value)}
                          placeholder="Add context for the audit log"
                          className="border border-slate-300 rounded-[10px] px-3 py-2.5 text-sm text-slate-900 resize-y focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                        />
                      </label>
                      <div className="flex flex-wrap gap-2.5 justify-end">
                        <button type="button" disabled={isPending} onClick={() => decide('reject')}
                          className="h-11 px-4 rounded-[10px] border border-red-300 bg-white text-red-700 text-sm font-semibold hover:bg-red-50 transition-colors disabled:opacity-50">
                          Reject
                        </button>
                        <button type="button" disabled={isPending} onClick={() => decide('approve')} className={BTN_PRIMARY}>
                          {isPending ? 'Working…' : 'Approve & apply'}
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-slate-600">Your role can view requests but not approve them.</p>
                  )}

                  {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
                  <p className="text-xs text-slate-500">Every decision is written to the audit log with the comment.</p>
                </>
              )}
            </section>
          </div>
        )
      ) : (
        <section aria-label="Decided requests" className="bg-white border border-slate-200 rounded-[14px]">
          {decided.length === 0 ? (
            <p className="py-16 text-center text-sm text-slate-500">No decided requests yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[860px]">
                <thead>
                  <tr className="bg-slate-50 text-left">
                    <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Request</th>
                    <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Status</th>
                    <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Requested by</th>
                    <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Decided by</th>
                    <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Comment</th>
                    <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Decided</th>
                  </tr>
                </thead>
                <tbody>
                  {decided.map(r => (
                    <tr key={r.id} className="border-t border-slate-100 align-top">
                      <td className="px-5 py-3.5">
                        <span className="block font-semibold text-slate-900">{r.summary}</span>
                        <span className="block mt-0.5 text-xs text-slate-500">
                          #{r.id} · {typeLabels[r.type] ?? r.type}
                          {r.loan_id && <> · <Link href={`/loans/${r.loan_id}`} className="text-[#1D4ED8] hover:text-[#1E3A8A]">{r.loan_number ?? 'loan'}</Link></>}
                        </span>
                      </td>
                      <td className="px-4 py-3.5">
                        <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold capitalize ${STATUS_PILL[r.status] ?? 'bg-slate-100 text-slate-700'}`}
                          title={r.status === 'failed' && r.error ? r.error : undefined}>
                          {r.status}
                        </span>
                        {r.status === 'failed' && r.error && <span className="block mt-1 text-xs text-amber-800 max-w-[220px]">{r.error}</span>}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600">{r.requested_by_name ?? '—'}</td>
                      <td className="px-4 py-3.5 text-slate-600">{r.decided_by_name ?? '—'}</td>
                      <td className="px-4 py-3.5 text-slate-600 max-w-[260px]">{r.decision_comment || '—'}</td>
                      <td className="px-5 py-3.5 text-slate-600 whitespace-nowrap">{fmtDateTime(r.decided_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
