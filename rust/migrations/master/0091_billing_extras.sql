ALTER TABLE "billing_accounts" ADD COLUMN "extras" jsonb;--> statement-breakpoint
ALTER TABLE "billing_accounts" ADD COLUMN "scheduled_extras" jsonb;