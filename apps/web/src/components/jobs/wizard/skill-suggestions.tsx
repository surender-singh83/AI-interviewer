'use client';

import type { SuggestedSkill } from '@aiinterviewer/shared';
import { SparklesIcon } from 'lucide-react';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useSuggestSkills } from '@/lib/hooks/use-jobs';
import { SKILL_CATEGORY_LABELS } from '@/lib/jobs/labels';

/**
 * AI skill suggestions (F07-S11). The recruiter picks which suggestions to add to the form; they
 * are saved only when the recruiter saves the skills step.
 */
export function SkillSuggestions({
  jobId,
  hasDescription,
  existingNames,
  room,
  onAdd,
}: {
  jobId: string;
  hasDescription: boolean;
  /** Skills already in the form (lowercased), hidden from the suggestions. */
  existingNames: Set<string>;
  /** How many more skills fit (JOB_MAX_SKILLS). */
  room: number;
  onAdd: (skills: SuggestedSkill[]) => void;
}) {
  const suggest = useSuggestSkills(jobId);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const suggestions = (suggest.data?.skills ?? []).filter(
    (s) => !existingNames.has(s.name.trim().toLowerCase()),
  );
  const chosen = suggestions.filter((s) => selected.has(s.name)).slice(0, room);

  function run() {
    suggest.mutate(undefined, {
      onSuccess: (data) => setSelected(new Set(data.skills.map((s) => s.name))),
    });
  }

  return (
    <div className="space-y-3 rounded-md border border-dashed p-4" data-testid="skill-suggestions">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm">
          <div className="font-medium">Suggest skills with AI</div>
          <div className="text-muted-foreground">
            {hasDescription
              ? 'Reads the job description and proposes skills. You choose what to keep.'
              : 'Add a job description first; suggestions are based on it.'}
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!hasDescription || suggest.isPending}
          onClick={run}
        >
          <SparklesIcon />
          {suggest.isPending ? 'Thinking…' : suggest.data ? 'Suggest again' : 'Suggest skills'}
        </Button>
      </div>

      {suggest.error && (
        <p role="alert" className="text-sm text-destructive">
          {suggest.error.message}
        </p>
      )}

      {suggest.data && suggestions.length === 0 && (
        <p className="text-sm text-muted-foreground">No new skills to suggest.</p>
      )}

      {suggestions.length > 0 && (
        <>
          <ul className="grid gap-2">
            {suggestions.map((s) => (
              <li key={s.name}>
                <label className="flex cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-muted/60">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-primary"
                    checked={selected.has(s.name)}
                    onChange={(e) =>
                      setSelected((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(s.name);
                        else next.delete(s.name);
                        return next;
                      })
                    }
                  />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="font-medium">{s.name}</span>{' '}
                    <Badge variant="secondary">{SKILL_CATEGORY_LABELS[s.category]}</Badge>{' '}
                    <Badge variant="outline">Weight {s.weight}</Badge>
                    {s.mustHave && (
                      <>
                        {' '}
                        <Badge variant="warning">Must-have</Badge>
                      </>
                    )}
                    <span className="block text-muted-foreground">{s.reason}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={chosen.length === 0}
              onClick={() => {
                onAdd(chosen);
                setSelected(new Set());
              }}
            >
              Add {chosen.length} selected
            </Button>
            <span className="text-xs text-muted-foreground">
              AI suggestions can be wrong. Review weights before saving.
            </span>
          </div>
        </>
      )}
    </div>
  );
}
