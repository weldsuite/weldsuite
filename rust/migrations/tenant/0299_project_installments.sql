CREATE TABLE "project_installments" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"project_id" varchar(255) NOT NULL,
	"entity_id" varchar(30) NOT NULL,
	"name" varchar(255) NOT NULL,
	"amount" numeric(15, 2),
	"percentage" numeric(5, 2),
	"due_on" date,
	"milestone_id" varchar(255),
	"invoice_id" varchar(30),
	"invoice_item_id" varchar(30),
	"invoiced_amount" numeric(15, 2),
	"drafted_at" timestamp,
	"blocked_reason" varchar(30),
	"created_by" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"deleted_at" timestamp,
	CONSTRAINT "project_installments_value_check" CHECK (num_nonnulls("project_installments"."amount", "project_installments"."percentage") = 1),
	CONSTRAINT "project_installments_trigger_check" CHECK (num_nonnulls("project_installments"."due_on", "project_installments"."milestone_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "project_installments" ADD CONSTRAINT "project_installments_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_installments_project_idx" ON "project_installments" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_installments_milestone_idx" ON "project_installments" USING btree ("milestone_id");--> statement-breakpoint
CREATE INDEX "project_installments_due_idx" ON "project_installments" USING btree ("due_on");--> statement-breakpoint
CREATE INDEX "project_installments_invoice_idx" ON "project_installments" USING btree ("invoice_id");