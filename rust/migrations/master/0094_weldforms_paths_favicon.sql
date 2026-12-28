ALTER TABLE "form_link_registry" ADD COLUMN "path" varchar(64);--> statement-breakpoint
ALTER TABLE "forms_custom_domains" ADD COLUMN "favicon_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "form_link_registry_path_uidx" ON "form_link_registry" USING btree ("workspace_id","path");