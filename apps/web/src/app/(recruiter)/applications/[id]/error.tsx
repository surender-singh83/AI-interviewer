'use client';

import { ErrorState } from '@/components/states/error-state';

export default function ApplicationReportError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  return <ErrorState error={error} retry={retry} homeHref="/dashboard" />;
}
