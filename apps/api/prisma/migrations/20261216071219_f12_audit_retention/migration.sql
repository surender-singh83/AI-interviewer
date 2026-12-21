-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'CANDIDATE', 'SYSTEM');

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "retentionDays" INTEGER NOT NULL DEFAULT 365;

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "orgId" UUID NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorId" UUID,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" UUID,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_orgId_createdAt_idx" ON "audit_logs"("orgId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_orgId_actorId_createdAt_idx" ON "audit_logs"("orgId", "actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_orgId_resourceType_resourceId_createdAt_idx" ON "audit_logs"("orgId", "resourceType", "resourceId", "createdAt");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
