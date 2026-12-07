CREATE TABLE "commerce_platform_fees" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(255) NOT NULL,
	"payment_id" varchar(30) NOT NULL,
	"order_id" varchar(30) NOT NULL,
	"provider_payment_id" varchar(100),
	"method" varchar(20) NOT NULL,
	"status" varchar(20) NOT NULL,
	"currency" varchar(3) NOT NULL,
	"payment_minor" bigint NOT NULL,
	"base_minor" bigint NOT NULL,
	"basis_points" integer NOT NULL,
	"fee_minor" bigint NOT NULL,
	"charged_minor" bigint DEFAULT 0 NOT NULL,
	"waived_minor" bigint DEFAULT 0 NOT NULL,
	"returned_minor" bigint DEFAULT 0 NOT NULL,
	"returned_invoiced_minor" bigint DEFAULT 0 NOT NULL,
	"testmode" boolean DEFAULT false NOT NULL,
	"period" varchar(7) NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"invoice_charge_id" varchar(30),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "commerce_platform_fees_payment_uidx" ON "commerce_platform_fees" USING btree ("workspace_id","payment_id");--> statement-breakpoint
CREATE INDEX "commerce_platform_fees_workspace_period_idx" ON "commerce_platform_fees" USING btree ("workspace_id","period");--> statement-breakpoint
CREATE INDEX "commerce_platform_fees_to_invoice_idx" ON "commerce_platform_fees" USING btree ("workspace_id") WHERE "commerce_platform_fees"."method" = 'application_fee' AND "commerce_platform_fees"."status" IN ('collected', 'returned') AND ("commerce_platform_fees"."invoice_charge_id" IS NULL OR "commerce_platform_fees"."returned_minor" > "commerce_platform_fees"."returned_invoiced_minor");