-- AlterTable
ALTER TABLE "interview_sessions" ADD COLUMN     "evaluationQueuedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "interview_sessions_status_evaluationQueuedAt_idx" ON "interview_sessions"("status", "evaluationQueuedAt");
