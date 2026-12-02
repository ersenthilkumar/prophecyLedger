'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { signOutAction } from '@/app/actions/auth';
import { PermissionsProvider } from './PermissionsContext';
import type { Mode, Perm, Role } from '@/lib/authz';

type NavItem = { href: string; label: string; icon: string; match: (p: string) => boolean; badge?: number };

const ICONS = {
  portfolio: 'M3 13h8V3H3zM13 21h8V11h-8zM13 3v6h8V3zM3 21h8v-6H3z',
  payments:  'M2 7h20v10H2zM2 11h20M6 15h4',
  reminders: 'M3 8l9 6 9-6M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
  imports:   'M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2',
  rent:      'M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6',
  reports:   'M4 20V10M10 20V4M16 20v-6M2 20h20',
  invest:    'M3 17l6-6 4 4 8-8M14 7h7v7',
  tax:       'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h4',
  approvals: 'M9 12l2 2 4-4M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z',
  audit:     'M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2M9 12h6M9 16h4',
  team:      'M17 20h5v-2a3 3 0 00-5.4-1.8M17 20H7m10 0v-2c0-.7-.1-1.3-.4-1.8M7 20H2v-2a3 3 0 015.4-1.8M7 20v-2c0-.7.1-1.3.4-1.8m0 0a5 5 0 019.2 0M15 7a3 3 0 11-6 0 3 3 0 016 0z',
  settings:  'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
};

function Icon({ d }: { d: string }) {
  return (
    <svg className="w-[18px] h-[18px] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function AppShell({
  user, perms, pendingImports, pendingApprovals, children,
}: {
  user: { id: number; name: string; role: Role; roleLabel: string };
  perms: Record<Perm, Mode>;
  pendingImports: number;
  pendingApprovals: number;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const userName = user.name;

  const nav: NavItem[] = [
    { href: '/',            label: 'Portfolio',       icon: ICONS.portfolio, match: p => p === '/' || p.startsWith('/loans') },
    { href: '/payments',    label: 'Payments',        icon: ICONS.payments,  match: p => p.startsWith('/payments') },
    { href: '/reminders',   label: 'Reminders',       icon: ICONS.reminders, match: p => p.startsWith('/reminders') },
    { href: '/suggestions', label: 'Bank imports',    icon: ICONS.imports,   match: p => p.startsWith('/suggestions'), badge: pendingImports },
    { href: '/rent',        label: 'Rent properties', icon: ICONS.rent,      match: p => p.startsWith('/rent') },
    { href: '/investments', label: 'Investments',     icon: ICONS.invest,    match: p => p.startsWith('/investments') },
    { href: '/reports',     label: 'Reports',         icon: ICONS.reports,   match: p => p.startsWith('/reports') },
    ...(perms['tax.manage'] !== 'deny' ? [{ href: '/tax-forms', label: 'Form 1098', icon: ICONS.tax, match: (p: string) => p.startsWith('/tax-forms') }] : []),
    { href: '/approvals',   label: 'Approvals',       icon: ICONS.approvals, match: p => p.startsWith('/approvals'), badge: pendingApprovals },
    ...(perms['audit.view'] !== 'deny' ? [{ href: '/audit', label: 'Audit log', icon: ICONS.audit, match: (p: string) => p.startsWith('/audit') }] : []),
    ...(perms['users.manage'] !== 'deny' ? [{ href: '/team', label: 'Team', icon: ICONS.team, match: (p: string) => p.startsWith('/team') }] : []),
    { href: '/settings',    label: 'Settings',        icon: ICONS.settings,  match: p => p.startsWith('/settings') },
  ];

  const initials = userName.split(/\s+/).filter(Boolean).map(s => s[0]).slice(0, 2).join('').toUpperCase() || '?';

  return (
    <div className="min-h-screen lg:flex bg-background text-foreground">
      {/* Sidebar: a column on desktop, a top bar with scrolling nav on smaller screens */}
      <aside className="bg-navy text-slate-300 lg:w-[248px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto">
        <div className="flex lg:flex-col lg:h-full gap-4 lg:gap-7 px-4 py-3 lg:px-4 lg:py-6 items-center lg:items-stretch">
          <Link href="/" className="flex items-center gap-3 px-1 lg:px-2 shrink-0">
            <span className="w-9 h-9 rounded-[10px] bg-accent text-white flex items-center justify-center font-display font-bold text-[15px]">PL</span>
            <span className="hidden sm:block">
              <span className="block text-white font-display font-bold text-base leading-tight">ProphecyLedger</span>
              <span className="block text-slate-400 text-[11px] tracking-[0.08em] mt-0.5">LENDING OPERATIONS</span>
            </span>
          </Link>

          <nav aria-label="Main navigation" className="flex lg:flex-col gap-1 overflow-x-auto flex-1 lg:flex-none -mx-1 px-1">
            {nav.map(item => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 min-h-11 px-3 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                    active ? 'bg-accent text-white' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon d={item.icon} />
                  <span className="flex-1">{item.label}</span>
                  {!!item.badge && (
                    <span className="min-w-[22px] h-5 px-1.5 rounded-full bg-amber-400 text-navy text-[11px] font-bold inline-flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="lg:mt-auto flex items-center gap-2.5 lg:pt-3 lg:border-t lg:border-navy-line shrink-0">
            <span className="w-[34px] h-[34px] rounded-full bg-slate-700 text-white text-xs font-bold hidden lg:flex items-center justify-center">{initials}</span>
            <div className="min-w-0 flex-1 hidden lg:block">
              <p className="text-white text-[13px] font-semibold truncate">{userName || 'Signed in'}</p>
              <p className="text-slate-400 text-[11px] truncate">{user.roleLabel}</p>
            </div>
            <form action={signOutAction}>
              <button type="submit" className="min-h-11 px-3 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-white/10 transition-colors">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0">
        <PermissionsProvider value={{ userId: user.id, role: user.role, roleLabel: user.roleLabel, perms }}>
          {children}
        </PermissionsProvider>
      </div>
    </div>
  );
}

/** Light page header used at the top of every staff page. */
export function PageHeader({
  eyebrow, title, subtitle, actions,
}: {
  eyebrow?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-semibold text-slate-600 tracking-[0.08em] uppercase">{eyebrow}</p>}
        <h1 className="mt-1 font-display text-[28px] sm:text-[30px] font-bold tracking-tight text-slate-900 leading-tight">{title}</h1>
        {subtitle && <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </header>
  );
}
