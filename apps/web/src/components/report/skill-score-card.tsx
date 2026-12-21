'use client';

import type { SkillScore } from '@aiinterviewer/shared';
import { QuoteIcon } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { scoreCellStyle } from '@/lib/reports/heatmap';
import { cn } from '@/lib/utils';

import { OverrideDialog } from './override-dialog';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Internal rationale codes from F10 shown as plain sentences. */
function readableRationale(rationale: string): string {
  if (rationale.startsWith('NOT_ENOUGH_EVIDENCE'))
    return 'The interview did not cover this skill enough to score it.';
  if (rationale.startsWith('EVIDENCE_NOT_VERIFIED'))
    return 'The AI’s quotes for this skill could not be found in the transcript, so it was not scored.';
  return rationale;
}

/** One skill: score (with the AI original when changed), rationale, evidence and its history. */
export function SkillScoreCard({
  skill,
  canEdit,
  onJump,
}: {
  skill: SkillScore;
  canEdit: boolean;
  onJump: (seq: number) => void;
}) {
  const style = scoreCellStyle(skill.score);
  const changed = skill.overrides.length > 0 && skill.aiScore !== skill.score;

  return (
    <Card
      id={`skill-${skill.id}`}
      className="scroll-mt-20 gap-3 py-4 target:ring-2 target:ring-ring"
    >
      <CardHeader className="flex flex-row items-start justify-between gap-3 px-4">
        <div className="space-y-1">
          <CardTitle className="text-base">{skill.skillName}</CardTitle>
          <div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            <span>Weight {skill.weight}</span>
            {skill.mustHave && <Badge variant="outline">Must-have</Badge>}
            {skill.confidence && <span>· {skill.confidence.toLowerCase()} confidence</span>}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={cn(
              'inline-flex h-9 min-w-12 items-center justify-center rounded-[4px] px-2 text-sm font-semibold',
              style.className,
            )}
            aria-label={skill.score === null ? 'Insufficient data' : `Score ${skill.score} of 5`}
          >
            {skill.score === null ? 'n/a' : `${skill.score}/5`}
          </span>
          {changed && (
            <span className="text-xs text-muted-foreground">
              AI: {skill.aiScore === null ? 'n/a' : `${skill.aiScore}/5`}
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 px-4 text-sm">
        <p>{readableRationale(skill.rationale)}</p>

        {skill.evidence.length > 0 ? (
          <ul className="space-y-1.5" aria-label={`Evidence for ${skill.skillName}`}>
            {skill.evidence.map((e, i) => (
              <li key={`${e.messageId}-${i}`}>
                <button
                  type="button"
                  onClick={() => onJump(e.seq)}
                  className="group flex w-full items-start gap-2 rounded-md border-l-2 border-primary/40 bg-muted/40 px-2 py-1.5 text-left hover:bg-accent"
                >
                  <QuoteIcon
                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <span>
                    <span className="italic">“{e.quote}”</span>{' '}
                    <span className="text-xs whitespace-nowrap text-muted-foreground group-hover:underline">
                      message #{e.seq}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No verified quotes.</p>
        )}
        {skill.rejectedEvidence > 0 && (
          <p className="text-xs text-muted-foreground">
            {skill.rejectedEvidence} quote{skill.rejectedEvidence === 1 ? '' : 's'} from the AI
            could not be found in the transcript and {skill.rejectedEvidence === 1 ? 'was' : 'were'}{' '}
            left out.
          </p>
        )}

        {skill.overrides.length > 0 && (
          <div className="space-y-1.5 rounded-md bg-warning/10 p-2 text-xs">
            <p className="font-medium">Changed by a reviewer</p>
            <ul className="space-y-1">
              {skill.overrides.map((o) => (
                <li key={o.id}>
                  {o.oldScore ?? 'n/a'} → {o.newScore} by {o.userName},{' '}
                  {timeFormat.format(new Date(o.createdAt))}: “{o.reason}”
                </li>
              ))}
            </ul>
          </div>
        )}

        {canEdit && (
          <div className="flex justify-end">
            <OverrideDialog skill={skill} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}
