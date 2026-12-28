CREATE TABLE "project_releases" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"project_id" varchar(255) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"status" varchar(20) DEFAULT 'planned' NOT NULL,
	"target_date" date,
	"released_at" timestamp with time zone,
	"released_by" varchar(255),
	"release_notes" text,
	"created_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "project_releases_status_check" CHECK ("project_releases"."status" in ('planned', 'released'))
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "release_id" varchar(30);--> statement-breakpoint
ALTER TABLE "project_releases" ADD CONSTRAINT "project_releases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_releases_project_idx" ON "project_releases" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "tasks_release_idx" ON "tasks" USING btree ("release_id");