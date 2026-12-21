'use client';

import { FINAL_SESSION_STATUSES } from '@aiinterviewer/shared';
import { MonitorSmartphoneIcon, RotateCwIcon } from 'lucide-react';
import Link from 'next/link';

import { FormAlert } from '@/components/form/form-alert';
import { Button } from '@/components/ui/button';
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useInterviewChat } from '@/lib/hooks/use-interview-chat';
import { answerWasStored, canAnswer, canEnd, chatLines } from '@/lib/interview/chat-state';
import { pasteEvent } from '@/lib/interview/telemetry';

import { AnswerBox } from './answer-box';
import { CompletionPanel } from './completion-panel';
import { InterviewHeader } from './interview-header';
import { MessageList } from './message-list';
import { OfflineBanner, PausedBanner } from './status-banner';

/**
 * The candidate's live interview chat (F09-S10): streamed interviewer messages and the answer box.
 * S11: progress, countdown and "End interview" in the header; the completion panel at the end.
 * S12: reconnect (offline banner, answers wait for the connection), pause banner, kept drafts.
 */
export function InterviewSession({ token }: { token: string }) {
  const { state, sendAnswer, retry, takeOver, endInterview, reconnectNow, resume, reportEvent } =
    useInterviewChat();
  const { session, error } = state;

  if (!session) {
    if (state.offline) {
      return (
        <Card data-testid="interview-offline">
          <CardHeader>
            <CardTitle>Waiting for the connection…</CardTitle>
            <CardDescription>
              Your interview will open as soon as you are back online.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button variant="outline" onClick={reconnectNow}>
              Try now
            </Button>
          </CardFooter>
        </Card>
      );
    }
    if (state.loading) {
      return (
        <div className="space-y-4" aria-busy="true" aria-label="Opening your interview">
          <Skeleton className="h-24 w-3/4" />
          <Skeleton className="ml-auto h-16 w-1/2" />
        </div>
      );
    }
    return (
      <Card data-testid="interview-unavailable">
        <CardHeader>
          <CardTitle>We could not open your interview</CardTitle>
          <CardDescription>{error?.message}</CardDescription>
        </CardHeader>
        <CardFooter className="gap-2">
          {error?.kind === 'expired' ? (
            <Button asChild>
              <Link href={`/interview/${encodeURIComponent(token)}`}>Back to the invitation</Link>
            </Button>
          ) : (
            <Button onClick={retry}>Try again</Button>
          )}
        </CardFooter>
      </Card>
    );
  }

  const finished = FINAL_SESSION_STATUSES.includes(session.status);
  const answerable = canAnswer(state);

  return (
    <section
      className="flex h-[calc(100dvh-7.5rem)] min-h-96 flex-col overflow-hidden rounded-xl border bg-muted/20"
      aria-label="Live interview"
      data-testid="interview-session"
      data-status={session.status.toLowerCase()}
    >
      {!finished && (
        <InterviewHeader
          session={session}
          syncedAt={state.syncedAt}
          canEnd={canEnd(state)}
          ending={state.ending}
          onEnd={() => void endInterview()}
        />
      )}

      {session.openElsewhere && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-3 text-sm"
        >
          <span className="flex items-center gap-2">
            <MonitorSmartphoneIcon className="size-4 text-muted-foreground" />
            This interview is open in another tab or window.
          </span>
          <Button size="sm" onClick={takeOver} disabled={state.loading}>
            Continue here
          </Button>
        </div>
      )}

      {state.offline && !finished && <OfflineBanner onRetryNow={reconnectNow} />}
      {!state.offline && session.status === 'PAUSED' && !session.openElsewhere && (
        <PausedBanner onContinue={resume} busy={state.loading} />
      )}

      <div className="flex min-h-0 flex-1 flex-col px-3" aria-busy={state.streaming}>
        <MessageList
          lines={chatLines(state)}
          typing={(state.streaming && !state.draft) || state.ending}
        />
      </div>

      {error?.kind === 'retrying' && (
        <p role="status" className="px-4 pb-2 text-sm text-muted-foreground">
          {error.message}
        </p>
      )}
      {error && error.kind !== 'retrying' && (
        <div className="px-3 pb-2">
          <FormAlert>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {error.message}
              {error.kind === 'reply' && (
                <Button size="sm" variant="outline" onClick={retry}>
                  <RotateCwIcon /> Try again
                </Button>
              )}
              {error.kind === 'expired' && (
                <Link className="underline" href={`/interview/${encodeURIComponent(token)}`}>
                  Back to the invitation
                </Link>
              )}
            </span>
          </FormAlert>
        </div>
      )}

      {finished ? (
        <CompletionPanel session={session} />
      ) : (
        !session.openElsewhere && (
          <AnswerBox
            sessionId={session.id}
            isStored={(text) => answerWasStored(session, text)}
            enabled={answerable}
            placeholder={
              state.ending
                ? 'Ending the interview…'
                : session.status === 'PAUSED'
                  ? 'The interview is paused. Continue it to answer.'
                  : answerable && state.offline
                    ? 'You are offline. Keep typing; your answer is sent once you are back online.'
                    : answerable
                      ? 'Type your answer…'
                      : 'Please wait for the interviewer…'
            }
            onSend={sendAnswer}
            onPaste={(text) => {
              const event = pasteEvent(text);
              if (event) reportEvent(event);
            }}
          />
        )
      )}
    </section>
  );
}
