import { getPendingSuggestionsCount } from '@/app/actions/import';
import { signOutAction } from '@/app/actions/auth';
import AppShell from '@/app/components/AppShell';
import { getCurrentUser, permissionsFor, ROLE_LABELS } from '@/lib/authz';
import { pendingApprovalCount } from '@/lib/approvals';

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();

  if (!user || !user.active) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md w-full text-center">
          <h1 className="font-display text-xl font-bold text-slate-900">
            {user ? 'Your account is deactivated' : 'Account not found'}
          </h1>
          <p className="mt-2 text-sm text-slate-600">Ask an administrator to restore your access.</p>
          <form action={signOutAction} className="mt-6">
            <button type="submit" className="h-11 px-5 rounded-[10px] bg-[#1D4ED8] text-white text-sm font-semibold">Sign out</button>
          </form>
        </div>
      </main>
    );
  }

  const [pendingImports, pendingApprovals] = await Promise.all([
    getPendingSuggestionsCount().catch(() => 0),
    pendingApprovalCount().catch(() => 0),
  ]);

  return (
    <AppShell
      user={{ id: user.id, name: user.name, role: user.role, roleLabel: ROLE_LABELS[user.role] }}
      perms={permissionsFor(user.role)}
      pendingImports={pendingImports}
      pendingApprovals={pendingApprovals}
    >
      {children}
    </AppShell>
  );
}
