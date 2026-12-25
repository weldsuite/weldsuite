CREATE TABLE "free_phone_numbers" (
	"number_hash" varchar(64) PRIMARY KEY NOT NULL,
	"user_id" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_phone_numbers_user_id_unique" UNIQUE("user_id")
);
