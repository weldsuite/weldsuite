CREATE TABLE "domain_forwards" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"forward_id" varchar(30) NOT NULL,
	"workspace_id" varchar(255) NOT NULL,
	"domain_id" varchar(30) NOT NULL,
	"hostname" varchar(253) NOT NULL,
	"target_url" text NOT NULL,
	"status_code" integer NOT NULL,
	"keep_path" boolean DEFAULT true NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"ssl_status" varchar(12),
	"last_error" text,
	"last_checked_at" timestamp,
	"created_by_user_id" varchar(255)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "domain_forwards_hostname_uidx" ON "domain_forwards" USING btree ("hostname");--> statement-breakpoint
CREATE INDEX "domain_forwards_workspace_domain_idx" ON "domain_forwards" USING btree ("workspace_id","domain_id");--> statement-breakpoint
CREATE INDEX "domain_forwards_pending_idx" ON "domain_forwards" USING btree ("status") WHERE "domain_forwards"."status" <> 'active';