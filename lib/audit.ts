/* Append-only audit log. */

import { sql } from './db';
import { ROLE_LABELS, type CurrentUser } from './authz';

export type Change = { field: string; before: string; after: string };

export type AuditEntry = {
  id: number;
  at: string;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  loan_id: number | null;
  summary: string;
  details: { changes?: Change[]; [k: string]: unknown } | null;
};

/** Record one change. Never throws: an audit failure is logged but doesn't undo the action. */
export async function audit(entry: {
  actor: CurrentUser | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  loanId?: number | null;
  summary: string;
  details?: Record<string, unknown> | null;
}): Promise<void> {
  try {
    await sql`
      INSERT INTO audit_log (actor_id, actor_name, actor_role, action, entity_type, entity_id, loan_id, summary, details)
      VALUES (
        ${entry.actor?.id ?? null},
        ${entry.actor?.name ?? 'System'},
        ${entry.actor ? ROLE_LABELS[entry.actor.role] : null},
        ${entry.action},
        ${entry.entityType},
        ${entry.entityId == null ? null : String(entry.entityId)},
        ${entry.loanId ?? null},
        ${entry.summary},
        ${entry.details ? JSON.stringify(entry.details) : null}::jsonb
      )
    `;
  } catch (e) {
    console.error('audit log write failed', entry.action, e);
  }
}

export async function getAuditLog(opts: { loanId?: number; limit?: number; action?: string; actor?: string } = {}): Promise<AuditEntry[]> {
  const limit = Math.min(opts.limit ?? 300, 1000);
  const rows = await sql`
    SELECT id, at::text AS at, actor_name, actor_role, action, entity_type, entity_id, loan_id, summary, details
    FROM audit_log
    WHERE (${opts.loanId ?? null}::int IS NULL OR loan_id = ${opts.loanId ?? null})
      AND (${opts.action ?? null}::text IS NULL OR action LIKE ${(opts.action ?? '') + '%'})
      AND (${opts.actor ?? null}::text IS NULL OR actor_name ILIKE ${'%' + (opts.actor ?? '') + '%'})
    ORDER BY at DESC
    LIMIT ${limit}
  `;
  return rows as AuditEntry[];
}

/** Field-by-field differences between a stored row and new values, for display and the log. */
export function diff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>,
): Change[] {
  const norm = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim();
  const changes: Change[] = [];
  for (const [key, label] of Object.entries(labels)) {
    if (!(key in after)) continue;
    const b = norm(before[key]);
    const a = norm(after[key]);
    // numeric fields compare by value so "12" and "12.000" don't count as a change
    const numeric = b !== '' && a !== '' && !isNaN(Number(b)) && !isNaN(Number(a));
    if (numeric ? Number(b) !== Number(a) : b !== a) changes.push({ field: label, before: b || '—', after: a || '—' });
  }
  return changes;
}
