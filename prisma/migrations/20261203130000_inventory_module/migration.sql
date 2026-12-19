-- CreateEnum
CREATE TYPE "movement_type" AS ENUM ('receipt', 'sale', 'reserve', 'release', 'dispatch', 'receive', 'return', 'adjust', 'quarantine', 'release_quarantine', 'disposal', 'relocate_out', 'relocate_in');

-- CreateEnum
CREATE TYPE "stockout_source" AS ENUM ('checkout', 'availability', 'snapshot');

-- CreateTable
CREATE TABLE "medicines" (
    "id" UUID NOT NULL,
    "sku" VARCHAR(50) NOT NULL,
    "barcode" VARCHAR(80),
    "brand_name" VARCHAR(150) NOT NULL,
    "generic_name" VARCHAR(150),
    "strength" VARCHAR(80),
    "dosage_form" VARCHAR(80),
    "manufacturer" VARCHAR(150),
    "pack_description" VARCHAR(100),
    "sale_price" DECIMAL(12,2) NOT NULL,
    "prescription_required" BOOLEAN NOT NULL DEFAULT false,
    "online_eligible" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "medicines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "medicine_batches" (
    "id" UUID NOT NULL,
    "medicine_id" UUID NOT NULL,
    "lot_number" VARCHAR(80) NOT NULL,
    "expiry_date" DATE NOT NULL,

    CONSTRAINT "medicine_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_balances" (
    "id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "quarantined" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_policies" (
    "branch_id" UUID NOT NULL,
    "medicine_id" UUID NOT NULL,
    "reorder_point" INTEGER NOT NULL DEFAULT 0,
    "safety_stock" INTEGER NOT NULL DEFAULT 0,
    "lead_time_days" INTEGER NOT NULL DEFAULT 7,
    "near_expiry_days" INTEGER NOT NULL DEFAULT 90,

    CONSTRAINT "stock_policies_pkey" PRIMARY KEY ("branch_id","medicine_id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "balance_id" UUID NOT NULL,
    "movement_type" "movement_type" NOT NULL,
    "on_hand_delta" INTEGER NOT NULL DEFAULT 0,
    "reserved_delta" INTEGER NOT NULL DEFAULT 0,
    "quarantined_delta" INTEGER NOT NULL DEFAULT 0,
    "receipt_item_id" UUID,
    "transfer_item_id" UUID,
    "reservation_id" UUID,
    "sale_item_id" UUID,
    "return_item_id" UUID,
    "operation_key" VARCHAR(150) NOT NULL,
    "reason" TEXT,
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stockout_events" (
    "id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "medicine_id" UUID NOT NULL,
    "source" "stockout_source" NOT NULL,
    "requested_quantity" INTEGER,
    "available_quantity" INTEGER NOT NULL,
    "operation_key" VARCHAR(150) NOT NULL,
    "observed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stockout_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "medicines_sku_key" ON "medicines"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "medicines_barcode_key" ON "medicines"("barcode");

-- CreateIndex
CREATE INDEX "medicines_brand_name_idx" ON "medicines"("brand_name");

-- CreateIndex
CREATE INDEX "medicines_generic_name_idx" ON "medicines"("generic_name");

-- CreateIndex
CREATE INDEX "medicine_batches_medicine_id_expiry_date_idx" ON "medicine_batches"("medicine_id", "expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "medicine_batches_medicine_id_lot_number_expiry_date_key" ON "medicine_batches"("medicine_id", "lot_number", "expiry_date");

-- CreateIndex
CREATE INDEX "inventory_balances_location_id_idx" ON "inventory_balances"("location_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_balances_batch_id_location_id_key" ON "inventory_balances"("batch_id", "location_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_operation_key_key" ON "stock_movements"("operation_key");

-- CreateIndex
CREATE INDEX "stock_movements_balance_id_created_at_idx" ON "stock_movements"("balance_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "stockout_events_operation_key_key" ON "stockout_events"("operation_key");

-- CreateIndex
CREATE INDEX "stockout_events_branch_id_medicine_id_observed_at_idx" ON "stockout_events"("branch_id", "medicine_id", "observed_at");

-- AddForeignKey
ALTER TABLE "medicine_batches" ADD CONSTRAINT "medicine_batches_medicine_id_fkey" FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "medicine_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "storage_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_policies" ADD CONSTRAINT "stock_policies_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_policies" ADD CONSTRAINT "stock_policies_medicine_id_fkey" FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_balance_id_fkey" FOREIGN KEY ("balance_id") REFERENCES "inventory_balances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stockout_events" ADD CONSTRAINT "stockout_events_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stockout_events" ADD CONSTRAINT "stockout_events_medicine_id_fkey" FOREIGN KEY ("medicine_id") REFERENCES "medicines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Business validation constraints
ALTER TABLE "medicines"
ADD CONSTRAINT "medicines_sale_price_check"
CHECK ("sale_price" >= 0);

ALTER TABLE "inventory_balances"
ADD CONSTRAINT "inventory_balances_quantities_check"
CHECK (
    "on_hand" >= 0
    AND "reserved" >= 0
    AND "quarantined" >= 0
    AND "on_hand" >= "reserved" + "quarantined"
);

ALTER TABLE "stock_policies"
ADD CONSTRAINT "stock_policies_values_check"
CHECK (
    "reorder_point" >= 0
    AND "safety_stock" >= 0
    AND "lead_time_days" >= 0
    AND "near_expiry_days" >= 0
);

ALTER TABLE "stockout_events"
ADD CONSTRAINT "stockout_events_quantities_check"
CHECK (
    ("requested_quantity" IS NULL OR "requested_quantity" >= 0)
    AND "available_quantity" >= 0
);
