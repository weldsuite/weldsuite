CREATE TABLE "presentation_links" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"kind" varchar(16) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"workspace_id" varchar(255) NOT NULL,
	"presentation_id" varchar(255) NOT NULL,
	"show_id" varchar(30),
	"snapshot_key" varchar(1000),
	"access" varchar(16) NOT NULL,
	"password_hash" varchar(255),
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "presentation_links_token_idx" ON "presentation_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "presentation_links_presentation_idx" ON "presentation_links" USING btree ("workspace_id","presentation_id");