'use server';

import { revalidatePath } from 'next/cache';
import { AuthzError, requireAllow, type CurrentUser } from '@/lib/authz';
import { audit, diff } from '@/lib/audit';
import { fdToFields, type Fields } from '@/lib/ops';
import {
  COMPANY_LABELS, DIST_KINDS, DIST_KIND_LABELS, INSTRUMENTS, MARK_METHODS, MARK_METHOD_LABELS, ROUNDS, ROUND_FIELD_LABELS,
  ROUND_LABELS, ROUND_STATUSES, deleteCompany, deleteDistribution, deleteMark, deleteRound, getCompany, getRound,
  insertCompany, insertDistribution, insertMark, insertRound, updateCompany, updateRound, type Round,
} from '@/lib/investments';

export type InvResult = { ok: boolean; error?: string; message?: string; id?: number };

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function refresh(companyId?: number) {
  revalidatePath('/investments');
  if (companyId) revalidatePath(`/investments/${companyId}`);
}

async function run(fn: (user: CurrentUser) => Promise<InvResult>): Promise<InvResult> {
  try {
    const user = await requireAllow('investments.manage');
    return await fn(user);
  } catch (e) {
    return { ok: false, error: e instanceof AuthzError || e instanceof Error ? e.message : String(e) };
  }
}

const isDate = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const amountOf = (v: string | undefined) => Number((v ?? '').replace(/[$,\s]/g, ''));

function checkRound(f: Fields): string | null {
  if (!(ROUNDS as readonly string[]).includes(f.round ?? '')) return 'Choose a round.';
  if (!(INSTRUMENTS as readonly string[]).includes(f.instrument ?? '')) return 'Choose an instrument.';
  if (f.status && !(ROUND_STATUSES as readonly string[]).includes(f.status)) return 'Choose a status.';
  if (!isDate(f.investment_date)) return 'Enter the investment date.';
  const a = amountOf(f.amount);
  if (!(a > 0)) return 'Enter the amount invested.';
  return null;
}

/* ── Companies ───────────────────────────────────────────────── */

/** New company, optionally with its first investment in the same step. */
export async function addCompanyAction(fd: FormData): Promise<InvResult> {
  return run(async user => {
    const f = fdToFields(fd);
    if (!f.name?.trim()) return { ok: false, error: 'Enter the company name.' };
    const withRound = !!f.amount?.trim();
    if (withRound) {
      const err = checkRound(f);
      if (err) return { ok: false, error: err };
    }
    const id = await insertCompany(f, user.name);
    await audit({ actor: user, action: 'investment.company_create', entityType: 'inv_company', entityId: id, summary: `Added portfolio company ${f.name.trim()}` });
    if (withRound) {
      const rid = await insertRound(id, f, user.name);
      await audit({
        actor: user, action: 'investment.round_create', entityType: 'inv_round', entityId: rid,
        summary: `Recorded ${ROUND_LABELS[f.round as Round]} investment of ${usd(amountOf(f.amount))} in ${f.name.trim()}`,
      });
    }
    refresh(id);
    return { ok: true, id };
  });
}

export async function updateCompanyAction(id: number, fd: FormData): Promise<InvResult> {
  return run(async user => {
    const before = await getCompany(id);
    if (!before) return { ok: false, error: 'Company not found.' };
    const f = fdToFields(fd);
    if (!f.name?.trim()) return { ok: false, error: 'Enter the company name.' };
    await updateCompany(id, f);
    const after = await getCompany(id);
    const changes = diff(before, after ?? {}, COMPANY_LABELS);
    if (changes.length) {
      await audit({ actor: user, action: 'investment.company_update', entityType: 'inv_company', entityId: id, summary: `Updated ${f.name.trim()}`, details: { changes } });
    }
    refresh(id);
    return { ok: true, message: changes.length ? 'Saved.' : 'No changes.' };
  });
}

export async function deleteCompanyAction(id: number): Promise<InvResult> {
  return run(async user => {
    const c = await getCompany(id);
    if (!c) return { ok: false, error: 'Company not found.' };
    await deleteCompany(id);
    await audit({
      actor: user, action: 'investment.company_delete', entityType: 'inv_company', entityId: id,
      summary: `Deleted ${c.name} and all its investments, marks and distributions`,
    });
    refresh();
    return { ok: true };
  });
}

/* ── Rounds ──────────────────────────────────────────────────── */

export async function addRoundAction(companyId: number, fd: FormData): Promise<InvResult> {
  return run(async user => {
    const c = await getCompany(companyId);
    if (!c) return { ok: false, error: 'Company not found.' };
    const f = fdToFields(fd);
    const err = checkRound(f);
    if (err) return { ok: false, error: err };
    const id = await insertRound(companyId, f, user.name);
    await audit({
      actor: user, action: 'investment.round_create', entityType: 'inv_round', entityId: id,
      summary: `Recorded ${ROUND_LABELS[f.round as Round]} investment of ${usd(amountOf(f.amount))} in ${c.name}`,
    });
    refresh(companyId);
    return { ok: true, message: 'Investment added.' };
  });
}

