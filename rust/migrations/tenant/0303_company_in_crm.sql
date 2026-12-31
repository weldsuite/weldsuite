ALTER TABLE "companies" ADD COLUMN "in_crm" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "companies_in_crm_idx" ON "companies" USING btree ("in_crm");