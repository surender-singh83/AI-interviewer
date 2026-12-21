import type { ReactNode } from 'react';

import { ThemeToggle } from '@/components/theme-toggle';

// Minimal focus layout for candidates: no navigation away from the interview.
export default function CandidateLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-muted/30">
      <header className="flex h-14 items-center justify-between border-b bg-background px-4">
        <span className="font-semibold">AI Interviewer</span>
        <ThemeToggle />
      </header>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-6">{children}</main>
    </div>
  );
}
