import Link from 'next/link';

import { FormAlert } from '@/components/form/form-alert';
import { Button } from '@/components/ui/button';

/** Shown when a page that needs a `?token=` from an email is opened without one. */
export function InvalidLink({ action }: { action: { href: string; label: string } }) {
  return (
    <div className="grid gap-4">
      <FormAlert>This link is incomplete. Open it again from your email.</FormAlert>
      <Button variant="outline" asChild>
        <Link href={action.href}>{action.label}</Link>
      </Button>
    </div>
  );
}
