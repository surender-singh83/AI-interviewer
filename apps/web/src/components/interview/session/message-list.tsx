'use client';

import { useEffect, useRef } from 'react';

import type { ChatLine } from '@/lib/interview/chat-state';
import { cn } from '@/lib/utils';

/**
 * The transcript (F09-S10): interviewer on the left, candidate on the right, system notes
 * centred. Follows new text to the bottom unless the candidate scrolled up to re-read.
 */
export function MessageList({ lines, typing }: { lines: ChatLine[]; typing: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(true);
  const last = lines.at(-1);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [lines.length, last?.content, typing]);

  // S12: banners (offline, paused) shrink the list; stay at the bottom if the candidate was there.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (pinnedRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      className="flex-1 overflow-y-auto px-1 py-4"
      data-testid="interview-messages"
    >
      <ol className="flex flex-col gap-3" aria-label="Interview conversation">
        {lines.map((line) => (
          <li
            key={line.key}
            className={cn(
              'flex',
              line.role === 'CANDIDATE' && 'justify-end',
              line.role === 'SYSTEM' && 'justify-center',
            )}
            data-role={line.role.toLowerCase()}
            data-pending={line.pending || undefined}
          >
            {line.role === 'SYSTEM' ? (
              <p className="max-w-[90%] text-center text-xs text-muted-foreground">
                {line.content}
              </p>
            ) : (
              <div
                className={cn(
                  'max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words',
                  line.role === 'INTERVIEWER'
                    ? 'rounded-tl-sm border bg-background'
                    : 'rounded-tr-sm bg-primary text-primary-foreground',
                  line.pending && line.role === 'CANDIDATE' && 'opacity-70',
                )}
              >
                <span className="sr-only">
                  {line.role === 'INTERVIEWER' ? 'Interviewer: ' : 'You: '}
                </span>
                {line.content}
              </div>
            )}
          </li>
        ))}
        {typing && (
          <li className="flex" aria-hidden="true">
            <div className="flex gap-1 rounded-2xl rounded-tl-sm border bg-background px-4 py-3">
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  className="size-1.5 animate-bounce rounded-full bg-muted-foreground"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </div>
          </li>
        )}
      </ol>
    </div>
  );
}
