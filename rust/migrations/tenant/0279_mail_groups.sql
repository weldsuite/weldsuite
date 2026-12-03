CREATE TABLE "mail_groups" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL,
	"description" text,
	"member_account_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"allow_send_as" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "mail_drafts" ADD COLUMN "from_address" varchar(255);--> statement-breakpoint
CREATE UNIQUE INDEX "mail_groups_email_unique_idx" ON "mail_groups" USING btree ("email") WHERE "mail_groups"."deleted_at" IS NULL;