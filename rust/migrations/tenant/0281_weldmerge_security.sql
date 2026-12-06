CREATE TABLE "merge_scans" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"repository_id" varchar(30) NOT NULL,
	"pull_request_id" varchar(30),
	"ref" varchar(500),
	"commit_sha" varchar(64),
	"base_sha" varchar(64),
	"trigger" varchar(20) NOT NULL,
	"mode" varchar(20) DEFAULT 'full' NOT NULL,
	"requested_by_user_id" varchar(255),
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"error_code" varchar(64),
	"error_message" text,
	"scanners" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"vulndb_version" varchar(100),
	"sbom_file_id" varchar(30),
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"introduced" jsonb,
	"notes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"conclusion" varchar(20),
	"check_external_id" varchar(255),
	"comment_external_id" varchar(255),
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"bytes_scanned" bigint,
	"files_scanned" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merge_security_settings" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"pr_scans" boolean DEFAULT true NOT NULL,
	"pr_fail_severity" varchar(20) DEFAULT 'high' NOT NULL,
	"fail_on_error" boolean DEFAULT false NOT NULL,
	"scan_fork_pull_requests" boolean DEFAULT true NOT NULL,
	"ignore_dev_dependencies_in_pr" boolean DEFAULT false NOT NULL,
	"all_repositories" boolean DEFAULT false NOT NULL,
	"enabled_kinds" jsonb DEFAULT '["dependency","secret","code","config","licence"]'::jsonb NOT NULL,
	"ignore_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"disabled_rules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"licence_allow" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"licence_deny" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"licence_mode" varchar(20) DEFAULT 'report' NOT NULL,
	"auto_issue_severity" varchar(20),
	"auto_issue_team_id" varchar(30),
	"sla_days" jsonb DEFAULT '{"critical":7,"high":30,"medium":90}'::jsonb NOT NULL,
	"store_snippets" boolean DEFAULT true NOT NULL,
	"updated_by_user_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "merge_dependencies" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"repository_id" varchar(30) NOT NULL,
	"dependency_key" varchar(64) NOT NULL,
	"manifest_path" varchar(1000) NOT NULL,
	"ecosystem" varchar(20) NOT NULL,
	"name" varchar(300) NOT NULL,
	"version" varchar(300) NOT NULL,
	"purl" varchar(1000) NOT NULL,
	"direct" boolean,
	"scope" varchar(20) DEFAULT 'unknown' NOT NULL,
	"from_range" boolean DEFAULT false NOT NULL,
	"licences" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"licence_source" varchar(20),
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_scan_id" varchar(30) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merge_findings" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"repository_id" varchar(30) NOT NULL,
	"kind" varchar(20) NOT NULL,
	"fingerprint" varchar(64) NOT NULL,
	"rule_id" varchar(300) NOT NULL,
	"aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"title" varchar(500) NOT NULL,
	"summary" text,
	"severity" varchar(20) NOT NULL,
	"severity_rank" smallint DEFAULT 0 NOT NULL,
	"cvss_score" double precision,
	"cvss_vector" varchar(200),
	"epss" double precision,
	"epss_percentile" double precision,
	"known_exploited" boolean DEFAULT false NOT NULL,
	"purl" varchar(1000),
	"package_name" varchar(300),
	"installed_version" varchar(300),
	"fixed_versions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"dependency_id" varchar(30),
	"from_range" boolean DEFAULT false NOT NULL,
	"dependency_scope" varchar(20),
	"file_path" varchar(1000),
	"start_line" integer,
	"end_line" integer,
	"snippet" text,
	"secret_preview" varchar(20),
	"secret_hmac" varchar(64),
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'open' NOT NULL,
	"resolution" varchar(30),
	"resolution_note" text,
	"dismissed_until" timestamp with time zone,
	"triaged_by_user_id" varchar(255),
	"triaged_at" timestamp with time zone,
	"issue_id" varchar(30),
	"introduced_by_pull_request_id" varchar(30),
	"first_seen_scan_id" varchar(30) NOT NULL,
	"last_seen_scan_id" varchar(30) NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fixed_at" timestamp with time zone,
	"sla_due_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "merge_repositories" ADD COLUMN "security_scan" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "merge_repositories" ADD COLUMN "security_last_scan_id" varchar(30);--> statement-breakpoint
ALTER TABLE "merge_repositories" ADD COLUMN "security_scanned_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "merge_scans_repository_created_idx" ON "merge_scans" USING btree ("repository_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "merge_scans_pull_request_created_idx" ON "merge_scans" USING btree ("pull_request_id","created_at" DESC NULLS LAST) WHERE "merge_scans"."pull_request_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "merge_scans_status_idx" ON "merge_scans" USING btree ("status") WHERE "merge_scans"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE UNIQUE INDEX "merge_dependencies_key_idx" ON "merge_dependencies" USING btree ("repository_id","dependency_key") WHERE "merge_dependencies"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "merge_dependencies_purl_idx" ON "merge_dependencies" USING btree ("ecosystem","name");--> statement-breakpoint
CREATE UNIQUE INDEX "merge_findings_fingerprint_idx" ON "merge_findings" USING btree ("repository_id","fingerprint") WHERE "merge_findings"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "merge_findings_repository_status_idx" ON "merge_findings" USING btree ("repository_id","status","severity_rank" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "merge_findings_status_sla_idx" ON "merge_findings" USING btree ("status","sla_due_at");--> statement-breakpoint
CREATE INDEX "merge_findings_issue_idx" ON "merge_findings" USING btree ("issue_id") WHERE "merge_findings"."issue_id" IS NOT NULL;