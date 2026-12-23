CREATE TABLE "workflow_feeds" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"workflow_id" varchar(30) NOT NULL,
	"trigger_id" varchar(30) NOT NULL,
	"url" text NOT NULL,
	"etag" text,
	"last_modified" text,
	"seen" jsonb,
	"last_checked_at" timestamp,
	"last_success_at" timestamp,
	"last_error" varchar(100),
	"failure_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_feeds_workflow_trigger_uidx" ON "workflow_feeds" USING btree ("workflow_id","trigger_id");