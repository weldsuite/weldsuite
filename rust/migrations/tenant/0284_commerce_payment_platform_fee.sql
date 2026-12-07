ALTER TABLE "commerce_payments" ADD COLUMN "platform_fee_minor" bigint;--> statement-breakpoint
ALTER TABLE "commerce_payments" ADD COLUMN "platform_fee_status" varchar(20);