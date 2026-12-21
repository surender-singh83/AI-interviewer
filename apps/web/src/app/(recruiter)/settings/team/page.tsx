import type { Metadata } from 'next';

import { TeamSettings } from '@/components/team/team-settings';

export const metadata: Metadata = { title: 'Team · AI Interviewer' };

export default function TeamPage() {
  return <TeamSettings />;
}
