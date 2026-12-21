// Developer showcase of the UI primitives and app patterns (F03-S2, S6, S7 checks).
// Not linked from product navigation.
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { SampleEchoForm } from '@/components/sample-echo-form';
import { ThemeToggle } from '@/components/theme-toggle';
import { EmptyStateDemo, ErrorBoundaryDemo, ToastDemo } from '@/components/ui-kit-demos';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export const metadata: Metadata = { title: 'UI kit · AI Interviewer' };

const sampleRows = [
  { name: 'Jane Doe', role: 'Backend Engineer', status: 'Completed', score: '4.2' },
  { name: 'John Smith', role: 'Frontend Engineer', status: 'In progress', score: '—' },
  { name: 'Alex Example', role: 'Data Analyst', status: 'Invited', score: '—' },
] as const;

const statusVariant = {
  Completed: 'success',
  'In progress': 'warning',
  Invited: 'secondary',
} as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium tracking-wide text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

export default function UiKitPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-10 px-4 py-10">
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">UI kit</h1>
          <p className="text-sm text-muted-foreground">
            shadcn/ui primitives with the app theme tokens. Toggle dark mode to check both themes.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="ghost" asChild>
            <Link href="/">Home</Link>
          </Button>
          <ThemeToggle />
        </div>
      </header>

      <Section title="Button">
        <div className="flex flex-wrap gap-2">
          <Button>Default</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Section>

      <Section title="Badge">
        <div className="flex flex-wrap gap-2">
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="success">Success</Badge>
          <Badge variant="warning">Warning</Badge>
          <Badge variant="destructive">Destructive</Badge>
          <Badge variant="outline">Outline</Badge>
        </div>
      </Section>

      <Section title="Input">
        <div className="grid max-w-sm gap-3">
          <Input placeholder="jane.doe@example.com" type="email" />
          <Input placeholder="Invalid state" aria-invalid />
          <Input placeholder="Disabled" disabled />
        </div>
      </Section>

      <Section title="Card + Dialog">
        <Card className="max-w-sm">
          <CardHeader>
            <CardTitle>Senior Backend Engineer</CardTitle>
            <CardDescription>Interview plan · 6 questions · ~30 min</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            Scores are decision support only; a recruiter always makes the final call.
          </CardContent>
          <CardFooter className="gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button>Open dialog</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Invite candidate</DialogTitle>
                  <DialogDescription>
                    The candidate receives a one-time interview link by email.
                  </DialogDescription>
                </DialogHeader>
                <Input placeholder="jane.doe@example.com" type="email" />
                <DialogFooter>
                  <DialogClose asChild>
                    <Button variant="outline">Cancel</Button>
                  </DialogClose>
                  <DialogClose asChild>
                    <Button>Send invite</Button>
                  </DialogClose>
                </DialogFooter>
              </DialogContent>
            </Dialog>
            <Button variant="outline">Secondary action</Button>
          </CardFooter>
        </Card>
      </Section>

      <Section title="Table">
        <Card className="py-2">
          <CardContent className="px-2">
            <Table>
              <TableCaption>Sample data only.</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Candidate</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sampleRows.map((row) => (
                  <TableRow key={row.name}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell>{row.role}</TableCell>
                    <TableCell>
                      <Badge variant={statusVariant[row.status]}>{row.status}</Badge>
                    </TableCell>
                    <TableCell className="text-right">{row.score}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </Section>

      <Section title="Skeleton">
        <div className="flex items-center gap-4">
          <Skeleton className="size-12 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-4 w-40" />
          </div>
        </div>
      </Section>

      <Section title="Form (shared Zod schema + React Hook Form)">
        <SampleEchoForm />
      </Section>

      <Section title="Toasts">
        <ToastDemo />
      </Section>

      <Section title="Empty state">
        <EmptyStateDemo />
      </Section>

      <Section title="Error boundary">
        <p className="text-sm text-muted-foreground">
          Replaces this page with the app error screen; use “Try again” to recover.
        </p>
        <ErrorBoundaryDemo />
      </Section>
    </main>
  );
}
