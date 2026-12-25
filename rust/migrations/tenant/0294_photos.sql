CREATE TABLE "photo_album_items" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"album_id" varchar(30) NOT NULL,
	"file_id" varchar(255) NOT NULL,
	"added_by" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo_album_shares" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"album_id" varchar(30) NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photo_albums" (
	"id" varchar(30) PRIMARY KEY NOT NULL,
	"owner_id" varchar(255) NOT NULL,
	"name" varchar(200) NOT NULL,
	"description" text,
	"access" varchar(20) DEFAULT 'private' NOT NULL,
	"others_can_add" boolean DEFAULT false NOT NULL,
	"cover_file_id" varchar(255),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"file_id" varchar(255) PRIMARY KEY NOT NULL,
	"owner_id" varchar(255) NOT NULL,
	"kind" varchar(10) NOT NULL,
	"taken_at" timestamp NOT NULL,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"camera" varchar(200),
	"latitude" double precision,
	"longitude" double precision,
	"description" text,
	"is_favorite" boolean DEFAULT false NOT NULL,
	"fingerprint" varchar(64),
	"thumb_key" varchar(1000),
	"preview_key" varchar(1000),
	"preview_bytes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "photo_album_items" ADD CONSTRAINT "photo_album_items_album_id_photo_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."photo_albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_album_items" ADD CONSTRAINT "photo_album_items_file_id_photos_file_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."photos"("file_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_album_shares" ADD CONSTRAINT "photo_album_shares_album_id_photo_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."photo_albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_albums" ADD CONSTRAINT "photo_albums_cover_file_id_photos_file_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."photos"("file_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "photo_album_items_album_file_idx" ON "photo_album_items" USING btree ("album_id","file_id");--> statement-breakpoint
CREATE INDEX "photo_album_items_file_idx" ON "photo_album_items" USING btree ("file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "photo_album_shares_album_user_idx" ON "photo_album_shares" USING btree ("album_id","user_id");--> statement-breakpoint
CREATE INDEX "photo_album_shares_user_idx" ON "photo_album_shares" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "photo_albums_owner_idx" ON "photo_albums" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "photos_owner_taken_idx" ON "photos" USING btree ("owner_id","taken_at","file_id");--> statement-breakpoint
CREATE INDEX "photos_owner_fingerprint_idx" ON "photos" USING btree ("owner_id","fingerprint");