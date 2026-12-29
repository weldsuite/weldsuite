-- Approving a post used to leave it 'approved', a status no list shows. Move those posts on the way
-- approving does now: to the Queue with a planned time, back to Drafts without one. Nothing is sent.
UPDATE "social_posts" SET "status" = 'scheduled', "updated_at" = now() WHERE "status" = 'approved' AND "scheduled_at" IS NOT NULL AND "deleted_at" IS NULL;--> statement-breakpoint
UPDATE "social_posts" SET "status" = 'draft', "updated_at" = now() WHERE "status" = 'approved' AND "scheduled_at" IS NULL AND "deleted_at" IS NULL;
