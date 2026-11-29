'use server';

import { revalidatePath } from 'next/cache';
import { AuthzError, requireAllow, type CurrentUser } from '@/lib/authz';
import { audit, diff } from '@/lib/audit';
import { sendTaxDocumentEmail } from '@/lib/mailer';
import {
  BOX_LABELS, LENDER_LABELS, approveForm, createCorrection, generateDrafts, getForm, getLender, hasConsent,
  issueAccessLink, markMailed, markSent, recalculateDraft, reopenForm, saveLender, setBorrowerType,
  updateDraftBoxes, voidForm, withdrawConsent, type BoxEdits, type Lender, type TaxForm,
} from '@/lib/tax1098';

export type TaxResult = { ok: boolean; error?: string; message?: string };

function refresh(id?: number) {
  revalidatePath('/tax-forms');
  if (id) revalidatePath(`/tax-forms/${id}`);
}

async function run(fn: (user: CurrentUser) => Promise<TaxResult>): Promise<TaxResult> {
  try {
    const user = await requireAllow('tax.manage');
    return await fn(user);
  } catch (e) {
    return { ok: false, error: e instanceof AuthzError || e instanceof Error ? e.message : String(e) };
  }
}

const label = (f: TaxForm) => `${f.tax_year} Form 1098 for ${f.borrower_name} (${f.account_number ?? `loan #${f.loan_id}`})`;

export async function saveLenderAction(fd: FormData): Promise<TaxResult> {
  return run(async user => {
    const before = await getLender();
    const next = Object.fromEntries(
      (Object.keys(LENDER_LABELS) as (keyof Lender)[]).map(k => [k, String(fd.get(k) ?? '').trim()]),
    ) as Lender;
    const tin = next.tin.replace(/\D/g, '');
    if (next.tin && tin.length !== 9) return { ok: false, error: 'Lender TIN must be 9 digits (EIN).' };
    await saveLender(next, user.name);
    const shown = (l: Lender) => ({ ...l, tin: l.tin ? `**-***${l.tin.replace(/\D/g, '').slice(-4)}` : '' });
    await audit({
      actor: user, action: 'tax.lender_update', entityType: 'settings', entityId: 'lender_1098',
      summary: 'Updated lender details for tax forms',
      details: { changes: diff(shown(before), shown(next), LENDER_LABELS) },
    });
    refresh();
    return { ok: true, message: 'Lender details saved. Recalculate any drafts to pick them up.' };
  });
}

export async function setBorrowerTypeAction(borrowerId: number, type: 'individual' | 'company', borrowerName: string): Promise<TaxResult> {
  return run(async user => {
    await setBorrowerType(borrowerId, type);
    await audit({
      actor: user, action: 'borrower.type', entityType: 'borrower', entityId: borrowerId,
      summary: `Marked ${borrowerName} as ${type === 'company' ? 'a company' : 'an individual'} for tax reporting`,
    });
    refresh();
    return { ok: true };
  });
}

export async function generateDraftsAction(year: number, loanIds?: number[]): Promise<TaxResult> {
  return run(async user => {
    const { created } = await generateDrafts(year, user.name, loanIds);
    for (const id of created) {
      const f = await getForm(id);
      if (f) await audit({ actor: user, action: 'tax.generate', entityType: 'tax_form', entityId: id, loanId: f.loan_id, summary: `Generated draft ${label(f)}` });
    }
    refresh();
    return created.length
      ? { ok: true, message: `Created ${created.length} draft form${created.length !== 1 ? 's' : ''}. Review each one before sending.` }
      : { ok: true, message: 'No new forms were needed.' };
  });
}

export async function recalculateAction(id: number): Promise<TaxResult> {
  return run(async user => {
    const before = await getForm(id);
    if (!before) return { ok: false, error: 'Form not found.' };
    if (!(await recalculateDraft(id))) return { ok: false, error: 'Only drafts can be recalculated.' };
    const after = (await getForm(id))!;
    await audit({
      actor: user, action: 'tax.recalculate', entityType: 'tax_form', entityId: id, loanId: after.loan_id,
      summary: `Recalculated ${label(after)} from the ledger`,
      details: { changes: diff(boxes(before), boxes(after), BOX_LABELS) },
    });
    refresh(id);
    return { ok: true, message: 'Recalculated from the current ledger and borrower details.' };
  });
}

