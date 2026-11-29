import { connection } from 'next/server';
import { getCurrentUser, modeFor, PERMS, PERM_LABELS, ROLES, ROLE_LABELS } from '@/lib/authz';
import { listTeam, type TeamMember } from '@/app/actions/team';
import { PageHeader } from '@/app/components/AppShell';
import TeamView, { type MatrixRow } from './TeamView';

export default async function TeamPage() {
  await connection();
  const user = await getCurrentUser();
  if (!user || modeFor(user.role, 'users.manage') === 'deny') {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
        <PageHeader eyebrow="Controls" title="Team" />
        <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
          <h2 className="text-base font-bold text-slate-900">You don&apos;t have access to team management</h2>
          <p className="mt-2 text-sm text-slate-600">Only administrators can invite users and change roles.</p>
        </div>
      </div>
    );
  }

  let team: TeamMember[] | null = null;
  let msg = '';
  try {
    team = await listTeam();
  } catch (e: unknown) {
    msg = e instanceof Error ? e.message : String(e);
  }

  // Computed here: lib/authz imports server-only modules, so the client gets plain data
  const matrix: MatrixRow[] = PERMS.map(p => ({
    perm: p,
    label: PERM_LABELS[p],
    modes: ROLES.map(r => modeFor(r, p)),
  }));
  const roles = ROLES.map(r => ({ value: r, label: ROLE_LABELS[r] }));

  if (team) {
    return <TeamView team={team} currentUserId={user.id} roles={roles} matrix={matrix} />;
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader eyebrow="Controls" title="Team" />
      <div className="bg-white border border-slate-200 rounded-[14px] p-6 max-w-2xl">
        <h2 className="text-base font-bold text-slate-900">Could not load the team</h2>
        <p className="mt-2 text-sm text-slate-600">
          If this mentions a missing column (role, active), run{' '}
          <code className="bg-slate-100 px-1 rounded text-xs">scripts/migrations/2026-11-30-phase2-roles-approvals-audit.sql</code>.
        </p>
        <p className="mt-2 text-sm text-red-600 font-mono break-words">{msg}</p>
      </div>
    </div>
  );
}
