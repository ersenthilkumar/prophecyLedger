/* Interest-due email reminders.
 *
 * Core pieces, shared by the manual Reminders page today and an automated job later:
 *   getReminderCandidates()  – active loans with unpaid interest (actual/365, see lib/interest.ts)
 *   renderInterestReminder() – subject + HTML + text for one borrower
 *   sendInterestReminder()   – sends via Resend and logs the attempt to email_reminders
 *
 * To automate later: a scheduled route (e.g. a Vercel Cron hitting /api/cron/interest-reminders)
 * calls getReminderCandidates(), skips loans already reminded for the same months
 * (see alreadyRemindedFor), and calls sendInterestReminder(c, { trigger: 'auto' }).
 */

import { sql } from './db';
import { sendEmail } from './mailer';
import { interestOwed, monthKey, monthLabel, todayYMD, type PaymentLike } from './interest';

export type ReminderMonth = { month: string; label: string; days: number; due: number };

export type ReminderCandidate = {
  loan_id: number;
  loan_number: string;
  first_name: string;
  last_name: string;
  email: string | null;
  property_address: string | null;
  interest_rate: number;
  months: ReminderMonth[];
  total_due: number;
  last_reminder_at: string | null;
  last_reminder_status: string | null;
  /** 'YYYY-MM' months covered by the most recent successful reminder */
  last_reminder_months: string[];
};

export type ReminderTrigger = 'manual' | 'auto';

/** Active loans that owe interest for one or more completed months as of `asOf`. */
export async function getReminderCandidates(asOf: string = todayYMD()): Promise<ReminderCandidate[]> {
  const loans = await sql`
    SELECT
      l.id AS loan_id, l.loan_number,
      l.loan_amount::float   AS loan_amount,
      l.interest_rate::float AS interest_rate,
      TO_CHAR(l.origination_date, 'YYYY-MM-DD') AS origination_date,
      b.first_name, b.last_name, NULLIF(TRIM(b.email), '') AS email,
      p.address AS property_address,
      r.sent_at::text AS last_reminder_at,
      r.status        AS last_reminder_status,
      COALESCE(r.months, '{}') AS last_reminder_months
    FROM loans l
    JOIN borrowers  b ON b.id = l.borrower_id
    JOIN properties p ON p.id = l.property_id
    LEFT JOIN LATERAL (
      SELECT sent_at, status, months FROM email_reminders
      WHERE loan_id = l.id
      ORDER BY sent_at DESC LIMIT 1
    ) r ON TRUE
    WHERE l.status = 'active'
  `;
  if (loans.length === 0) return [];

  const ids = loans.map(l => l.loan_id as number);
  const payRows = await sql`
    SELECT
      loan_id,
      TO_CHAR(payment_date, 'YYYY-MM-DD')   AS payment_date,
      COALESCE(principal_amount, 0)::float AS principal_amount,
      COALESCE(interest_amount, 0)::float  AS interest_amount,
      TO_CHAR(interest_month, 'YYYY-MM')   AS interest_month
    FROM payments
    WHERE loan_id = ANY(${ids}::int[])
  `;
  const paymentsByLoan = new Map<number, PaymentLike[]>();
  for (const r of payRows) {
    const list = paymentsByLoan.get(r.loan_id as number) ?? [];
    list.push(r as PaymentLike);
    paymentsByLoan.set(r.loan_id as number, list);
  }

  const candidates: ReminderCandidate[] = [];
  for (const l of loans) {
    const owed = interestOwed(asOf, {
      loan_amount: l.loan_amount as number,
      interest_rate: l.interest_rate as number,
      origination_date: l.origination_date as string | null,
    }, paymentsByLoan.get(l.loan_id as number) ?? []);
    if (!owed || owed.totalDue <= 0) continue;

    candidates.push({
      loan_id: l.loan_id as number,
      loan_number: l.loan_number as string,
      first_name: l.first_name as string,
      last_name: l.last_name as string,
      email: l.email as string | null,
      property_address: l.property_address as string | null,
      interest_rate: l.interest_rate as number,
      months: owed.periods.map(p => {
        const month = monthKey(p.periodStart);
        return { month, label: monthLabel(month), days: p.days, due: p.due };
      }),
      total_due: owed.totalDue,
      last_reminder_at: l.last_reminder_at as string | null,
      last_reminder_status: l.last_reminder_status as string | null,
      last_reminder_months: (l.last_reminder_months as string[]) ?? [],
    });
  }
  return candidates.sort((a, b) => b.total_due - a.total_due);
}

/** True when the last successful reminder already covered exactly these months (for automated dedupe). */
export function alreadyRemindedFor(c: ReminderCandidate): boolean {
  if (c.last_reminder_status !== 'sent') return false;
  const covered = new Set(c.last_reminder_months);
  return c.months.every(m => covered.has(m.month));
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function usd(n: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);
}

