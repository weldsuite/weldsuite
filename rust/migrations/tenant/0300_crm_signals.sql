CREATE TABLE "crm_signals" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"kind" varchar(32) NOT NULL,
	"company_id" varchar(30),
	"person_id" varchar(30),
	"source_type" varchar(32) NOT NULL,
	"source_id" varchar(64) NOT NULL,
	"dedupe_key" varchar(255) NOT NULL,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"action" varchar(16),
	"handled_by" varchar(255),
	"handled_at" timestamp with time zone,
	"snoozed_until" timestamp with time zone,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crm_signals_record_check" CHECK ("crm_signals"."company_id" is not null or "crm_signals"."person_id" is not null)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "crm_signals_open_uidx" ON "crm_signals" USING btree ("dedupe_key") WHERE "crm_signals"."status" = 'open';--> statement-breakpoint
CREATE INDEX "crm_signals_dedupe_key_idx" ON "crm_signals" USING btree ("dedupe_key","handled_at");--> statement-breakpoint
CREATE INDEX "crm_signals_status_idx" ON "crm_signals" USING btree ("status","raised_at");--> statement-breakpoint
CREATE INDEX "crm_signals_company_id_idx" ON "crm_signals" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "crm_signals_person_id_idx" ON "crm_signals" USING btree ("person_id");