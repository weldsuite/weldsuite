ALTER TABLE "invoices" ADD COLUMN "opportunity_id" varchar(30);--> statement-breakpoint
CREATE INDEX "acct_invoices_opportunity_idx" ON "invoices" USING btree ("opportunity_id");