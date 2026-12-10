CREATE TABLE "weldpass_passkeys" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"workspace_id" varchar(30) NOT NULL,
	"vault_id" varchar(30) NOT NULL,
	"item_id" varchar(30) NOT NULL,
	"credential_id" text NOT NULL,
	"rp_id" text NOT NULL,
	"user_handle" text NOT NULL,
	"user_name" text NOT NULL,
	"user_display_name" text,
	"algorithm" integer NOT NULL,
	"private_key" text NOT NULL,
	"created_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "weldpass_passkeys_credential_uq" ON "weldpass_passkeys" USING btree ("workspace_id","credential_id");--> statement-breakpoint
CREATE INDEX "weldpass_passkeys_rp_idx" ON "weldpass_passkeys" USING btree ("workspace_id","rp_id");--> statement-breakpoint
CREATE INDEX "weldpass_passkeys_item_idx" ON "weldpass_passkeys" USING btree ("item_id");