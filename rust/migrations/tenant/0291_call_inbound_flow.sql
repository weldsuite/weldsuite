ALTER TABLE "voip_calls" ADD COLUMN "room_name" varchar(128);--> statement-breakpoint
ALTER TABLE "voip_calls" ADD COLUMN "flow_stage" varchar(24);--> statement-breakpoint
ALTER TABLE "voip_calls" ADD COLUMN "flow_round" integer;--> statement-breakpoint
ALTER TABLE "voip_calls" ADD COLUMN "flow_deadline_at" timestamp;--> statement-breakpoint
CREATE INDEX "voip_calls_room_name_idx" ON "voip_calls" USING btree ("room_name");