CREATE TABLE "bound_campaigns" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"topic_id" varchar(30),
	"audience" jsonb DEFAULT '{"listIds":[],"excludeListIds":[]}'::jsonb NOT NULL,
	"subject" varchar(998) DEFAULT '' NOT NULL,
	"preheader" varchar(500),
	"from_name" varchar(255),
	"from_email" varchar(255),
	"reply_to" varchar(255),
	"template_id" varchar(30),
	"document" jsonb,
	"html" text,
	"text_content" text,
	"track_opens" boolean DEFAULT true NOT NULL,
	"track_clicks" boolean DEFAULT true NOT NULL,
	"utm" jsonb,
	"scheduled_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"pause_reason" varchar(255),
	"resume_count" integer DEFAULT 0 NOT NULL,
	"recipients_total" integer DEFAULT 0 NOT NULL,
	"submitted_count" integer DEFAULT 0 NOT NULL,
	"delivered_count" integer DEFAULT 0 NOT NULL,
	"bounced_count" integer DEFAULT 0 NOT NULL,
	"soft_bounced_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"opened_count" integer DEFAULT 0 NOT NULL,
	"open_total" integer DEFAULT 0 NOT NULL,
	"clicked_count" integer DEFAULT 0 NOT NULL,
	"click_total" integer DEFAULT 0 NOT NULL,
	"machine_click_total" integer DEFAULT 0 NOT NULL,
	"unsubscribed_count" integer DEFAULT 0 NOT NULL,
	"complained_count" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(255),
	"updated_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bound_consent_events" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"person_id" varchar(30) NOT NULL,
	"topic_id" varchar(30),
	"subscription_id" varchar(30),
	"email_hash" varchar(64) NOT NULL,
	"action" varchar(20) NOT NULL,
	"source" varchar(20) NOT NULL,
	"actor_type" varchar(10) NOT NULL,
	"actor_id" varchar(255),
	"ip" varchar(64),
	"user_agent" text,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bound_events" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"campaign_id" varchar(30) NOT NULL,
	"send_id" varchar(30) NOT NULL,
	"person_id" varchar(30) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"link_idx" integer,
	"machine" boolean DEFAULT false NOT NULL,
	"ip_hash" varchar(64),
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bound_imports" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"status" varchar(20) NOT NULL,
	"topic_ids" jsonb NOT NULL,
	"list_id" varchar(30),
	"attestation" text NOT NULL,
	"consent_collected_at" timestamp with time zone,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"created_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"error_count" integer DEFAULT 0 NOT NULL,
	"errors" jsonb,
	"created_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bound_links" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"campaign_id" varchar(30) NOT NULL,
	"idx" integer NOT NULL,
	"url" text NOT NULL,
	"click_total" integer DEFAULT 0 NOT NULL,
	"click_unique" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "bound_links_campaign_idx_unique" UNIQUE("campaign_id","idx")
);
--> statement-breakpoint
CREATE TABLE "bound_sends" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"campaign_id" varchar(30) NOT NULL,
	"person_id" varchar(30) NOT NULL,
	"subscription_id" varchar(30) NOT NULL,
	"email" varchar(320) NOT NULL,
	"status" varchar(20) NOT NULL,
	"skip_reason" varchar(40),
	"mta_message_id" varchar(255),
	"submitted_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"bounced_at" timestamp with time zone,
	"bounce_kind" varchar(10),
	"error" text,
	"first_opened_at" timestamp with time zone,
	"open_count" integer DEFAULT 0 NOT NULL,
	"first_clicked_at" timestamp with time zone,
	"click_count" integer DEFAULT 0 NOT NULL,
	"unsubscribed_at" timestamp with time zone,
	"complained_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bound_sends_campaign_person_unique" UNIQUE("campaign_id","person_id")
);
--> statement-breakpoint
CREATE TABLE "bound_settings" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"from_name" varchar(255),
	"from_email" varchar(255),
	"reply_to" varchar(255),
	"postal_address" text,
	"footer_text" text,
	"double_opt_in" boolean DEFAULT true NOT NULL,
	"track_opens" boolean DEFAULT true NOT NULL,
	"track_clicks" boolean DEFAULT true NOT NULL,
	"brand_logo_url" text,
	"brand_color" varchar(16),
	"locale" varchar(10),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bound_subscriptions" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"person_id" varchar(30) NOT NULL,
	"topic_id" varchar(30) NOT NULL,
	"email" varchar(320) NOT NULL,
	"status" varchar(20) NOT NULL,
	"source" varchar(20) NOT NULL,
	"source_id" varchar(255),
	"consent_text" text,
	"ip" varchar(64),
	"user_agent" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"confirmed_at" timestamp with time zone,
	"unsubscribed_at" timestamp with time zone,
	"unsubscribe_reason" varchar(255),
	"confirm_token_hash" varchar(64),
	"confirm_expires_at" timestamp with time zone,
	"last_sent_at" timestamp with time zone,
	"last_opened_at" timestamp with time zone,
	"last_clicked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bound_subscriptions_person_topic_unique" UNIQUE("person_id","topic_id")
);
--> statement-breakpoint
CREATE TABLE "bound_suppressions" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"email_hash" varchar(64) NOT NULL,
	"reason" varchar(20) NOT NULL,
	"note" text,
	"created_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bound_suppressions_email_hash_unique" UNIQUE("email_hash")
);
--> statement-breakpoint
CREATE TABLE "bound_templates" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"document" jsonb NOT NULL,
	"created_by" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "bound_topics" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"visible" boolean DEFAULT true NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "bound_campaigns_status_idx" ON "bound_campaigns" USING btree ("status");--> statement-breakpoint
CREATE INDEX "bound_campaigns_scheduled_at_idx" ON "bound_campaigns" USING btree ("scheduled_at");--> statement-breakpoint
CREATE INDEX "bound_consent_events_person_idx" ON "bound_consent_events" USING btree ("person_id","created_at");--> statement-breakpoint
CREATE INDEX "bound_events_campaign_idx" ON "bound_events" USING btree ("campaign_id","created_at");--> statement-breakpoint
CREATE INDEX "bound_events_person_idx" ON "bound_events" USING btree ("person_id","created_at");--> statement-breakpoint
CREATE INDEX "bound_sends_campaign_status_idx" ON "bound_sends" USING btree ("campaign_id","status");--> statement-breakpoint
CREATE INDEX "bound_sends_person_idx" ON "bound_sends" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "bound_subscriptions_topic_status_idx" ON "bound_subscriptions" USING btree ("topic_id","status");--> statement-breakpoint
CREATE INDEX "bound_subscriptions_email_idx" ON "bound_subscriptions" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "bound_subscriptions_confirm_token_unique" ON "bound_subscriptions" USING btree ("confirm_token_hash") WHERE "bound_subscriptions"."confirm_token_hash" IS NOT NULL;