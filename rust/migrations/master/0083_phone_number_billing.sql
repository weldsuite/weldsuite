ALTER TABLE "phone_number_registry" ADD COLUMN "provider" varchar(20);--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "country_code" varchar(5);--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "number_type" varchar(20);--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "monthly_price_tokens" integer;--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "paid_until" timestamp;--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "paused_at" timestamp;--> statement-breakpoint
ALTER TABLE "phone_number_registry" ADD COLUMN "renewal_reminded_at" timestamp;--> statement-breakpoint
CREATE INDEX "phone_number_registry_paid_until_idx" ON "phone_number_registry" USING btree ("paid_until") WHERE "phone_number_registry"."monthly_price_tokens" IS NOT NULL;