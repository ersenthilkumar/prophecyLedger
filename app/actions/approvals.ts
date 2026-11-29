'use server';

import { revalidatePath } from 'next/cache';
import { AuthzError, getCurrentUser } from '@/lib/authz';
import { cancelApproval, decideApproval } from '@/lib/approvals';

type Result = { ok: boolean; error?: string };

function refresh() {
  revalidatePath('/approvals');
  revalidatePath('/');
  revalidatePath('/loans/[id]', 'page');
}

async function run(fn: () => Promise<Result>): Promise<Result> {
  try {
    const r = await fn();
    if (r.ok) refresh();
    return r;
  } catch (e) {
    return { ok: false, error: e instanceof AuthzError || e instanceof Error ? e.message : String(e) };
  }
}

export async function approveRequest(id: number, comment: string): Promise<Result> {
  return run(() => decideApproval(id, 'approve', comment));
}

export async function rejectRequest(id: number, comment: string): Promise<Result> {
  return run(() => decideApproval(id, 'reject', comment));
}

export async function cancelRequest(id: number): Promise<Result> {
  return run(async () => {
    const user = await getCurrentUser();
    if (!user?.active) return { ok: false, error: 'You are not signed in.' };
    return cancelApproval(id, user);
  });
}
