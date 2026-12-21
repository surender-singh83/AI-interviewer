import { Skeleton } from '@/components/ui/skeleton';

export default function CandidateLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-16 w-3/4" />
    </div>
  );
}
