CREATE TABLE "voip_registration_addresses" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"identity_id" varchar(30) NOT NULL,
	"provider" varchar(20) DEFAULT 'didww' NOT NULL,
	"provider_address_id" varchar(64) NOT NULL,
	"country_code" varchar(5) NOT NULL,
	"address" varchar(255) NOT NULL,
	"city_name" varchar(100) NOT NULL,
	"postal_code" varchar(20) NOT NULL,
	"provider_city_id" varchar(64),
	"provider_area_id" varchar(64),
	"created_by_user_id" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	CONSTRAINT "voip_registration_addresses_provider_id_unique" UNIQUE("provider","provider_address_id")
);
--> statement-breakpoint
CREATE TABLE "voip_registration_documents" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"identity_id" varchar(30),
	"address_id" varchar(30),
	"kind" varchar(30) NOT NULL,
	"provider" varchar(20) DEFAULT 'didww' NOT NULL,
	"provider_document_id" varchar(64) NOT NULL,
	"provider_file_id" varchar(64),
	"document_type_id" varchar(64) NOT NULL,
	"document_type_name" varchar(200),
	"file_name" varchar(255),
	"expires_at" timestamp,
	"created_by_user_id" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	CONSTRAINT "voip_registration_documents_one_owner_check" CHECK (num_nonnulls("voip_registration_documents"."identity_id", "voip_registration_documents"."address_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "voip_registration_identities" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"provider" varchar(20) DEFAULT 'didww' NOT NULL,
	"provider_identity_id" varchar(64) NOT NULL,
	"identity_type" varchar(20) NOT NULL,
	"first_name" varchar(100),
	"last_name" varchar(100),
	"company_name" varchar(200),
	"country_code" varchar(5),
	"created_by_user_id" varchar(255) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	CONSTRAINT "voip_registration_identities_provider_id_unique" UNIQUE("provider","provider_identity_id")
);
--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "provider_order_id" varchar(64);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "provider_requirement_id" varchar(64);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "registration_identity_id" varchar(30);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "registration_address_id" varchar(30);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "verification_id" varchar(64);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "verification_status" varchar(20);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "verification_reject_reasons" jsonb;--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "verification_reject_comment" text;--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "verification_submitted_at" timestamp;--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "emergency_service_id" varchar(64);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "emergency_verification_id" varchar(64);--> statement-breakpoint
ALTER TABLE "voip_phone_numbers" ADD COLUMN "emergency_status" varchar(20);--> statement-breakpoint
CREATE INDEX "voip_registration_addresses_identity_idx" ON "voip_registration_addresses" USING btree ("identity_id");--> statement-breakpoint
CREATE INDEX "voip_registration_addresses_country_idx" ON "voip_registration_addresses" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "voip_registration_documents_identity_idx" ON "voip_registration_documents" USING btree ("identity_id") WHERE "voip_registration_documents"."identity_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "voip_registration_documents_address_idx" ON "voip_registration_documents" USING btree ("address_id") WHERE "voip_registration_documents"."address_id" IS NOT NULL;