export function renderInterestReminder(c: ReminderCandidate, note?: string): { subject: string; html: string; text: string } {
  const monthsText = c.months.length === 1 ? c.months[0].label : `${c.months.length} months`;
  const subject = `Interest payment due — ${c.loan_number} (${monthsText})`;
  const noteText = note?.trim() ?? '';

  const rows = c.months.map(m => `
          <tr>
            <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#334155;">${esc(m.label)}</td>
            <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;text-align:center;">${m.days}</td>
            <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;text-align:right;font-weight:600;">${usd(m.due)}</td>
          </tr>`).join('');

  const html = `
      <div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;background:#f8fafc;border-radius:12px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:14px;background:linear-gradient(135deg,#60a5fa,#6366f1);font-weight:900;color:#fff;font-size:16px;">PC</div>
          <h1 style="margin:12px 0 4px;font-size:18px;color:#0f172a;">Prophecy Capital</h1>
        </div>
        <p style="font-size:14px;color:#334155;margin:0 0 12px;">Hi ${esc(c.first_name)},</p>
        <p style="font-size:14px;color:#475569;margin:0 0 16px;line-height:1.6;">
          This is a reminder that interest is due on your loan
          <strong>${esc(c.loan_number)}</strong>${c.property_address ? ` for <strong>${esc(c.property_address)}</strong>` : ''}.
        </p>
        ${noteText ? `<p style="font-size:14px;color:#475569;margin:0 0 16px;line-height:1.6;white-space:pre-line;">${esc(noteText)}</p>` : ''}
        <table style="width:100%;border-collapse:collapse;background:#fff;border-radius:10px;overflow:hidden;font-size:14px;">
          <thead>
            <tr style="background:#f1f5f9;">
              <th style="padding:8px 12px;text-align:left;color:#64748b;font-size:12px;">Interest for</th>
              <th style="padding:8px 12px;text-align:center;color:#64748b;font-size:12px;">Days</th>
              <th style="padding:8px 12px;text-align:right;color:#64748b;font-size:12px;">Amount</th>
            </tr>
          </thead>
          <tbody>${rows}
          </tbody>
          <tfoot>
            <tr>
              <td colspan="2" style="padding:10px 12px;font-weight:700;color:#0f172a;">Total due</td>
              <td style="padding:10px 12px;text-align:right;font-weight:900;color:#0f172a;">${usd(c.total_due)}</td>
            </tr>
          </tfoot>
        </table>
        <p style="font-size:12px;color:#94a3b8;margin:16px 0 0;line-height:1.6;">
          Interest is calculated at ${c.interest_rate}% per year on an actual/365 basis.
          If you have already sent this payment, please disregard this reminder.
        </p>
      </div>`;

  const text = [
    `Hi ${c.first_name},`,
    '',
    `This is a reminder that interest is due on your loan ${c.loan_number}${c.property_address ? ` for ${c.property_address}` : ''}.`,
    ...(noteText ? ['', noteText] : []),
    '',
    ...c.months.map(m => `${m.label} (${m.days} days): ${usd(m.due)}`),
    `Total due: ${usd(c.total_due)}`,
    '',
    `Interest is calculated at ${c.interest_rate}% per year on an actual/365 basis.`,
    'If you have already sent this payment, please disregard this reminder.',
    '',
    'Prophecy Capital',
  ].join('\n');

  return { subject, html, text };
}

export type SendResult = { loan_id: number; ok: boolean; to?: string; error?: string };

/**
 * Send one reminder and log it. With `testTo`, the email goes there instead (subject prefixed [TEST])
 * and nothing is logged against the loan.
 */
export async function sendInterestReminder(
  c: ReminderCandidate,
  opts: { trigger: ReminderTrigger; sentBy?: string | null; note?: string; testTo?: string },
): Promise<SendResult> {
  const to = opts.testTo?.trim() || c.email;
  if (!to) return { loan_id: c.loan_id, ok: false, error: 'Borrower has no email address.' };

  const { subject, html, text } = renderInterestReminder(c, opts.note);
  let providerId: string | null = null;
  let error: string | null = null;
  try {
    providerId = await sendEmail({ to, subject: opts.testTo ? `[TEST] ${subject}` : subject, html, text });
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }

  if (!opts.testTo) {
    await sql`
      INSERT INTO email_reminders
        (loan_id, recipient, months, amount_due, status, provider_id, error, trigger, sent_by)
      VALUES (
        ${c.loan_id}, ${to}, ${c.months.map(m => m.month)}::text[], ${c.total_due},
        ${error ? 'failed' : 'sent'}, ${providerId}, ${error}, ${opts.trigger}, ${opts.sentBy ?? null}
      )
    `;
  }

  return error ? { loan_id: c.loan_id, ok: false, to, error } : { loan_id: c.loan_id, ok: true, to };
}
