'use client';

import {
  SESSION_ANSWER_MAX_LENGTH,
  submitSessionMessageRequestSchema,
  type SubmitSessionMessageRequest,
} from '@aiinterviewer/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { SendHorizontalIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { readAnswerDraft, writeAnswerDraft } from '@/lib/interview/answer-draft';
import { cn } from '@/lib/utils';

/**
 * The candidate's answer box (F09-S10): the shared schema validates it, Ctrl/Cmd+Enter sends,
 * and the text is only cleared once the server has stored the answer (a failure keeps it).
 * S12: the text is also kept in this tab's sessionStorage (per session), so a refresh, a crash
 * or a lost connection never loses what the candidate wrote.
 */
export function AnswerBox({
  sessionId,
  isStored,
  enabled,
  placeholder,
  onSend,
  onPaste,
}: {
  sessionId: string;
  /** Whether a text is already the latest stored answer (a draft left by a send that got through). */
  isStored: (text: string) => boolean;
  enabled: boolean;
  placeholder: string;
  onSend: (content: string) => Promise<boolean>;
  /** S13: text was pasted (only its length is reported, never the text). */
  onPaste?: (pastedText: string) => void;
}) {
  const [restored] = useState(() => {
    const draft = readAnswerDraft(sessionId);
    return draft && !isStored(draft) ? draft : '';
  });
  const form = useForm<SubmitSessionMessageRequest>({
    resolver: zodResolver(submitSessionMessageRequestSchema),
    defaultValues: { content: restored },
  });
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const content = useWatch({ control: form.control, name: 'content' });
  const length = content.length;

  useEffect(() => {
    writeAnswerDraft(sessionId, content);
  }, [sessionId, content]);
  const error = form.formState.errors.content?.message;

  // Put the cursor back in the box whenever it becomes the candidate's turn.
  useEffect(() => {
    if (enabled) textareaRef.current?.focus();
  }, [enabled]);

  const submit = form.handleSubmit(async ({ content }) => {
    if (await onSend(content)) form.reset({ content: '' });
  });
  const { ref, ...field } = form.register('content');

  return (
    <form
      noValidate
      onSubmit={(e) => void submit(e)}
      className="space-y-1.5 border-t bg-background p-3"
      aria-label="Your answer"
    >
      <div className="flex items-end gap-2">
        <Textarea
          {...field}
          ref={(el) => {
            ref(el);
            textareaRef.current = el;
          }}
          rows={3}
          maxLength={SESSION_ANSWER_MAX_LENGTH}
          disabled={!enabled}
          placeholder={placeholder}
          aria-label="Your answer"
          aria-invalid={error ? true : undefined}
          aria-describedby="answer-hint"
          className="max-h-60 min-h-20 resize-none"
          onPaste={(e) => onPaste?.(e.clipboardData.getData('text'))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              if (enabled) void submit();
            }
          }}
        />
        <Button type="submit" size="icon" disabled={!enabled} aria-label="Send answer">
          <SendHorizontalIcon />
        </Button>
      </div>
      <div id="answer-hint" className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span className={cn(error && 'text-destructive')} role={error ? 'alert' : undefined}>
          {error ?? 'Press Ctrl+Enter to send.'}
        </span>
        <span className={cn(length > SESSION_ANSWER_MAX_LENGTH * 0.9 && 'text-warning')}>
          {length.toLocaleString()} / {SESSION_ANSWER_MAX_LENGTH.toLocaleString()}
        </span>
      </div>
    </form>
  );
}
