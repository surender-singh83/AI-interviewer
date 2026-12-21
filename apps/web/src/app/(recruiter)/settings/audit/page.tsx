import type { Metadata } from 'next';

import { AuditLogViewer } from '@/components/privacy/audit-log-viewer';

export const metadata: Metadata = { title: 'Audit log · AI Interviewer' };

export default function Page() {
  return <AuditLogViewer />;
}
