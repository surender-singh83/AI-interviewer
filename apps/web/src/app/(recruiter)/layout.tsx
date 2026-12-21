import type { ReactNode } from 'react';

import { RecruiterMobileNav, RecruiterSidebar } from '@/components/recruiter/recruiter-nav';
import { UserMenu } from '@/components/recruiter/user-menu';
import { ThemeToggle } from '@/components/theme-toggle';

// Recruiter app shell. proxy.ts redirects signed-out visitors to /login before this renders;
// an expired session is caught client-side (401 → silent refresh → /login).
export default function RecruiterLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh">
      <RecruiterSidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
          <RecruiterMobileNav />
          <div className="flex-1" />
          <ThemeToggle />
          <UserMenu />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
  );
}
