'use server';

import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { revalidatePath } from 'next/cache';
import { sql } from '@/lib/db';
import { AuthzError, ROLE_LABELS, isRole, requireAllow, type CurrentUser, type Role } from '@/lib/authz';
import { audit } from '@/lib/audit';
import { sendInviteEmail } from '@/lib/mailer';

export type TeamMember = {
  id: number;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  last_login_at: string | null;
  created_at: string | null;
};

type Result = { ok: boolean; error?: string; message?: string };

async function admin(): Promise<CurrentUser> {
  return requireAllow('users.manage');
}

function err(e: unknown): Result {
  return { ok: false, error: e instanceof AuthzError || e instanceof Error ? e.message : String(e) };
}

export async function listTeam(): Promise<TeamMember[]> {
  await admin();
  const rows = await sql`
    SELECT id, name, email, role, active, last_login_at::text AS last_login_at, created_at::text AS created_at
    FROM users ORDER BY active DESC, name
  `;
  return rows as TeamMember[];
}

/** Email a 72-hour set-password link (stored hashed in password_reset_tokens). */
async function issueInvite(user: { id: number; name: string; email: string; role: Role }, by: CurrentUser): Promise<string | null> {
  await sql`UPDATE password_reset_tokens SET used = TRUE WHERE user_id = ${user.id} AND used = FALSE`;
  const plain = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(plain).digest('hex');
  const expires = new Date(Date.now() + 72 * 60 * 60 * 1000);
  await sql`INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES (${user.id}, ${hash}, ${expires.toISOString()})`;
  const appUrl = process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
  try {
    await sendInviteEmail(user.email, user.name, `${appUrl}/reset-password?token=${plain}`, by.name, ROLE_LABELS[user.role]);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export async function inviteUser(formData: FormData): Promise<Result> {
  try {
    const by = await admin();
    const name = String(formData.get('name') ?? '').trim();
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    const role = String(formData.get('role') ?? '');
    if (!name) return { ok: false, error: 'Name is required.' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'Enter a valid email address.' };
    if (!isRole(role)) return { ok: false, error: 'Choose a role.' };

    const [exists] = await sql`SELECT id FROM users WHERE LOWER(email) = ${email}`;
    if (exists) return { ok: false, error: 'A user with that email already exists.' };

    // Unusable random password until they set one from the invite link
    const placeholder = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
    const [u] = await sql`
      INSERT INTO users (email, name, password_hash, role, active, invited_by)
      VALUES (${email}, ${name}, ${placeholder}, ${role}, TRUE, ${by.id})
      RETURNING id
    `;
    const user = { id: u.id as number, name, email, role };
    const mailError = await issueInvite(user, by);
    await audit({
      actor: by, action: 'user.invited', entityType: 'user', entityId: user.id,
      summary: `Invited ${name} <${email}> as ${ROLE_LABELS[role]}${mailError ? ' (invite email failed)' : ''}`,
    });
    revalidatePath('/team');
    return mailError
      ? { ok: true, message: `User created, but the invite email failed: ${mailError}. Use "Resend invite" once email is working.` }
      : { ok: true, message: `Invite sent to ${email}.` };
  } catch (e) {
    return err(e);
  }
}

export async function resendInvite(userId: number): Promise<Result> {
  try {
    const by = await admin();
    const [u] = await sql`SELECT id, name, email, role, active FROM users WHERE id = ${userId}`;
    if (!u || !isRole(u.role)) return { ok: false, error: 'User not found.' };
    if (!u.active) return { ok: false, error: 'Reactivate the user before resending an invite.' };
    const mailError = await issueInvite({ id: u.id as number, name: u.name as string, email: u.email as string, role: u.role }, by);
    if (mailError) return { ok: false, error: `Invite email failed: ${mailError}` };
    await audit({ actor: by, action: 'user.invite_resent', entityType: 'user', entityId: userId, summary: `Resent invite to ${u.email}` });
    return { ok: true, message: `Invite resent to ${u.email}.` };
  } catch (e) {
    return err(e);
  }
}

/** True when this change would leave no active administrator. */
async function wouldRemoveLastAdmin(userId: number): Promise<boolean> {
  const [r] = await sql`SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND active AND id <> ${userId}`;
  return ((r?.n as number) ?? 0) === 0;
}

export async function changeRole(userId: number, role: string): Promise<Result> {
  try {
    const by = await admin();
    if (!isRole(role)) return { ok: false, error: 'Unknown role.' };
    if (userId === by.id) return { ok: false, error: 'You cannot change your own role. Ask another administrator.' };
    const [u] = await sql`SELECT name, email, role FROM users WHERE id = ${userId}`;
    if (!u) return { ok: false, error: 'User not found.' };
    if (u.role === role) return { ok: true };
    if (u.role === 'admin' && await wouldRemoveLastAdmin(userId)) return { ok: false, error: 'At least one active administrator is required.' };
    await sql`UPDATE users SET role = ${role} WHERE id = ${userId}`;
    await audit({
      actor: by, action: 'user.role_changed', entityType: 'user', entityId: userId,
      summary: `${u.name}: role ${ROLE_LABELS[u.role as Role] ?? u.role} → ${ROLE_LABELS[role]}`,
      details: { changes: [{ field: 'Role', before: ROLE_LABELS[u.role as Role] ?? String(u.role), after: ROLE_LABELS[role] }] },
    });
    revalidatePath('/team');
    return { ok: true };
  } catch (e) {
    return err(e);
  }
}

export async function setUserActive(userId: number, active: boolean): Promise<Result> {
  try {
    const by = await admin();
    if (userId === by.id) return { ok: false, error: 'You cannot deactivate your own account.' };
    const [u] = await sql`SELECT name, role, active FROM users WHERE id = ${userId}`;
    if (!u) return { ok: false, error: 'User not found.' };
    if (!active && u.role === 'admin' && await wouldRemoveLastAdmin(userId)) return { ok: false, error: 'At least one active administrator is required.' };
    await sql`UPDATE users SET active = ${active} WHERE id = ${userId}`;
    if (!active) await sql`UPDATE password_reset_tokens SET used = TRUE WHERE user_id = ${userId} AND used = FALSE`;
    await audit({
      actor: by, action: active ? 'user.reactivated' : 'user.deactivated', entityType: 'user', entityId: userId,
      summary: `${active ? 'Reactivated' : 'Deactivated'} ${u.name}`,
    });
    revalidatePath('/team');
    return { ok: true };
  } catch (e) {
    return err(e);
  }
}
