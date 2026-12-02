/* Roles and permissions. Checked on the server for every mutation, against the user's
 * current role in the database (not the login session), so role changes and
 * deactivations take effect immediately. */

import { auth } from '@/auth';
import { sql } from './db';

export const ROLES = ['admin', 'credit_officer', 'servicer', 'accountant', 'viewer'] as const;
export type Role = typeof ROLES[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  credit_officer: 'Credit officer',
  servicer: 'Servicer',
  accountant: 'Accountant',
  viewer: 'Viewer',
};

/** allow = do it now · request = goes to the approvals queue · deny = not permitted */
export type Mode = 'allow' | 'request' | 'deny';

export type Perm =
  | 'loan.create' | 'loan.edit_terms' | 'loan.edit_borrower' | 'loan.status' | 'loan.delete'
  | 'payment.record' | 'payment.waive_fee' | 'payment.edit' | 'payment.delete'
  | 'approvals.decide' | 'bank.manage' | 'reminders.send' | 'rent.manage'
  | 'audit.view' | 'reports.export' | 'tax.manage' | 'investments.manage' | 'users.manage';

const A: Mode = 'allow', R: Mode = 'request', D: Mode = 'deny';

//                                   admin credit servicer accountant viewer
const MATRIX: Record<Perm, { label: string; modes: [Mode, Mode, Mode, Mode, Mode] }> = {
  'loan.create':        { label: 'Create a loan',                 modes: [A, R, D, D, D] },
  'loan.edit_terms':    { label: 'Change loan terms, rate, status', modes: [A, R, D, D, D] },
  'loan.status':        { label: 'Move a loan through the pipeline', modes: [A, A, R, D, D] },
  'loan.edit_borrower': { label: 'Edit borrower contact details',  modes: [A, A, A, D, D] },
  'loan.delete':        { label: 'Delete a loan',                  modes: [A, D, D, D, D] },
  'payment.record':     { label: 'Record a payment',               modes: [A, A, A, R, D] },
  'payment.waive_fee':  { label: 'Waive a late fee',               modes: [A, A, R, R, D] },
  'payment.edit':       { label: 'Edit a recorded payment',        modes: [A, R, R, R, D] },
  'payment.delete':     { label: 'Delete (reverse) a payment',     modes: [A, R, R, R, D] },
  'approvals.decide':   { label: 'Approve or reject requests',     modes: [A, A, D, D, D] },
  'bank.manage':        { label: 'Import statements, confirm bank matches', modes: [A, A, A, D, D] },
  'reminders.send':     { label: 'Send borrower reminders',        modes: [A, A, A, D, D] },
  'rent.manage':        { label: 'Manage rent properties',         modes: [A, A, A, D, D] },
  'audit.view':         { label: 'View the audit log',             modes: [A, A, D, A, D] },
  'reports.export':     { label: 'Export reports with borrower details', modes: [A, A, D, A, D] },
  'tax.manage':         { label: 'Prepare, review and send tax forms (1098)', modes: [A, A, D, A, D] },
  'investments.manage': { label: 'Add and edit company investments',  modes: [A, A, D, A, D] },
  'users.manage':       { label: 'Manage users and roles',         modes: [A, D, D, D, D] },
};

export const PERMS = Object.keys(MATRIX) as Perm[];
export const PERM_LABELS: Record<Perm, string> = Object.fromEntries(PERMS.map(p => [p, MATRIX[p].label])) as Record<Perm, string>;

export function isRole(r: unknown): r is Role {
  return typeof r === 'string' && (ROLES as readonly string[]).includes(r);
}

export function modeFor(role: Role, perm: Perm): Mode {
  return MATRIX[perm].modes[ROLES.indexOf(role)];
}

export function permissionsFor(role: Role): Record<Perm, Mode> {
  return Object.fromEntries(PERMS.map(p => [p, modeFor(role, p)])) as Record<Perm, Mode>;
}

export type CurrentUser = { id: number; email: string; name: string; role: Role; active: boolean };

/** The signed-in user as stored now (role/active fresh from the database). */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return null;
  const rows = await sql`
    SELECT id, email, name, role, active FROM users WHERE LOWER(email) = LOWER(${email}) LIMIT 1
  `;
  const u = rows[0];
  if (!u || !isRole(u.role)) return null;
  return { id: u.id as number, email: u.email as string, name: u.name as string, role: u.role, active: !!u.active };
}

export class AuthzError extends Error {}

/** Throws AuthzError unless the user is active and the permission is allow or request. */
export async function requirePerm(perm: Perm): Promise<{ user: CurrentUser; mode: 'allow' | 'request' }> {
  const user = await getCurrentUser();
  if (!user) throw new AuthzError('You are not signed in.');
  if (!user.active) throw new AuthzError('Your account has been deactivated.');
  const mode = modeFor(user.role, perm);
  if (mode === 'deny') throw new AuthzError(`Your role (${ROLE_LABELS[user.role]}) cannot ${PERM_LABELS[perm].toLowerCase()}.`);
  return { user, mode };
}

/** Like requirePerm but the action has no approval path: 'request' counts as denied. */
export async function requireAllow(perm: Perm): Promise<CurrentUser> {
  const { user, mode } = await requirePerm(perm);
  if (mode !== 'allow') throw new AuthzError(`Your role (${ROLE_LABELS[user.role]}) cannot ${PERM_LABELS[perm].toLowerCase()}.`);
  return user;
}
