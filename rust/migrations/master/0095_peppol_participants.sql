CREATE TABLE "peppol_participant_index" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider" varchar(30) NOT NULL,
	"participant_id" varchar(80) NOT NULL,
	"workspace_id" varchar(30) NOT NULL,
	"entity_id" varchar(30) NOT NULL,
	"registration_id" varchar(30) NOT NULL,
	"provider_ref" varchar(100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "peppol_participant_index_participant_uidx" ON "peppol_participant_index" USING btree ("participant_id");--> statement-breakpoint
CREATE INDEX "peppol_participant_index_workspace_idx" ON "peppol_participant_index" USING btree ("workspace_id");