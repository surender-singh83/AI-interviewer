-- CreateEnum
CREATE TYPE "TemplateStatus" AS ENUM ('GENERATING', 'FAILED', 'DRAFT', 'APPROVED', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "interview_templates" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "TemplateStatus" NOT NULL DEFAULT 'GENERATING',
    "errorCode" TEXT,
    "generatedByLlmCallId" UUID,
    "createdById" UUID,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "interview_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_sections" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "skillId" UUID,
    "skillName" TEXT,
    "title" TEXT NOT NULL,
    "timeBudgetMinutes" INTEGER NOT NULL,

    CONSTRAINT "template_sections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "template_questions" (
    "id" UUID NOT NULL,
    "sectionId" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "intent" TEXT NOT NULL,
    "difficulty" "InterviewDifficulty" NOT NULL,
    "expectedSignals" TEXT[],
    "followUpHints" TEXT[],
    "isAiGenerated" BOOLEAN NOT NULL DEFAULT true,
    "editedByUser" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "template_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rubric_criteria" (
    "id" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "skillId" UUID,
    "skillName" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "level1" TEXT NOT NULL,
    "level3" TEXT NOT NULL,
    "level5" TEXT NOT NULL,
    "weight" INTEGER NOT NULL,

    CONSTRAINT "rubric_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interview_templates_orgId_jobId_status_idx" ON "interview_templates"("orgId", "jobId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "interview_templates_jobId_version_key" ON "interview_templates"("jobId", "version");

-- CreateIndex
CREATE INDEX "template_sections_templateId_order_idx" ON "template_sections"("templateId", "order");

-- CreateIndex
CREATE INDEX "template_questions_sectionId_order_idx" ON "template_questions"("sectionId", "order");

-- CreateIndex
CREATE INDEX "rubric_criteria_templateId_idx" ON "rubric_criteria"("templateId");

-- AddForeignKey
ALTER TABLE "interview_templates" ADD CONSTRAINT "interview_templates_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_templates" ADD CONSTRAINT "interview_templates_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_templates" ADD CONSTRAINT "interview_templates_generatedByLlmCallId_fkey" FOREIGN KEY ("generatedByLlmCallId") REFERENCES "llm_calls"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_templates" ADD CONSTRAINT "interview_templates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_templates" ADD CONSTRAINT "interview_templates_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_sections" ADD CONSTRAINT "template_sections_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "interview_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_sections" ADD CONSTRAINT "template_sections_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "job_skills"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_questions" ADD CONSTRAINT "template_questions_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "template_sections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "interview_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rubric_criteria" ADD CONSTRAINT "rubric_criteria_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "job_skills"("id") ON DELETE SET NULL ON UPDATE CASCADE;
