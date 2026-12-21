import { Skeleton } from '@/components/ui/skeleton';

export default function InterviewSessionLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Opening your interview">
      <Skeleton className="h-24 w-3/4" />
      <Skeleton className="ml-auto h-16 w-1/2" />
    </div>
  );
}
