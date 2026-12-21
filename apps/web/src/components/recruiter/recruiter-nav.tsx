'use client';

import {
  BarChart3Icon,
  BriefcaseIcon,
  DatabaseIcon,
  LineChartIcon,
  LayoutDashboardIcon,
  MenuIcon,
  ScrollTextIcon,
  UserCogIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useHasRole } from '@/lib/hooks/use-auth';
import { cn } from '@/lib/utils';

type NavItem = { href: string; label: string; icon: LucideIcon; adminOnly?: boolean };

const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboardIcon },
  { href: '/jobs', label: 'Jobs', icon: BriefcaseIcon },
  { href: '/candidates', label: 'Candidates', icon: UsersIcon },
  { href: '/reports', label: 'Reports', icon: BarChart3Icon },
  { href: '/insights', label: 'Score insights', icon: LineChartIcon, adminOnly: true },
  { href: '/settings/team', label: 'Team', icon: UserCogIcon, adminOnly: true },
  { href: '/settings/data', label: 'Data & privacy', icon: DatabaseIcon, adminOnly: true },
  { href: '/settings/audit', label: 'Audit log', icon: ScrollTextIcon, adminOnly: true },
];

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const isAdmin = useHasRole('ADMIN');
  const items = navItems.filter((item) => !item.adminOnly || isAdmin);

  return (
    <nav className="flex flex-col gap-1">
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
              active && 'bg-accent text-accent-foreground',
            )}
          >
            <Icon className="size-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Fixed sidebar on md+ screens. */
export function RecruiterSidebar() {
  return (
    <aside className="hidden w-60 shrink-0 flex-col gap-6 border-r bg-card px-3 py-4 md:flex">
      <Logo href="/dashboard" className="px-3" />
      <NavLinks />
    </aside>
  );
}

/** Hamburger + slide-out sidebar below md. */
export function RecruiterMobileNav() {
  // The layout persists across navigations, so close the sheet explicitly when a link is tapped.
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="md:hidden" aria-label="Open navigation">
          <MenuIcon />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-64 px-3 py-4">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <Logo href="/dashboard" className="px-3" />
        <NavLinks onNavigate={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
