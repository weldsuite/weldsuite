CREATE TABLE "drive_link_registry" (
	"link_id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(255) NOT NULL,
	"file_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "drive_link_registry_workspace_idx" ON "drive_link_registry" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "drive_link_registry_file_idx" ON "drive_link_registry" USING btree ("file_id");