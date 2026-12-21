-- CreateEnum
CREATE TYPE "EvaluationStatus" AS ENUM ('PENDING', 'RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "Recommendation" AS ENUM ('STRONG_YES', 'YES', 'MAYBE', 'NO');

-- CreateEnum
CREATE TYPE "ScoreConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "evaluations" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "status" "EvaluationStatus" NOT NULL DEFAULT 'PENDING',
    "errorCode" TEXT,
    "overallScore" DOUBLE PRECISION,
    "aiOverallScore" DOUBLE PRECISION,
    "recommendation" "Recommendation",
    "aiRecommendation" "Recommendation",
    "insufficientData" BOOLEAN NOT NULL DEFAULT false,
    "summary" TEXT,
    "strengths" TEXT[],
    "concerns" TEXT[],
    "modelVersion" TEXT,
    "promptVersion" TEXT,
    "requestedById" UUID,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "evaluations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_scores" (
    "id" UUID NOT NULL,
    "evaluationId" UUID NOT NULL,
    "rubricCriterionId" UUID,
    "skillId" UUID,
    "skillName" TEXT NOT NULL,
    "weight" INTEGER NOT NULL,
    "mustHave" BOOLEAN NOT NULL DEFAULT false,
    "score" INTEGER,
    "aiScore" INTEGER,
    "confidence" "ScoreConfidence",
    "rationale" TEXT NOT NULL,
    "evidence" JSONB NOT NULL DEFAULT '[]',
    "rejectedEvidence" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "skill_scores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "score_overrides" (
    "id" UUID NOT NULL,
    "skillScoreId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "oldScore" INTEGER,
    "newScore" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "score_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "evaluations_orgId_applicationId_createdAt_idx" ON "evaluations"("orgId", "applicationId", "createdAt");

-- CreateIndex
CREATE INDEX "evaluations_sessionId_createdAt_idx" ON "evaluations"("sessionId", "createdAt");

-- CreateIndex
CREATE INDEX "skill_scores_evaluationId_idx" ON "skill_scores"("evaluationId");

-- CreateIndex
CREATE INDEX "score_overrides_skillScoreId_createdAt_idx" ON "score_overrides"("skillScoreId", "createdAt");

-- AddForeignKey
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluations" ADD CONSTRAINT "evaluations_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_scores" ADD CONSTRAINT "skill_scores_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "evaluations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_scores" ADD CONSTRAINT "skill_scores_rubricCriterionId_fkey" FOREIGN KEY ("rubricCriterionId") REFERENCES "rubric_criteria"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_scores" ADD CONSTRAINT "skill_scores_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "job_skills"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_overrides" ADD CONSTRAINT "score_overrides_skillScoreId_fkey" FOREIGN KEY ("skillScoreId") REFERENCES "skill_scores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_overrides" ADD CONSTRAINT "score_overrides_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
