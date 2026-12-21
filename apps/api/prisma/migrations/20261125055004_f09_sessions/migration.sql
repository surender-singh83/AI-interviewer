-- CreateEnum
CREATE TYPE "SessionStatus" AS ENUM ('NOT_STARTED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ABANDONED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "SessionEndReason" AS ENUM ('QUESTIONS_EXHAUSTED', 'TIME_UP', 'CANDIDATE_ENDED', 'INACTIVITY', 'POLICY_VIOLATION');

-- CreateEnum
CREATE TYPE "SessionMessageRole" AS ENUM ('INTERVIEWER', 'CANDIDATE', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SessionEventType" AS ENUM ('TAB_HIDDEN', 'TAB_VISIBLE', 'PASTE', 'RECONNECT', 'TIME_WARNING', 'PAUSED', 'RESUMED');

-- CreateTable
CREATE TABLE "interview_sessions" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "inviteId" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "status" "SessionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "startedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "endReason" "SessionEndReason",
    "currentSectionId" UUID,
    "currentQuestionId" UUID,
    "elapsedSeconds" INTEGER NOT NULL DEFAULT 0,
    "activeSince" TIMESTAMP(3),
    "lastActivityAt" TIMESTAMP(3),
    "nextSeq" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interview_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_messages" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "role" "SessionMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "templateQuestionId" UUID,
    "isFollowUp" BOOLEAN NOT NULL DEFAULT false,
    "llmCallId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session_events" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "type" "SessionEventType" NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "session_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "interview_sessions_inviteId_key" ON "interview_sessions"("inviteId");

-- CreateIndex
CREATE INDEX "interview_sessions_orgId_status_idx" ON "interview_sessions"("orgId", "status");

-- CreateIndex
CREATE INDEX "interview_sessions_applicationId_idx" ON "interview_sessions"("applicationId");

-- CreateIndex
CREATE INDEX "interview_sessions_templateId_idx" ON "interview_sessions"("templateId");

-- CreateIndex
CREATE INDEX "interview_sessions_status_lastActivityAt_idx" ON "interview_sessions"("status", "lastActivityAt");

-- CreateIndex
CREATE UNIQUE INDEX "session_messages_sessionId_seq_key" ON "session_messages"("sessionId", "seq");

-- CreateIndex
CREATE INDEX "session_events_sessionId_createdAt_idx" ON "session_events"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "llm_calls_interviewSessionId_idx" ON "llm_calls"("interviewSessionId");

-- AddForeignKey
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_interviewSessionId_fkey" FOREIGN KEY ("interviewSessionId") REFERENCES "interview_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "interview_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "interview_templates"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_currentSectionId_fkey" FOREIGN KEY ("currentSectionId") REFERENCES "template_sections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_sessions" ADD CONSTRAINT "interview_sessions_currentQuestionId_fkey" FOREIGN KEY ("currentQuestionId") REFERENCES "template_questions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_messages" ADD CONSTRAINT "session_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_messages" ADD CONSTRAINT "session_messages_templateQuestionId_fkey" FOREIGN KEY ("templateQuestionId") REFERENCES "template_questions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_messages" ADD CONSTRAINT "session_messages_llmCallId_fkey" FOREIGN KEY ("llmCallId") REFERENCES "llm_calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session_events" ADD CONSTRAINT "session_events_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
