'use server';

import { revalidatePath } from 'next/cache';
import { auth } from '@/auth';
import {
  getReminderCandidates, renderInterestReminder, sendInterestReminder, type SendResult,
} from '@/lib/reminders';

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error('Not signed in.');
  return session.user;
}

export async function previewReminder(loanId: number, note?: string): Promise<{ subject: string; html: string } | null> {
  await requireUser();
  const c = (await getReminderCandidates()).find(x => x.loan_id === loanId);
  if (!c) return null;
  const { subject, html } = renderInterestReminder(c, note);
  return { subject, html };
}

/**
 * Send reminders for the given loans. Amounts are recomputed at send time, so a payment recorded
 * since the page loaded is reflected (or the loan is skipped if nothing is owed any more).
 * With `testTo`, only the first loan's email is sent, to that address, and nothing is logged.
 */
export async function sendReminders(
  loanIds: number[],
  opts: { note?: string; testTo?: string } = {},
): Promise<SendResult[]> {
  const user = await requireUser();
  const byId = new Map((await getReminderCandidates()).map(c => [c.loan_id, c]));
  const ids = opts.testTo ? loanIds.slice(0, 1) : loanIds;

  const results: SendResult[] = [];
  for (const id of ids) {
    const c = byId.get(id);
    if (!c) { results.push({ loan_id: id, ok: false, error: 'No interest is currently due.' }); continue; }
    results.push(await sendInterestReminder(c, {
      trigger: 'manual', sentBy: user.email ?? user.name ?? null, note: opts.note, testTo: opts.testTo,
    }));
  }
  if (!opts.testTo) revalidatePath('/reminders');
  return results;
}
