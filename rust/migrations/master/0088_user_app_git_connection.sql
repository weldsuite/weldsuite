ALTER TABLE "user_app_versions" ADD COLUMN "git_commit" varchar(40);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_repository" varchar(200);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_branch" varchar(255);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_workflow" varchar(255);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_repository_id" varchar(30);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_connected_by" varchar(255);--> statement-breakpoint
ALTER TABLE "user_apps" ADD COLUMN "git_connected_at" timestamp with time zone;