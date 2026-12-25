CREATE TABLE "personal_addresses" (
	"email" varchar(255) PRIMARY KEY NOT NULL,
	"same_as" varchar(255) NOT NULL,
	"user_id" varchar(255),
	"recovery_code_hash" varchar(64),
	"held_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_addresses_same_as_unique" UNIQUE("same_as"),
	CONSTRAINT "personal_addresses_user_id_unique" UNIQUE("user_id")
);
