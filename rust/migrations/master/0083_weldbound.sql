CREATE TABLE "bound_publishable_keys" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"workspace_id" varchar(30) NOT NULL,
	"topic_ids" jsonb NOT NULL,
	"allowed_origins" jsonb,
	"label" varchar(255),
	"created_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "bound_publishable_keys_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "bound_sending_policies" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(30) NOT NULL,
	"tier" varchar(20) DEFAULT 'new' NOT NULL,
	"daily_limit_override" integer,
	"good_campaigns" integer DEFAULT 0 NOT NULL,
	"sent_day" date,
	"sent_today" integer DEFAULT 0 NOT NULL,
	"paused_at" timestamp with time zone,
	"pause_reason" varchar(255),
	"review_requested_at" timestamp with time zone,
	"reviewed_by" varchar(255),
	"reviewed_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bound_sending_policies_workspace_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE INDEX "bound_publishable_keys_workspace_idx" ON "bound_publishable_keys" USING btree ("workspace_id");