export async function updateRoundAction(id: number, fd: FormData): Promise<InvResult> {
  return run(async user => {
    const before = await getRound(id);
    if (!before) return { ok: false, error: 'Investment not found.' };
    const f = fdToFields(fd);
    const err = checkRound(f);
    if (err) return { ok: false, error: err };
    await updateRound(id, f);
    const after = await getRound(id);
    const c = await getCompany(before.company_id);
    const changes = diff(before, after ?? {}, ROUND_FIELD_LABELS);
    if (changes.length) {
      await audit({
        actor: user, action: 'investment.round_update', entityType: 'inv_round', entityId: id,
        summary: `Updated ${ROUND_LABELS[before.round]} investment in ${c?.name ?? 'company'}`, details: { changes },
      });
    }
    refresh(before.company_id);
    return { ok: true, message: changes.length ? 'Saved.' : 'No changes.' };
  });
}

export async function deleteRoundAction(id: number): Promise<InvResult> {
  return run(async user => {
    const r = await getRound(id);
    if (!r) return { ok: false, error: 'Investment not found.' };
    const c = await getCompany(r.company_id);
    await deleteRound(id);
    await audit({
      actor: user, action: 'investment.round_delete', entityType: 'inv_round', entityId: id,
      summary: `Deleted ${ROUND_LABELS[r.round]} investment of ${usd(r.amount)} (${r.investment_date}) in ${c?.name ?? 'company'}`,
    });
    refresh(r.company_id);
    return { ok: true };
  });
}

/* ── Marks and distributions ─────────────────────────────────── */

export async function addMarkAction(companyId: number, fd: FormData): Promise<InvResult> {
  return run(async user => {
    const c = await getCompany(companyId);
    if (!c) return { ok: false, error: 'Company not found.' };
    const f = fdToFields(fd);
    if (!isDate(f.mark_date)) return { ok: false, error: 'Enter the valuation date.' };
    const v = amountOf(f.value);
    if (!(v >= 0) || f.value?.trim() === '') return { ok: false, error: 'Enter the current value of your holdings.' };
    if (!(MARK_METHODS as readonly string[]).includes(f.method ?? '')) return { ok: false, error: 'Choose a valuation method.' };
    const id = await insertMark(companyId, f, user.name);
    await audit({
      actor: user, action: 'investment.mark', entityType: 'inv_mark', entityId: id,
      summary: `Valued holdings in ${c.name} at ${usd(v)} as of ${f.mark_date} (${MARK_METHOD_LABELS[f.method as keyof typeof MARK_METHOD_LABELS]})`,
    });
    refresh(companyId);
    return { ok: true, message: 'Valuation recorded.' };
  });
}

export async function deleteMarkAction(id: number): Promise<InvResult> {
  return run(async user => {
    const m = await deleteMark(id);
    if (!m) return { ok: false, error: 'Valuation not found.' };
    const c = await getCompany(m.company_id);
    await audit({
      actor: user, action: 'investment.mark_delete', entityType: 'inv_mark', entityId: id,
      summary: `Deleted ${m.mark_date} valuation of ${usd(m.value)} for ${c?.name ?? 'company'}`,
    });
    refresh(m.company_id);
    return { ok: true };
  });
}

export async function addDistributionAction(companyId: number, fd: FormData): Promise<InvResult> {
  return run(async user => {
    const c = await getCompany(companyId);
    if (!c) return { ok: false, error: 'Company not found.' };
    const f = fdToFields(fd);
    if (!isDate(f.dist_date)) return { ok: false, error: 'Enter the date received.' };
    const a = amountOf(f.amount);
    if (!(a > 0)) return { ok: false, error: 'Enter the amount received.' };
    if (!(DIST_KINDS as readonly string[]).includes(f.kind ?? '')) return { ok: false, error: 'Choose a type.' };
    const id = await insertDistribution(companyId, f, user.name);
    await audit({
      actor: user, action: 'investment.distribution', entityType: 'inv_distribution', entityId: id,
      summary: `Recorded ${DIST_KIND_LABELS[f.kind as keyof typeof DIST_KIND_LABELS].toLowerCase()} of ${usd(a)} from ${c.name} on ${f.dist_date}`,
    });
    refresh(companyId);
    return { ok: true, message: 'Proceeds recorded.' };
  });
}

export async function deleteDistributionAction(id: number): Promise<InvResult> {
  return run(async user => {
    const d = await deleteDistribution(id);
    if (!d) return { ok: false, error: 'Entry not found.' };
    const c = await getCompany(d.company_id);
    await audit({
      actor: user, action: 'investment.distribution_delete', entityType: 'inv_distribution', entityId: id,
      summary: `Deleted ${usd(d.amount)} ${DIST_KIND_LABELS[d.kind].toLowerCase()} from ${c?.name ?? 'company'} (${d.dist_date})`,
    });
    refresh(d.company_id);
    return { ok: true };
  });
}
