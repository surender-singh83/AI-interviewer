import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';

import { QueryProvider } from '@/components/providers/query-provider';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@/components/ui/sonner';

import './globals.css';

export const metadata: Metadata = {
  title: 'AI Interviewer',
  description: 'AI-conducted interviews with human-reviewed, evidence-backed scoring.',
};

// Reading the per-request CSP nonce (src/proxy.ts) renders every page per request, which nonces
// require: a page prerendered at build time would carry no nonce and its scripts would be blocked.
export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    // next-themes sets the theme class on <html> before hydration, so the attribute mismatch is expected.
    <html lang="en" suppressHydrationWarning>
      {/* Browser extensions (Grammarly, ColorZilla, …) add attributes to <body> before hydration. */}
      <body className="min-h-dvh" suppressHydrationWarning>
        <ThemeProvider nonce={nonce}>
          <QueryProvider>
            {children}
            <Toaster />
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
