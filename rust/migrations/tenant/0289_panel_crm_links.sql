CREATE TABLE "panel_crm_links" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(255) NOT NULL,
	"project_id" varchar(30) NOT NULL,
	"panel_kind" varchar(16) NOT NULL,
	"group_type" varchar(32) DEFAULT '' NOT NULL,
	"panel_key" text NOT NULL,
	"crm_kind" varchar(16) NOT NULL,
	"crm_id" varchar(30) NOT NULL,
	"status" varchar(16) NOT NULL,
	"created_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "panel_crm_links_kinds_check" CHECK (("panel_crm_links"."panel_kind" = 'person' and "panel_crm_links"."crm_kind" = 'person' and "panel_crm_links"."group_type" = '') or ("panel_crm_links"."panel_kind" = 'group' and "panel_crm_links"."crm_kind" = 'company' and "panel_crm_links"."group_type" <> '')),
	CONSTRAINT "panel_crm_links_status_check" CHECK ("panel_crm_links"."status" in ('linked', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "panel_crm_links_profile_idx" ON "panel_crm_links" USING btree ("workspace_id","project_id","panel_kind","group_type","panel_key");--> statement-breakpoint
CREATE INDEX "panel_crm_links_record_idx" ON "panel_crm_links" USING btree ("workspace_id","crm_kind","crm_id");