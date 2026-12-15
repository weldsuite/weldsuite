-- The position setting was never in the UI, so every 'below' is the old column default, not a choice.
-- 'above' is now the default: it puts the signature between the text and the quoted original.
UPDATE "mail_signatures" SET "position" = 'above' WHERE "position" = 'below';
