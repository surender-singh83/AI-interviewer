/*
  Warnings:

  - Added the required column `allowFollowUps` to the `interview_sessions` table without a default value. This is not possible if the table is not empty.
  - Added the required column `durationMinutes` to the `interview_sessions` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "interview_sessions" ADD COLUMN     "allowFollowUps" BOOLEAN NOT NULL,
ADD COLUMN     "durationMinutes" INTEGER NOT NULL;
