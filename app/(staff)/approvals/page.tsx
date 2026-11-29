import { connection } from 'next/server';
import { getCurrentUser } from '@/lib/authz';
import { APPROVAL_TYPE_LABELS, listApprovals, type ApprovalRequest } from '@/lib/approvals';
import { PageHeader } from '@/app/components/AppShell';
import ApprovalsView from './ApprovalsView';

export default async function ApprovalsPage() {
  await connection();
  const user = await getCurrentUser();

  let pending: ApprovalRequest[] | null = null;
  let decided: ApprovalRequest[] = [];
  let msg = '';
  try {
    [pending, decided] = await Promise.all([listApprovals('pending'), listApprovals('decided', 50)]);
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  if (pending) {
    return (
      <ApprovalsView
        pending={pending}
        decided={decided}
        currentUserId={user?.id ?? 0}
        typeLabels={APPROVAL_TYPE_LABELS}
      />
    );
  }

  const missing = msg.includes('approval_requests') && msg.includes('does not exist');
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader eyebrow="Controls" title="Approvals" />
      <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
        <h2 className="text-base font-bold text-slate-900">{missing ? 'Database setup required' : 'Could not load approvals'}</h2>
        {missing ? (
          <p className="mt-2 text-sm text-slate-600">
            Run <code className="bg-slate-100 px-1 rounded text-xs">scripts/migrations/2026-11-30-phase2-roles-approvals-audit.sql</code> in
            the Neon SQL Editor, then reload this page.
          </p>
        ) : (
          <p className="mt-2 text-sm text-red-600 font-mono break-words">{msg}</p>
        )}
      </div>
    </div>
  );
}
