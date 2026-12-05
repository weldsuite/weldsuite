CREATE TABLE "brand_kits" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"name" varchar(200) NOT NULL,
	"logos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"colors" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fonts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"updated_by_id" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "presentation_poll_responses" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"show_id" varchar(30) NOT NULL,
	"poll_id" varchar(64) NOT NULL,
	"slide_id" varchar(64) NOT NULL,
	"respondent_hash" varchar(64) NOT NULL,
	"display_name" varchar(100),
	"answer" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presentation_publications" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"presentation_id" varchar(255) NOT NULL,
	"access" varchar(16) DEFAULT 'workspace' NOT NULL,
	"update_automatically" boolean DEFAULT true NOT NULL,
	"version_id" varchar(255),
	"snapshot_key" varchar(1000),
	"expires_at" timestamp with time zone,
	"created_by_id" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "presentation_shows" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"presentation_id" varchar(255) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"meeting_session_id" varchar(255),
	"join_code" varchar(16),
	"status" varchar(16) DEFAULT 'live' NOT NULL,
	"position" jsonb,
	"polls" jsonb,
	"peak_audience" integer DEFAULT 0 NOT NULL,
	"started_by_id" varchar(255),
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "presentation_versions" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"presentation_id" varchar(255) NOT NULL,
	"revision" integer NOT NULL,
	"name" varchar(255),
	"snapshot_key" varchar(1000) NOT NULL,
	"size" integer DEFAULT 0 NOT NULL,
	"created_by_id" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "presentations" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"file_id" varchar(255) NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"snapshot_key" varchar(1000),
	"snapshot_revision" integer DEFAULT 0 NOT NULL,
	"is_template" boolean DEFAULT false NOT NULL,
	"template_category" varchar(32),
	"thumbnail_key" varchar(1000),
	"updated_by_id" varchar(255)
);
--> statement-breakpoint
ALTER TABLE "presentation_poll_responses" ADD CONSTRAINT "presentation_poll_responses_show_id_presentation_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."presentation_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_publications" ADD CONSTRAINT "presentation_publications_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_shows" ADD CONSTRAINT "presentation_shows_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentation_versions" ADD CONSTRAINT "presentation_versions_presentation_id_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "public"."presentations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presentations" ADD CONSTRAINT "presentations_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "presentation_poll_responses_respondent_idx" ON "presentation_poll_responses" USING btree ("show_id","poll_id","respondent_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "presentation_publications_presentation_idx" ON "presentation_publications" USING btree ("presentation_id");--> statement-breakpoint
CREATE INDEX "presentation_shows_presentation_idx" ON "presentation_shows" USING btree ("presentation_id","started_at");--> statement-breakpoint
CREATE INDEX "presentation_versions_presentation_idx" ON "presentation_versions" USING btree ("presentation_id","created_at");--> statement-breakpoint
CREATE INDEX "presentations_file_idx" ON "presentations" USING btree ("file_id");