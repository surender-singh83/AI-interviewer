import type { Metadata } from 'next';

import { DataSettings } from '@/components/privacy/data-settings';

export const metadata: Metadata = { title: 'Data & privacy · AI Interviewer' };

export default function Page() {
  return <DataSettings />;
}
