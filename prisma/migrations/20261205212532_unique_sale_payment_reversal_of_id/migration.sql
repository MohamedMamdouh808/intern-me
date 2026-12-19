/*
  Warnings:

  - A unique constraint covering the columns `[reversal_of_id]` on the table `sale_payments` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "ocr_jobs_branch_id_file_hash_key";

-- AlterTable
ALTER TABLE "ai_query_logs" ALTER COLUMN "source_refs" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "audit_events" ALTER COLUMN "details" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "expiry_risk_snapshots" ALTER COLUMN "input_snapshot" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "idempotency_keys" ALTER COLUMN "response_body" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "ocr_jobs" ALTER COLUMN "extraction" SET DATA TYPE JSON,
ALTER COLUMN "corrected_payload" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "outbox_events" ALTER COLUMN "payload" SET DATA TYPE JSON;

-- AlterTable
ALTER TABLE "replenishment_suggestions" ALTER COLUMN "input_snapshot" SET DATA TYPE JSON;

-- CreateIndex
CREATE INDEX "ocr_jobs_branch_id_file_hash_idx" ON "ocr_jobs"("branch_id", "file_hash");

-- CreateIndex
CREATE UNIQUE INDEX "sale_payments_reversal_of_id_key" ON "sale_payments"("reversal_of_id");

-- RenameIndex
ALTER INDEX "replenishment_suggestions_branch_id_medicine_id_generated_at_id" RENAME TO "replenishment_suggestions_branch_id_medicine_id_generated_a_idx";
