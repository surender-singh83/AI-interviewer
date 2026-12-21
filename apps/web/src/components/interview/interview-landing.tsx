'use client';

import {
  CONSENT_TEXT,
  consentRequestSchema,
  type CandidateSession,
  type PublicInvite,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  BotIcon,
  CheckCircle2Icon,
  ClockIcon,
  LinkIcon,
  MessageSquareTextIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useForm, type Resolver } from 'react-hook-form';
import type { z } from 'zod';

import { CheckboxField } from '@/components/form/checkbox-field';
import { FormAlert } from '@/components/form/form-alert';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Skeleton } from '@/components/ui/skeleton';
import { applyFormError } from '@/lib/api';
import { useAcceptConsent, useCandidateSession, usePublicInvite } from '@/lib/hooks/use-candidates';

import { SystemCheckList, systemCheckPasses, useSystemCheck } from './system-check';

const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  hi: 'Hindi',
};

const UNUSABLE: Record<
  'EXPIRED' | 'REVOKED' | 'INVALID' | 'USED',
  { title: string; body: string }
> = {
  EXPIRED: {
    title: 'This interview link has expired',
    body: 'Please contact the recruiter who invited you and ask for a new link.',
  },
  REVOKED: {
    title: 'This interview link is no longer active',
    body: 'The link was replaced or withdrawn. If you were sent a newer email, use the link in that one, or contact the recruiter.',
  },
  INVALID: {
    title: 'We could not find this interview',
    body: 'Check that you opened the full link from your invitation email.',
  },
  USED: {
    title: 'This interview link has already been used',
    body: 'Each link works once. If you need to continue on this device, open it in the browser you started with, or ask the recruiter for a new link.',
  },
};

/**
 * Candidate landing page (F06-S10): checks the invite link, explains the interview and records
 * consent. The token is passed to the API only; it is never rendered or logged.
 */
export function InterviewLanding({ token }: { token: string }) {
  const invite = usePublicInvite(token);
  // A used link may still have a live session in this browser (consented earlier).
  const session = useCandidateSession(invite.data?.state === 'USED');

  if (invite.isPending) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-40 w-full" />
        </CardContent>
      </Card>
    );
  }

  if (invite.error) {
    return (
      <StatusCard
        title="Something went wrong"
        body="We could not check your interview link. Please try again in a moment."
        action={<Button onClick={() => void invite.refetch()}>Try again</Button>}
      />
    );
  }

  const data = invite.data;
  if (data.state === 'USED') {
    if (session.isPending) return <Skeleton className="h-48 w-full" />;
    if (session.data) return <ReadyCard token={token} session={session.data} />;
  }
  if (data.state !== 'VALID') {
    return <StatusCard {...UNUSABLE[data.state]} />;
  }
  return <ConsentCard token={token} invite={data} />;
}

function StatusCard({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <Card data-testid="interview-status">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LinkIcon className="size-5 text-muted-foreground" />
          {title}
        </CardTitle>
        <CardDescription>{body}</CardDescription>
      </CardHeader>
      {action && <CardFooter>{action}</CardFooter>}
    </Card>
  );
}

function ConsentCard({
  token,
  invite,
}: {
  token: string;
  invite: Extract<PublicInvite, { state: 'VALID' }>;
}) {
  const accept = useAcceptConsent(token);
  const schema = consentRequestSchema.pick({ accepted: true });
  const form = useForm<{ accepted: boolean }, unknown, z.output<typeof schema>>({
    // The checkbox starts unticked (false); the schema only accepts true.
    resolver: zodResolver(schema) as Resolver<
      { accepted: boolean },
      unknown,
      z.output<typeof schema>
    >,
    defaultValues: { accepted: false },
  });

  if (accept.data) return <ReadyCard token={token} session={accept.data} />;

  return (
    <Card>
      <CardHeader>
        <CardDescription>{invite.orgName}</CardDescription>
        <CardTitle className="text-2xl">
          Hi {invite.candidateFirstName}, welcome to your interview for {invite.jobTitle}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* F12-S11: the AI disclosure comes first, before any detail. */}
        <div
          role="note"
          data-testid="ai-disclosure"
          className="flex items-start gap-3 rounded-md border border-primary/30 bg-primary/5 p-4 text-sm"
        >
          <BotIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
          <p>
            <strong>You will be interviewed by an AI.</strong> People at {invite.orgName} review its
            notes and make every decision.{' '}
            <Link href="/candidate-privacy" target="_blank" className="underline">
              Your data and AI interviews
            </Link>
          </p>
        </div>
        <ul className="grid gap-3 text-sm sm:grid-cols-3">
          <li className="flex items-center gap-2 rounded-md border p-3">
            <ClockIcon className="size-4 text-muted-foreground" />
            About {invite.durationMinutes} minutes
          </li>
          <li className="flex items-center gap-2 rounded-md border p-3">
            <MessageSquareTextIcon className="size-4 text-muted-foreground" />
            Up to {invite.maxQuestions} questions
          </li>
          <li className="flex items-center gap-2 rounded-md border p-3">
            Language: {LANGUAGE_LABELS[invite.language] ?? invite.language}
          </li>
        </ul>

        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">Before you start</h2>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Find a quiet place and a stable internet connection.</li>
            <li>Answer in your own words; there are no trick questions.</li>
            <li>This link works once. Finish the interview in this browser.</li>
          </ul>
        </section>

        <section className="space-y-2 rounded-md bg-muted/60 p-4 text-sm">
          <h2 className="font-semibold">How your interview is used</h2>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            {CONSENT_TEXT.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>

        <Form {...form}>
          <form
            noValidate
            className="space-y-4"
            onSubmit={form.handleSubmit(() =>
              accept.mutate(
                { consentVersion: invite.consentVersion, accepted: true },
                { onError: (err) => applyFormError(err, form.setError) },
              ),
            )}
          >
            <FormAlert>{form.formState.errors.root?.message}</FormAlert>
            <CheckboxField
              control={form.control}
              name="accepted"
              label="I have read the above and agree to take this interview."
            />
            <Button type="submit" size="lg" disabled={accept.isPending}>
              {accept.isPending ? 'Starting…' : 'Start interview'}
            </Button>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

function ReadyCard({ token, session }: { token: string; session: CandidateSession }) {
  const checks = useSystemCheck();
  const ready = checks !== null && systemCheckPasses(checks);
  return (
    <Card data-testid="interview-ready">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CheckCircle2Icon className="size-5 text-success" />
          You&apos;re all set, {session.candidateFirstName}
        </CardTitle>
        <CardDescription>
          Your consent for the {session.jobTitle} interview at {session.orgName} is recorded.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm text-muted-foreground">
        <p>
          The interviewer will greet you and ask the first question. Answer in the chat at your own
          pace; your answers are saved as you go, and the chat reconnects by itself if your
          connection drops.
        </p>
        {checks && <SystemCheckList items={checks} />}
      </CardContent>
      <CardFooter>
        {ready ? (
          <Button asChild size="lg">
            <Link href={`/interview/${encodeURIComponent(token)}/session`}>Open the interview</Link>
          </Button>
        ) : (
          <Button size="lg" disabled>
            Open the interview
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
