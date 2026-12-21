import type { Recommendation } from '@aiinterviewer/shared';

import { Badge } from '@/components/ui/badge';
import { RECOMMENDATION_BADGE, RECOMMENDATION_LABELS } from '@/lib/reports/labels';

/** The AI recommendation as a labelled badge (never colour alone); "Insufficient data" if none. */
export function RecommendationBadge({
  recommendation,
  insufficientData = false,
}: {
  recommendation: Recommendation | null;
  insufficientData?: boolean;
}) {
  if (!recommendation) {
    return (
      <Badge variant="outline" className="text-muted-foreground">
        {insufficientData ? 'Insufficient data' : 'No recommendation'}
      </Badge>
    );
  }
  return (
    <Badge variant={RECOMMENDATION_BADGE[recommendation]}>
      {RECOMMENDATION_LABELS[recommendation]}
    </Badge>
  );
}

/** "AI-assisted — requires human review", shown next to every score. */
export function AiDisclaimer({ text, className }: { text: string; className?: string }) {
  return (
    <p
      className={`inline-flex items-center gap-1.5 rounded-md bg-warning/15 px-2 py-1 text-xs font-medium text-foreground ${className ?? ''}`}
    >
      <span aria-hidden>⚠</span>
      {text}
    </p>
  );
}
