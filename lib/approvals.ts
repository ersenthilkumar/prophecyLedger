/* Maker-checker approvals: a request stores what to apply (payload) and a readable
 * before/after (changes). A different user with approvals.decide applies or rejects it. */

import { sql } from './db';
import { audit, type Change } from './audit';
import { requireAllow, type CurrentUser } from './authz';
import {
  applyLoanTerms, applyPaymentEdit, createLoan, insertPayment, insertPayments, removePayment, removePayments, splitPaymentFields,
  setLoanStatus, waiveLateFee, usd, type Fields, type MonthSplit,
} from './ops';

export type ApprovalType =
  | 'loan.create' | 'loan.edit_terms' | 'loan.status'
  | 'payment.record' | 'payment.waive_fee' | 'payment.edit' | 'payment.delete';

export const APPROVAL_TYPE_LABELS: Record<ApprovalType, string> = {
  'loan.create': 'New loan',
  'loan.edit_terms': 'Terms change',
  'loan.status': 'Status change',
  'payment.record': 'Payment',
  'payment.waive_fee': 'Fee waiver',
  'payment.edit': 'Payment edit',
  'payment.delete': 'Payment reversal',
};

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'failed';

export type ApprovalRequest = {
  id: number;
  type: ApprovalType;
  status: ApprovalStatus;
  loan_id: number | null;
  loan_number: string | null;
  summary: string;
  amount: number | null;
  changes: Change[];
  reason: string | null;
  requested_by: number | null;
  requested_by_name: string | null;
  requested_at: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_comment: string | null;
  error: string | null;
};

type Payload =
  | { kind: 'loan.create'; fields: Fields }
  | { kind: 'loan.edit_terms'; loanId: number; fields: Fields }
  | { kind: 'loan.status'; loanId: number; status: string }
  | { kind: 'payment.record'; fields: Fields; waivedFee: number; split?: MonthSplit[] }
  | { kind: 'payment.waive_fee'; paymentId: number; amount: number }
  | { kind: 'payment.edit'; paymentId: number; fields: Fields }
  | { kind: 'payment.delete'; paymentId: number; paymentIds?: number[]; loanId?: number };

export async function createApprovalRequest(req: {
  type: ApprovalType;
  requester: CurrentUser;
  loanId: number | null;
  summary: string;
  amount?: number | null;
  changes?: Change[];
  payload: Payload;
  reason?: string | null;
}): Promise<number> {
  const [row] = await sql`
    INSERT INTO approval_requests
      (type, loan_id, summary, amount, changes, payload, reason, requested_by, requested_by_name)
    VALUES (
      ${req.type}, ${req.loanId}, ${req.summary}, ${req.amount ?? null},
      ${JSON.stringify(req.changes ?? [])}::jsonb, ${JSON.stringify(req.payload)}::jsonb,
      ${req.reason?.trim() || null}, ${req.requester.id}, ${req.requester.name}
    )
    RETURNING id
  `;
  const id = row.id as number;
  await audit({
    actor: req.requester, action: 'approval.requested', entityType: 'approval', entityId: id, loanId: req.loanId,
    summary: `Requested approval: ${req.summary}`,
    details: { approval_id: id, type: req.type, changes: req.changes ?? [], reason: req.reason ?? null },
  });
  return id;
}

/** Apply an approved request. Returns a line for the audit log. */
async function execute(payload: Payload, approver: CurrentUser, requesterName: string): Promise<{ text: string; entityId?: number; loanId?: number }> {
  switch (payload.kind) {
    case 'loan.create': {
      const { loanId, loanNumber } = await createLoan(payload.fields);
      return { text: `Created loan ${loanNumber}`, entityId: loanId, loanId };
    }
    case 'loan.edit_terms':
      await applyLoanTerms(payload.loanId, payload.fields);
      return { text: 'Applied terms change', loanId: payload.loanId };
    case 'loan.status':
      await setLoanStatus(payload.loanId, payload.status);
      return { text: `Status set to ${payload.status}`, loanId: payload.loanId };
    case 'payment.record': {
      const f = { ...payload.fields };
      if (payload.waivedFee > 0) {
        f.late_fee = '0';
        const note = `Late fee waived (${usd(payload.waivedFee)}) · approved by ${approver.name}`;
        f.notes = f.notes?.trim() ? `${f.notes.trim()} · ${note}` : note;
      }
      const ids = payload.split?.length ? await insertPayments(splitPaymentFields(f, payload.split)) : [await insertPayment(f)];
      const parts = ids.length > 1 ? `, split into ${ids.length} payments for ${payload.split!.map(x => x.month).join(', ')}` : '';
      return { text: `Recorded payment ${usd(parseFloat(f.amount_paid) || 0)}${parts} (requested by ${requesterName})`, entityId: ids[0], loanId: parseInt(f.loan_id) };
    }
    case 'payment.waive_fee':
      await waiveLateFee(payload.paymentId, `Late fee waived (${usd(payload.amount)}) · requested by ${requesterName}, approved by ${approver.name}`);
      return { text: `Waived late fee ${usd(payload.amount)}`, entityId: payload.paymentId };
    case 'payment.edit':
      await applyPaymentEdit(payload.paymentId, payload.fields);
      return { text: 'Applied payment edit', entityId: payload.paymentId };
    case 'payment.delete':
      if (payload.paymentIds?.length && payload.loanId) {
        const ids = await removePayments(payload.paymentIds, payload.loanId);
        return { text: `Deleted ${ids.length} payment${ids.length !== 1 ? 's' : ''}`, entityId: payload.paymentId, loanId: payload.loanId };
      }
      await removePayment(payload.paymentId);
      return { text: 'Deleted payment', entityId: payload.paymentId };
  }
}