function boxes(f: TaxForm): Record<string, unknown> {
  return Object.fromEntries((Object.keys(BOX_LABELS) as (keyof BoxEdits)[]).map(k => [k, f[k]]));
}

export async function saveBoxesAction(id: number, fd: FormData): Promise<TaxResult> {
  return run(async user => {
    const before = await getForm(id);
    if (!before) return { ok: false, error: 'Form not found.' };
    const money = (k: string) => Math.round((parseFloat(String(fd.get(k) ?? '')) || 0) * 100) / 100;
    const text = (k: string) => String(fd.get(k) ?? '').trim() || null;
    const date = (k: string) => { const v = text(k); return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
    const count = parseInt(String(fd.get('box9_properties') ?? ''));
    const edits: BoxEdits = {
      box1_interest: money('box1_interest'), box2_principal: money('box2_principal'), box3_origination: date('box3_origination'),
      box4_refund: money('box4_refund'), box5_mip: money('box5_mip'), box6_points: money('box6_points'),
      box7_same_address: fd.get('box7_same_address') === 'on', box8_property: text('box8_property'),
      box9_properties: count > 1 ? count : null, box10_other: text('box10_other'), box11_acquisition: date('box11_acquisition'),
    };
    if (!(await updateDraftBoxes(id, edits))) return { ok: false, error: 'Only drafts can be edited. Reopen it first.' };
    const changes = diff(boxes(before), edits as unknown as Record<string, unknown>, BOX_LABELS);
    if (changes.length) {
      await audit({
        actor: user, action: 'tax.edit', entityType: 'tax_form', entityId: id, loanId: before.loan_id,
        summary: `Edited ${label(before)}`, details: { changes },
      });
    }
    refresh(id);
    return { ok: true, message: changes.length ? 'Saved.' : 'No changes.' };
  });
}

export async function approveAction(id: number): Promise<TaxResult> {
  return run(async user => {
    const r = await approveForm(id, user.name);
    if (!r.ok) return r;
    const f = (await getForm(id))!;
    await audit({ actor: user, action: 'tax.approve', entityType: 'tax_form', entityId: id, loanId: f.loan_id, summary: `Approved ${label(f)}` });
    refresh(id);
    return { ok: true, message: 'Approved. You can now send it or print it for mailing.' };
  });
}

export async function reopenAction(id: number): Promise<TaxResult> {
  return run(async user => {
    if (!(await reopenForm(id))) return { ok: false, error: 'Only an approved, unsent form can be reopened.' };
    const f = (await getForm(id))!;
    await audit({ actor: user, action: 'tax.reopen', entityType: 'tax_form', entityId: id, loanId: f.loan_id, summary: `Reopened ${label(f)} for editing` });
    refresh(id);
    return { ok: true };
  });
}

function appUrl() {
  return process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
}

async function sendOne(user: CurrentUser, f: TaxForm): Promise<TaxResult> {
  if (f.status !== 'approved' && f.status !== 'sent') return { ok: false, error: 'Approve the form before sending it.' };
  if (!f.borrower_email) return { ok: false, error: 'No borrower email on this form. Print it and mail it instead.' };
  const token = await issueAccessLink(f.id);
  const link = `${appUrl()}/tax-documents/${token}`;
  const providerId = await sendTaxDocumentEmail({
    to: f.borrower_email, borrowerName: f.borrower_name, lenderName: f.lender.name || 'Your lender',
    taxYear: f.tax_year, link, corrected: f.corrected, hasConsent: hasConsent(f),
    verifyWith: f.borrower_tin_last4 ? 'ssn' : 'zip',
  });
  await markSent(f.id, user.name, f.borrower_email);
  await audit({
    actor: user, action: f.status === 'sent' ? 'tax.resend' : 'tax.send', entityType: 'tax_form', entityId: f.id, loanId: f.loan_id,
    summary: `${f.status === 'sent' ? 'Re-sent' : 'Sent'} ${label(f)} to ${f.borrower_email}`,
    details: { provider_id: providerId },
  });
  return { ok: true };
}

export async function sendAction(id: number): Promise<TaxResult> {
  return run(async user => {
    const f = await getForm(id);
    if (!f) return { ok: false, error: 'Form not found.' };
    const r = await sendOne(user, f);
    refresh(id);
    return r.ok ? { ok: true, message: `Emailed a secure link to ${f.borrower_email}.` } : r;
  });
}

/** Email every approved (not yet sent) form for the year that has a borrower email. */
export async function sendAllApprovedAction(ids: number[]): Promise<TaxResult> {
  return run(async user => {
    let sent = 0;
    const failed: string[] = [];
    for (const id of ids) {
      const f = await getForm(id);
      if (!f || f.status !== 'approved' || !f.borrower_email) continue;
      try {
        const r = await sendOne(user, f);
        if (r.ok) sent++; else failed.push(`${f.borrower_name}: ${r.error}`);
      } catch (e) {
        failed.push(`${f.borrower_name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    refresh();
    if (failed.length) return { ok: sent > 0, error: `Sent ${sent}. Failed: ${failed.join('; ')}` };
    return { ok: true, message: sent ? `Emailed ${sent} form${sent !== 1 ? 's' : ''}.` : 'Nothing to send.' };
  });
}

export async function markMailedAction(id: number): Promise<TaxResult> {
  return run(async user => {
    if (!(await markMailed(id, user.name))) return { ok: false, error: 'Approve the form before marking it mailed.' };
    const f = (await getForm(id))!;
    await audit({ actor: user, action: 'tax.mailed', entityType: 'tax_form', entityId: id, loanId: f.loan_id, summary: `Marked ${label(f)} as mailed on paper` });
    refresh(id);
    return { ok: true, message: 'Recorded as mailed.' };
  });
}

export async function voidAction(id: number, reason: string): Promise<TaxResult> {
  return run(async user => {
    const why = reason.trim();
    if (!why) return { ok: false, error: 'Give a reason for voiding.' };
    const f = await getForm(id);
    if (!f) return { ok: false, error: 'Form not found.' };
    if (!(await voidForm(id, user.name, why))) return { ok: false, error: 'This form is already void or replaced.' };
    await audit({
      actor: user, action: 'tax.void', entityType: 'tax_form', entityId: id, loanId: f.loan_id,
      summary: `Voided ${label(f)}: ${why}`, details: { previous_status: f.status },
    });
    refresh(id);
    return { ok: true };
  });
}

export async function correctAction(id: number): Promise<TaxResult & { id?: number }> {
  try {
    const user = await requireAllow('tax.manage');
    const r = await createCorrection(id, user.name);
    if (!r.ok || !r.id) return r;
    const f = (await getForm(r.id))!;
    await audit({
      actor: user, action: 'tax.correct', entityType: 'tax_form', entityId: r.id, loanId: f.loan_id,
      summary: `Started a corrected ${label(f)} replacing form #${id}`,
    });
    refresh(id);
    return { ok: true, id: r.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function withdrawConsentAction(formId: number): Promise<TaxResult> {
  return run(async user => {
    const f = await getForm(formId);
    if (!f) return { ok: false, error: 'Form not found.' };
    await withdrawConsent(f.borrower_id);
    await audit({
      actor: user, action: 'borrower.edelivery_withdrawn', entityType: 'borrower', entityId: f.borrower_id, loanId: f.loan_id,
      summary: `Recorded that ${f.borrower_name} withdrew consent to electronic tax statements`,
    });
    refresh(formId);
    return { ok: true, message: 'Consent withdrawn. Future statements must be mailed on paper.' };
  });
}
