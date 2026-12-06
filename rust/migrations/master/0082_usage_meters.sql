CREATE TABLE "usage_meters" (
	"workspace_id" varchar(255) NOT NULL,
	"meter" varchar(40) NOT NULL,
	"period" varchar(7) NOT NULL,
	"used" bigint DEFAULT 0 NOT NULL,
	"blocks_charged" integer DEFAULT 0 NOT NULL,
	"tokens_charged" bigint DEFAULT 0 NOT NULL,
	"warn_80_due_at" timestamp with time zone,
	"warn_100_due_at" timestamp with time zone,
	"warned_80_at" timestamp with time zone,
	"warned_100_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_meters_workspace_id_meter_period_pk" PRIMARY KEY("workspace_id","meter","period")
);
--> statement-breakpoint
CREATE INDEX "usage_meters_warning_due_idx" ON "usage_meters" USING btree ("workspace_id") WHERE "usage_meters"."warn_80_due_at" IS NOT NULL OR "usage_meters"."warn_100_due_at" IS NOT NULL;