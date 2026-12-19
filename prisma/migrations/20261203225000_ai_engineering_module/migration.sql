-- CreateEnum
CREATE TYPE "document_status" AS ENUM ('draft', 'approved', 'archived');

-- CreateEnum
CREATE TYPE "ocr_status" AS ENUM ('pending', 'processing', 'review_required', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "suggestion_status" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "risk_level" AS ENUM ('low', 'medium', 'high', 'critical');

-- CreateEnum
CREATE TYPE "ai_feature" AS ENUM ('rag', 'analytics');

-- CreateTable
CREATE TABLE "knowledge_documents" (
    "id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "version" INTEGER NOT NULL,
    "branch_id" UUID,
    "object_key" TEXT NOT NULL,
    "status" "document_status" NOT NULL DEFAULT 'draft',
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "document_key" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "effective_at" TIMESTAMPTZ(6),
    "archived_at" TIMESTAMPTZ(6),

    CONSTRAINT "knowledge_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "chunk_index" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "embedding_key" TEXT NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ocr_jobs" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "object_key" TEXT NOT NULL,
    "file_hash" VARCHAR(128) NOT NULL,
    "status" "ocr_status" NOT NULL DEFAULT 'pending',
    "extraction" JSONB NOT NULL,
    "corrected_payload" JSONB,
    "receipt_id" UUID,
    "reviewed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(6),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "completed_at" TIMESTAMPTZ(6),

    CONSTRAINT "ocr_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "replenishment_suggestions" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "medicine_id" UUID NOT NULL,
    "generated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "model_version" VARCHAR(80) NOT NULL,
    "input_snapshot" JSONB NOT NULL,
    "suggested_quantity" INTEGER NOT NULL,
    "status" "suggestion_status" NOT NULL DEFAULT 'pending',
    "reviewed_by" UUID,
    "resulting_po_item_id" UUID,
    "vendor_id" UUID,
    "estimated_cost" DECIMAL(12,2),
    "data_quality" VARCHAR(50),
    "approved_quantity" INTEGER,
    "reviewed_at" TIMESTAMPTZ(6),
    "review_note" TEXT,

    CONSTRAINT "replenishment_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expiry_risk_snapshots" (
    "id" UUID NOT NULL,
    "balance_id" UUID NOT NULL,
    "calculated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_demand" DECIMAL(12,2) NOT NULL,
    "at_risk_quantity" INTEGER NOT NULL,
    "risk_level" "risk_level" NOT NULL,
    "input_snapshot" JSONB NOT NULL,
    "model_version" VARCHAR(80) NOT NULL,
    "days_to_expiry" INTEGER NOT NULL,
    "eligible_quantity" INTEGER NOT NULL,

    CONSTRAINT "expiry_risk_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_query_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_id" UUID,
    "feature" "ai_feature" NOT NULL,
    "source_refs" JSONB,
    "model_version" VARCHAR(80),
    "duration_ms" INTEGER,
    "outcome" VARCHAR(30) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_query_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_documents_document_key_version_key" ON "knowledge_documents"("document_key", "version");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_document_id_chunk_index_key" ON "knowledge_chunks"("document_id", "chunk_index");

-- CreateIndex
CREATE UNIQUE INDEX "ocr_jobs_receipt_id_key" ON "ocr_jobs"("receipt_id");

-- CreateIndex
CREATE UNIQUE INDEX "ocr_jobs_branch_id_file_hash_key" ON "ocr_jobs"("branch_id", "file_hash");

-- CreateIndex
CREATE UNIQUE INDEX "replenishment_suggestions_resulting_po_item_id_key" ON "replenishment_suggestions"("resulting_po_item_id");

-- CreateIndex
CREATE INDEX "replenishment_suggestions_branch_id_medicine_id_generated_at_idx" ON "replenishment_suggestions"("branch_id", "medicine_id", "generated_at");

-- CreateIndex
CREATE INDEX "expiry_risk_snapshots_balance_id_calculated_at_idx" ON "expiry_risk_snapshots"("balance_id", "calculated_at");

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "knowledge_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocr_jobs" ADD CONSTRAINT "ocr_jobs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocr_jobs" ADD CONSTRAINT "ocr_jobs_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocr_jobs" ADD CONSTRAINT "ocr_jobs_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocr_jobs" ADD CONSTRAINT "ocr_jobs_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replenishment_suggestions" ADD CONSTRAINT "replenishment_suggestions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replenishment_suggestions" ADD CONSTRAINT "replenishment_suggestions_medicine_id_fkey" FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replenishment_suggestions" ADD CONSTRAINT "replenishment_suggestions_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replenishment_suggestions" ADD CONSTRAINT "replenishment_suggestions_resulting_po_item_id_fkey" FOREIGN KEY ("resulting_po_item_id") REFERENCES "purchase_order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "replenishment_suggestions" ADD CONSTRAINT "replenishment_suggestions_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expiry_risk_snapshots" ADD CONSTRAINT "expiry_risk_snapshots_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "inventory_balances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_query_logs" ADD CONSTRAINT "ai_query_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_query_logs" ADD CONSTRAINT "ai_query_logs_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
