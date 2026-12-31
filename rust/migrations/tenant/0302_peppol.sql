CREATE TABLE "peppol_messages" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" varchar(30) NOT NULL,
	"direction" varchar(10) NOT NULL,
	"document_type" varchar(20) NOT NULL,
	"document_number" varchar(100),
	"invoice_id" varchar(30),
	"bill_id" varchar(30),
	"document_id" varchar(30),
	"sender_id" varchar(80),
	"receiver_id" varchar(80),
	"provider" varchar(30) NOT NULL,
	"provider_message_id" varchar(100),
	"status" varchar(20) NOT NULL,
	"error" text,
	"file_key" varchar(500),
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" varchar(255)
);
--> statement-breakpoint
CREATE TABLE "peppol_registrations" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"entity_id" varchar(30) NOT NULL,
	"participant_id" varchar(80) NOT NULL,
	"provider" varchar(30) NOT NULL,
	"provider_ref" varchar(100),
	"api_key_encrypted" text,
	"webhook_id" varchar(100),
	"webhook_secret_encrypted" text,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"error" text,
	"registered_at" timestamp with time zone,
	"received_checked_at" timestamp with time zone,
	"created_by" varchar(255)
);
--> statement-breakpoint
ALTER TABLE "parties" ADD COLUMN "peppol_id" varchar(80);--> statement-breakpoint
CREATE UNIQUE INDEX "peppol_messages_provider_uidx" ON "peppol_messages" USING btree ("provider","provider_message_id");--> statement-breakpoint
CREATE INDEX "peppol_messages_entity_idx" ON "peppol_messages" USING btree ("entity_id","created_at");--> statement-breakpoint
CREATE INDEX "peppol_messages_invoice_idx" ON "peppol_messages" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "peppol_messages_document_idx" ON "peppol_messages" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "peppol_messages_due_idx" ON "peppol_messages" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "peppol_registrations_entity_uidx" ON "peppol_registrations" USING btree ("entity_id") WHERE "peppol_registrations"."deleted_at" IS NULL;