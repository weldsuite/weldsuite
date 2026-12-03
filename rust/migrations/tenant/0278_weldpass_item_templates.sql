CREATE TABLE "weldpass_item_templates" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(30) NOT NULL,
	"name" varchar(100) NOT NULL,
	"icon" varchar(50),
	"type" varchar(20) NOT NULL,
	"fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" varchar(255),
	"updated_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "weldpass_items" ADD COLUMN "template_id" varchar(30);--> statement-breakpoint
CREATE UNIQUE INDEX "weldpass_item_templates_name_uidx" ON "weldpass_item_templates" USING btree ("workspace_id",lower("name"::text));