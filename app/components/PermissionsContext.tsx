'use client';

import { createContext, useContext } from 'react';
import type { Mode, Perm, Role } from '@/lib/authz';

export type ClientPermissions = {
  userId: number;
  role: Role;
  roleLabel: string;
  perms: Record<Perm, Mode>;
};

const Ctx = createContext<ClientPermissions | null>(null);

export function PermissionsProvider({ value, children }: { value: ClientPermissions; children: React.ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** For hiding or adapting controls only — the server re-checks every action. */
export function usePermissions() {
  const p = useContext(Ctx);
  const mode = (perm: Perm): Mode => p?.perms[perm] ?? 'deny';
  return {
    role: p?.role ?? 'viewer',
    roleLabel: p?.roleLabel ?? '',
    userId: p?.userId ?? 0,
    mode,
    can: (perm: Perm) => mode(perm) !== 'deny',
    needsApproval: (perm: Perm) => mode(perm) === 'request',
  };
}
