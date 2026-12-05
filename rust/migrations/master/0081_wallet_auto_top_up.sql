ALTER TABLE "workspace_credits" ADD COLUMN "auto_top_up_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "auto_top_up_threshold" integer DEFAULT 1000 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "auto_top_up_amount" integer DEFAULT 5000 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "auto_top_up_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "auto_top_up_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "plan_tokens_alert_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspace_credits" ADD COLUMN "empty_alert_due_at" timestamp with time zone;