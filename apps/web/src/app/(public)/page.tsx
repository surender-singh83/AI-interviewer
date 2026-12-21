// Placeholder landing page. Real marketing copy is out of scope for the MVP specs.
import Link from 'next/link';

import { Button } from '@/components/ui/button';

export default function LandingPage() {
  return (
    <section className="flex flex-col items-start gap-6 py-8 md:py-16">
      <h1 className="max-w-2xl text-3xl font-semibold tracking-tight md:text-5xl">
        Structured interviews, run by AI, decided by people.
      </h1>
      <p className="max-w-xl text-muted-foreground">
        Create a job, get an interview plan, invite candidates to a text interview, and review
        evidence-backed scores.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/signup">Get started</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/dashboard">Recruiter app</Link>
        </Button>
        <Button variant="ghost" asChild>
          <Link href="/ui-kit">UI kit</Link>
        </Button>
      </div>
    </section>
  );
}
