import type { Metadata } from 'next';

import { TemplateTab } from '@/components/templates/template-tab';

export const metadata: Metadata = { title: 'Interview template · AI Interviewer' };

export default async function JobTemplatePage({ params }: PageProps<'/jobs/[id]/template'>) {
  const { id } = await params;
  return <TemplateTab jobId={id} />;
}
