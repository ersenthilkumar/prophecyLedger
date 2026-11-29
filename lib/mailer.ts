import { Resend } from 'resend';

const MAIL_FROM = process.env.MAIL_FROM ?? 'ProphecyLedger <onboarding@resend.dev>';

function getResend() {
  if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set');
  return new Resend(process.env.RESEND_API_KEY);
}

/** Generic send; returns the Resend message id. Replies go to MAIL_REPLY_TO when set. */
export async function sendEmail(msg: { to: string; subject: string; html: string; text?: string }): Promise<string | null> {
  const { data, error } = await getResend().emails.send({
    from: MAIL_FROM,
    to: msg.to,
    subject: msg.subject,
    html: msg.html,
    text: msg.text,
    ...(process.env.MAIL_REPLY_TO ? { replyTo: process.env.MAIL_REPLY_TO } : {}),
  });
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export async function sendInviteEmail(to: string, name: string, setPasswordUrl: string, invitedBy: string, roleLabel: string) {
  await sendEmail({
    to,
    subject: `${invitedBy} invited you to ProphecyLedger`,
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#f8fafc;border-radius:12px;">
        <div style="text-align:center;margin-bottom:24px;">
          <div style="display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:14px;background:#1D4ED8;font-weight:900;color:#fff;font-size:16px;">PL</div>
          <h1 style="margin:12px 0 4px;font-size:18px;color:#0f172a;">ProphecyLedger</h1>
        </div>
        <p style="font-size:14px;color:#334155;margin:0 0 12px;">Hi ${escapeHtml(name)},</p>
        <p style="font-size:14px;color:#475569;margin:0 0 20px;line-height:1.6;">
          ${escapeHtml(invitedBy)} has given you access to ProphecyLedger as <strong>${escapeHtml(roleLabel)}</strong>.
          Set your password to sign in. This link expires in <strong>72 hours</strong>.
        </p>
        <a href="${setPasswordUrl}" style="display:block;text-align:center;background:#1D4ED8;color:#fff;font-weight:700;font-size:14px;text-decoration:none;padding:13px 24px;border-radius:10px;">
          Set your password
        </a>
        <p style="font-size:11px;color:#94a3b8;margin:16px 0 0;word-break:break-all;">${setPasswordUrl}</p>
      </div>`,
    text: `Hi ${name},\n\n${invitedBy} has given you access to ProphecyLedger as ${roleLabel}.\nSet your password (link expires in 72 hours):\n${setPasswordUrl}\n`,
  });
}

export async function sendPasswordResetEmail(to: string, resetUrl: string) {
  const { error } = await getResend().emails.send({
    from: MAIL_FROM,
    to,
    subject: 'Reset your ProphecyLedger password',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#f8fafc;border-radius:12px;">
        <div style="text-align:center;margin-bottom:28px;">
          <div style="display:inline-flex;align-items:center;justify-content:center;width:52px;height:52px;border-radius:14px;background:linear-gradient(135deg,#60a5fa,#6366f1);font-weight:900;color:#fff;font-size:16px;">PC</div>
          <h1 style="margin:12px 0 4px;font-size:18px;color:#0f172a;">Prophecy Capital</h1>
          <p style="margin:0;font-size:11px;color:#94a3b8;letter-spacing:0.1em;">PROPHECYLEDGER · LOAN TRACKING</p>
        </div>
        <h2 style="font-size:16px;color:#1e293b;margin:0 0 8px;">Reset your password</h2>
        <p style="font-size:14px;color:#475569;margin:0 0 24px;line-height:1.6;">
          Click the button below to set a new password. This link expires in <strong>1 hour</strong>.
        </p>
        <a href="${resetUrl}" style="display:block;text-align:center;background:#6366f1;color:#fff;font-weight:700;font-size:14px;text-decoration:none;padding:13px 24px;border-radius:10px;">
          Reset Password
        </a>
        <p style="font-size:12px;color:#94a3b8;margin:20px 0 0;line-height:1.6;">
          If you didn't request this, you can safely ignore this email. Your password won't change.
        </p>
        <p style="font-size:11px;color:#cbd5e1;margin:8px 0 0;">
          ${resetUrl}
        </p>
      </div>
    `,
  });

  if (error) {
    throw new Error(`Failed to send password reset email: ${error.message}`);
  }
}
