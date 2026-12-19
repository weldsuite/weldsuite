CREATE TABLE "workspace_exports" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"requested_by" varchar(255) NOT NULL,
	"requested_by_name" varchar(255),
	"requested_by_email" varchar(320),
	"locale" varchar(16),
	"folder" varchar(255),
	"tables" integer,
	"rows" bigint,
	"files" integer,
	"bytes" bigint,
	"error" varchar(1000),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"started_at" timestamp,
	"completed_at" timestamp,
	"expires_at" timestamp
);
--> statement-breakpoint
CREATE INDEX "workspace_exports_created_idx" ON "workspace_exports" USING btree ("created_at");