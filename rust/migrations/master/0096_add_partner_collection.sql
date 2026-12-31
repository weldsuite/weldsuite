ALTER TABLE "partners" ADD COLUMN "collects" varchar(20);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "may_collect" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "collect_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "payout_account" varchar(34);--> statement-breakpoint
ALTER TABLE "partners" ADD COLUMN "support_phone" varchar(40);