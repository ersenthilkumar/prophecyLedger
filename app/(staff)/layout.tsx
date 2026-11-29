import { auth } from '@/auth';
import { getPendingSuggestionsCount } from '@/app/actions/import';
import AppShell from '@/app/components/AppShell';

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const [session, pending] = await Promise.all([
    auth(),
    getPendingSuggestionsCount().catch(() => 0),
  ]);
  return (
    <AppShell userName={session?.user?.name ?? ''} pendingImports={pending}>
      {children}
    </AppShell>
  );
}
