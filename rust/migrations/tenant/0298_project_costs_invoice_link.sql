ALTER TABLE "bill_items" ADD COLUMN "invoice_id" varchar(30);--> statement-breakpoint
ALTER TABLE "bill_items" ADD COLUMN "invoice_item_id" varchar(30);--> statement-breakpoint
ALTER TABLE "hr_declarations" ADD COLUMN "invoice_id" varchar(30);--> statement-breakpoint
ALTER TABLE "hr_declarations" ADD COLUMN "invoice_item_id" varchar(30);--> statement-breakpoint
CREATE INDEX "acct_bill_items_invoice_idx" ON "bill_items" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "hr_declarations_invoice_idx" ON "hr_declarations" USING btree ("invoice_id");