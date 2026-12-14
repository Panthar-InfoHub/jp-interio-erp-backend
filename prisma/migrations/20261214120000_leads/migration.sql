-- CreateEnum
CREATE TYPE "lead_status" AS ENUM ('new', 'contacted', 'interested', 'not_interested', 'converted');

-- CreateEnum
CREATE TYPE "lead_source" AS ENUM ('upload', 'manual');

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "phone" VARCHAR(15) NOT NULL,
    "name" VARCHAR(300) NOT NULL,
    "note" VARCHAR(1000),
    "status" "lead_status" NOT NULL DEFAULT 'new',
    "status_changed_at" TIMESTAMPTZ(3),
    "source" "lead_source" NOT NULL,
    "visit_count" INTEGER NOT NULL DEFAULT 0,
    "first_visit_on" DATE,
    "last_visit_on" DATE,
    "last_salesperson" VARCHAR(100),
    "partner_id" UUID,
    "converted_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "archived_by" UUID,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_visits" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "visited_on" DATE NOT NULL,
    "salesperson" VARCHAR(100) NOT NULL,
    "salesperson_key" VARCHAR(100) NOT NULL,
    "name_as_written" VARCHAR(300) NOT NULL,
    "note" VARCHAR(1000),
    "source" "lead_source" NOT NULL,
    "import_id" UUID,
    "row_number" INTEGER,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_status_changes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "from_status" "lead_status",
    "to_status" "lead_status" NOT NULL,
    "note" VARCHAR(500),
    "actor_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_status_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_imports" (
    "id" UUID NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "rows_received" INTEGER NOT NULL,
    "leads_added" INTEGER NOT NULL,
    "visits_added" INTEGER NOT NULL,
    "rows_skipped" INTEGER NOT NULL,
    "rows_with_problems" INTEGER NOT NULL,
    "problems" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_imports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "leads_phone_key" ON "leads"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "leads_partner_id_key" ON "leads"("partner_id");

-- CreateIndex
CREATE INDEX "leads_status_last_visit_on_idx" ON "leads"("status", "last_visit_on");

-- CreateIndex
CREATE INDEX "leads_archived_at_last_visit_on_idx" ON "leads"("archived_at", "last_visit_on");

-- CreateIndex
CREATE INDEX "leads_last_salesperson_idx" ON "leads"("last_salesperson");

-- CreateIndex
CREATE INDEX "lead_visits_lead_id_visited_on_idx" ON "lead_visits"("lead_id", "visited_on");

-- CreateIndex
CREATE INDEX "lead_visits_import_id_idx" ON "lead_visits"("import_id");

-- CreateIndex
CREATE UNIQUE INDEX "lead_visits_lead_id_visited_on_salesperson_key_key" ON "lead_visits"("lead_id", "visited_on", "salesperson_key");

-- CreateIndex
CREATE INDEX "lead_status_changes_lead_id_created_at_idx" ON "lead_status_changes"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "lead_imports_created_at_idx" ON "lead_imports"("created_at");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_archived_by_fkey" FOREIGN KEY ("archived_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_visits" ADD CONSTRAINT "lead_visits_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_visits" ADD CONSTRAINT "lead_visits_import_id_fkey" FOREIGN KEY ("import_id") REFERENCES "lead_imports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_visits" ADD CONSTRAINT "lead_visits_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_status_changes" ADD CONSTRAINT "lead_status_changes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_status_changes" ADD CONSTRAINT "lead_status_changes_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_imports" ADD CONSTRAINT "lead_imports_uploaded_by_fkey" FOREIGN KEY ("uploaded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

