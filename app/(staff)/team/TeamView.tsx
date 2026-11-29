'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/app/components/AppShell';
import { changeRole, inviteUser, resendInvite, setUserActive, type TeamMember } from '@/app/actions/team';
import type { Mode, Perm, Role } from '@/lib/authz';

export type MatrixRow = { perm: Perm; label: string; modes: Mode[] };

const BTN_PRIMARY = 'h-11 px-4 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E3A8A] text-white text-sm font-semibold transition-colors disabled:opacity-50';
const INPUT = 'h-11 border border-slate-300 rounded-[10px] px-3 text-sm text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]';

function fmtDateTime(s: string | null) {
  if (!s) return 'Never';
  return new Date(s).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function TeamView({
  team, currentUserId, roles, matrix,
}: {
  team: TeamMember[];
  currentUserId: number;
  roles: { value: Role; label: string }[];
  matrix: MatrixRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [banner, setBanner] = useState<{ ok: boolean; text: string } | null>(null);
  const roleLabel = (r: Role) => roles.find(x => x.value === r)?.label ?? r;

  function handle(res: { ok: boolean; error?: string; message?: string }, fallback?: string) {
    if (res.ok) {
      if (res.message || fallback) setBanner({ ok: true, text: res.message ?? fallback! });
      router.refresh();
    } else {
      setBanner({ ok: false, text: res.error ?? 'Something went wrong.' });
    }
  }

  function onInvite(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setBanner(null);
    startTransition(async () => {
      const res = await inviteUser(fd);
      handle(res);
      if (res.ok) form.reset();
    });
  }

  function onRole(u: TeamMember, role: Role) {
    if (role === u.role) return;
    if (!confirm(`Change ${u.name}'s role from ${roleLabel(u.role)} to ${roleLabel(role)}?`)) {
      router.refresh();
      return;
    }
    setBanner(null);
    startTransition(async () => handle(await changeRole(u.id, role), `${u.name} is now ${roleLabel(role)}.`));
  }

  function onActive(u: TeamMember, active: boolean) {
    if (!confirm(active ? `Reactivate ${u.name}?` : `Deactivate ${u.name}? They will be blocked from signing in immediately.`)) return;
    setBanner(null);
    startTransition(async () => handle(await setUserActive(u.id, active), `${u.name} ${active ? 'reactivated' : 'deactivated'}.`));
  }

  function onResend(u: TeamMember) {
    setBanner(null);
    startTransition(async () => handle(await resendInvite(u.id)));
  }

  const pill = (m: Mode) =>
    m === 'allow' ? <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">Allowed</span>
    : m === 'request' ? <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">Needs approval</span>
    : <span className="text-slate-400" aria-label="Not allowed">—</span>;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-7 space-y-6">
      <PageHeader
        eyebrow="Controls"
        title="Team"
        subtitle="Invite staff, set their role, and remove access. Role changes take effect immediately."
      />

      {banner && (
        <div role="status" className={`rounded-xl px-4 py-3 text-sm font-semibold border ${banner.ok ? 'bg-emerald-50 border-emerald-100 text-emerald-700' : 'bg-red-50 border-red-100 text-red-600'}`}>
          {banner.text}
        </div>
      )}

      <section aria-labelledby="invite-h" className="bg-white border border-slate-200 rounded-[14px] p-5">
        <h2 id="invite-h" className="text-base font-bold text-slate-900">Invite a user</h2>
        <p className="mt-1 text-[13px] text-slate-600">They get an email with a link to set their password (valid 72 hours).</p>
        <form onSubmit={onInvite} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5 flex-[1_1_200px]">
            <span className="text-xs font-semibold text-slate-700">Name</span>
            <input name="name" required className={INPUT} placeholder="Jane Doe" />
          </label>
          <label className="flex flex-col gap-1.5 flex-[1_1_240px]">
            <span className="text-xs font-semibold text-slate-700">Email</span>
            <input name="email" type="email" required className={INPUT} placeholder="jane@company.com" />
          </label>
          <label className="flex flex-col gap-1.5 flex-[1_1_180px]">
            <span className="text-xs font-semibold text-slate-700">Role</span>
            <select name="role" defaultValue="servicer" className={INPUT}>
              {roles.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
          <button type="submit" disabled={isPending} className={BTN_PRIMARY}>{isPending ? 'Working…' : 'Send invite'}</button>
        </form>
      </section>

      <section aria-labelledby="team-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4">
          <h2 id="team-h" className="text-base font-bold text-slate-900">Users ({team.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[820px]">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">User</th>
                <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Role</th>
                <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Status</th>
                <th scope="col" className="px-4 py-3 text-[13px] font-bold text-slate-700">Last sign-in</th>
                <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {team.map(u => {
                const me = u.id === currentUserId;
                const invitePending = u.active && !u.last_login_at;
                return (
                  <tr key={u.id} className={`border-t border-slate-100 ${u.active ? '' : 'bg-slate-50/60'}`}>
                    <td className="px-5 py-3.5">
                      <span className="block font-semibold text-slate-900">{u.name}{me && <span className="ml-1.5 text-xs font-normal text-slate-500">(you)</span>}</span>
                      <span className="block text-xs text-slate-500">{u.email}</span>
                    </td>
                    <td className="px-4 py-3.5">
                      <label className="sr-only" htmlFor={`role-${u.id}`}>Role for {u.name}</label>
                      <select
                        id={`role-${u.id}`}
                        key={`${u.id}-${u.role}`}
                        defaultValue={u.role}
                        disabled={me || isPending || !u.active}
                        onChange={e => onRole(u, e.target.value as Role)}
                        className={`${INPUT} min-w-[170px] disabled:bg-slate-50 disabled:text-slate-500`}
                        title={me ? 'You cannot change your own role' : undefined}
                      >
                        {roles.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3.5">
                      {!u.active ? (
                        <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700">Deactivated</span>
                      ) : invitePending ? (
                        <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">Invite pending</span>
                      ) : (
                        <span className="inline-flex items-center h-6 px-2.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">Active</span>
                      )}
                    </td>
                    <td className="px-4 py-3.5 text-slate-600 whitespace-nowrap">{fmtDateTime(u.last_login_at)}</td>
                    <td className="px-5 py-3.5">
                      <div className="flex flex-wrap justify-end gap-2">
                        {invitePending && (
                          <button type="button" disabled={isPending} onClick={() => onResend(u)}
                            className="min-h-11 px-3 rounded-[10px] text-[13px] font-semibold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-50">
                            Resend invite
                          </button>
                        )}
                        {!me && (
                          u.active ? (
                            <button type="button" disabled={isPending} onClick={() => onActive(u, false)}
                              className="min-h-11 px-3 rounded-[10px] text-[13px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                              Deactivate
                            </button>
                          ) : (
                            <button type="button" disabled={isPending} onClick={() => onActive(u, true)}
                              className="min-h-11 px-3 rounded-[10px] text-[13px] font-semibold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-50">
                              Reactivate
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="matrix-h" className="bg-white border border-slate-200 rounded-[14px]">
        <div className="px-5 py-4">
          <h2 id="matrix-h" className="text-base font-bold text-slate-900">Roles &amp; permissions</h2>
          <p className="mt-1 text-[13px] text-slate-600">&ldquo;Needs approval&rdquo; means the action goes to the Approvals queue for a second person.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[820px]">
            <thead>
              <tr className="bg-slate-50 text-left">
                <th scope="col" className="px-5 py-3 text-[13px] font-bold text-slate-700">Permission</th>
                {roles.map(r => (
                  <th key={r.value} scope="col" className="px-3 py-3 text-[13px] font-bold text-slate-700 text-center whitespace-nowrap">{r.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.map(row => (
                <tr key={row.perm} className="border-t border-slate-100">
                  <th scope="row" className="px-5 py-3 text-left font-semibold text-slate-900">{row.label}</th>
                  {row.modes.map((m, i) => (
                    <td key={i} className="px-3 py-3 text-center">{pill(m)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