export async function decideApproval(
  id: number,
  decision: 'approve' | 'reject',
  comment: string,
): Promise<{ ok: boolean; error?: string }> {
  const decider = await requireAllow('approvals.decide');
  if (decision === 'reject' && !comment.trim()) return { ok: false, error: 'A comment is required to reject a request.' };

  // Claim the request atomically: only a pending request by someone else can be decided, exactly once.
  const [req] = await sql`
    UPDATE approval_requests SET
      status = ${decision === 'approve' ? 'approved' : 'rejected'},
      decided_by = ${decider.id}, decided_by_name = ${decider.name}, decided_at = NOW(),
      decision_comment = ${comment.trim() || null}
    WHERE id = ${id} AND status = 'pending' AND COALESCE(requested_by, -1) <> ${decider.id}
    RETURNING id, type, loan_id, summary, payload, requested_by_name, requested_by
  `;
  if (!req) {
    const [cur] = await sql`SELECT status, requested_by FROM approval_requests WHERE id = ${id}`;
    if (!cur) return { ok: false, error: 'Request not found.' };
    if (cur.requested_by === decider.id) return { ok: false, error: 'You cannot decide your own request.' };
    return { ok: false, error: `This request is already ${cur.status}.` };
  }

  if (decision === 'reject') {
    await audit({
      actor: decider, action: 'approval.rejected', entityType: 'approval', entityId: id, loanId: req.loan_id as number | null,
      summary: `Rejected: ${req.summary}`, details: { approval_id: id, comment, requested_by: req.requested_by_name },
    });
    return { ok: true };
  }

  try {
    const result = await execute(req.payload as Payload, decider, (req.requested_by_name as string) ?? 'unknown');
    await audit({
      actor: decider, action: 'approval.approved', entityType: 'approval', entityId: id,
      loanId: (req.loan_id as number | null) ?? result.loanId ?? null,
      summary: `Approved: ${req.summary} — ${result.text}`,
      details: { approval_id: id, comment: comment || null, requested_by: req.requested_by_name, applied_entity_id: result.entityId ?? null },
    });
    return { ok: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sql`UPDATE approval_requests SET status = 'failed', error = ${msg} WHERE id = ${id}`;
    await audit({
      actor: decider, action: 'approval.failed', entityType: 'approval', entityId: id, loanId: req.loan_id as number | null,
      summary: `Approval could not be applied: ${req.summary}`, details: { approval_id: id, error: msg },
    });
    return { ok: false, error: `Approved, but applying it failed: ${msg}` };
  }
}

export async function cancelApproval(id: number, user: CurrentUser): Promise<{ ok: boolean; error?: string }> {
  const [req] = await sql`
    UPDATE approval_requests SET status = 'cancelled', decided_by = ${user.id}, decided_by_name = ${user.name}, decided_at = NOW()
    WHERE id = ${id} AND status = 'pending' AND requested_by = ${user.id}
    RETURNING id, loan_id, summary
  `;
  if (!req) return { ok: false, error: 'Only your own pending requests can be cancelled.' };
  await audit({
    actor: user, action: 'approval.cancelled', entityType: 'approval', entityId: id, loanId: req.loan_id as number | null,
    summary: `Cancelled request: ${req.summary}`,
  });
  return { ok: true };
}

export async function listApprovals(scope: 'pending' | 'decided' = 'pending', limit = 100): Promise<ApprovalRequest[]> {
  const rows = scope === 'pending'
    ? await sql`
        SELECT a.*, a.amount::float AS amount, a.requested_at::text AS requested_at, a.decided_at::text AS decided_at, l.loan_number
        FROM approval_requests a LEFT JOIN loans l ON l.id = a.loan_id
        WHERE a.status = 'pending' ORDER BY a.requested_at ASC LIMIT ${limit}`
    : await sql`
        SELECT a.*, a.amount::float AS amount, a.requested_at::text AS requested_at, a.decided_at::text AS decided_at, l.loan_number
        FROM approval_requests a LEFT JOIN loans l ON l.id = a.loan_id
        WHERE a.status <> 'pending' ORDER BY a.decided_at DESC NULLS LAST LIMIT ${limit}`;
  return rows.map(r => {
    const { payload: _payload, ...rest } = r as Record<string, unknown>;
    void _payload;
    return rest as unknown as ApprovalRequest;
  });
}

export async function pendingApprovalCount(): Promise<number> {
  const [r] = await sql`SELECT COUNT(*)::int AS n FROM approval_requests WHERE status = 'pending'`;
  return (r?.n as number) ?? 0;
}
