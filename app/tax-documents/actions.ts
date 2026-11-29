'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { audit } from '@/lib/audit';
import {
  ACCESS_TTL_SECONDS, accessCookieName, checkCode, findByToken, recordConsent, signAccess, verifyAccess,
} from '@/lib/tax1098';

/** Borrower enters the last 4 of their SSN (or the property ZIP). */
export async function verifyTaxDocAction(_prev: string | null, fd: FormData): Promise<string | null> {
  const token = String(fd.get('token') ?? '');
  const f = await findByToken(token);
  if (!f || f.status !== 'sent' || f.expired) return 'This link is no longer valid. Contact your lender for a new one.';
  const r = await checkCode(f, String(fd.get('code') ?? ''));
  if (r === 'locked') return 'Too many attempts. This link is locked. Contact your lender for a new one.';
  if (r === 'wrong') return "That doesn't match our records. Please try again.";

  (await cookies()).set(accessCookieName(f.id), signAccess(f.id), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/tax-documents',
    maxAge: ACCESS_TTL_SECONDS,
  });
  redirect(`/tax-documents/${token}`);
}

/** Borrower agrees to receive tax statements electronically. */
export async function consentTaxDocAction(_prev: string | null, fd: FormData): Promise<string | null> {
  const token = String(fd.get('token') ?? '');
  const f = await findByToken(token);
  if (!f || f.status !== 'sent' || f.expired) return 'This link is no longer valid.';
  if (!verifyAccess((await cookies()).get(accessCookieName(f.id))?.value, f.id)) {
    return 'Your session timed out. Reload the page and verify again.';
  }
  if (fd.get('opened_sample') !== 'on') return 'Please open the sample PDF and confirm you could read it.';
  if (fd.get('agree') !== 'on') return 'Please tick the box to agree to electronic delivery.';

  const h = await headers();
  const ip = (h.get('x-forwarded-for') ?? '').split(',')[0].trim() || h.get('x-real-ip') || 'unknown';
  await recordConsent(f.borrower_id, ip);
  await audit({
    actor: null, action: 'borrower.edelivery_consent', entityType: 'borrower', entityId: f.borrower_id, loanId: f.loan_id,
    summary: `${f.borrower_name} agreed online to receive tax statements electronically`,
    details: { ip, user_agent: h.get('user-agent') ?? '', form_id: f.id },
  });
  redirect(`/tax-documents/${token}`);
}
