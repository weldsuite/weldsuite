CREATE TABLE "mail_follow_ups" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"account_id" varchar(30) NOT NULL,
	"message_id" varchar(30) NOT NULL,
	"thread_key" varchar(255) NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"remind_at" timestamp NOT NULL,
	"fired_at" timestamp,
	"cancelled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_follow_ups" ADD CONSTRAINT "mail_follow_ups_message_id_mail_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."mail_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_follow_ups_open_uidx" ON "mail_follow_ups" USING btree ("account_id","thread_key","user_id") WHERE "mail_follow_ups"."fired_at" IS NULL AND "mail_follow_ups"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "mail_follow_ups_due_idx" ON "mail_follow_ups" USING btree ("remind_at") WHERE "mail_follow_ups"."fired_at" IS NULL AND "mail_follow_ups"."cancelled_at" IS NULL;--> statement-breakpoint
CREATE INDEX "mail_follow_ups_fired_idx" ON "mail_follow_ups" USING btree ("account_id","thread_key") WHERE "mail_follow_ups"."fired_at" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "mail_follow_ups_message_id_idx" ON "mail_follow_ups" USING btree ("message_id");