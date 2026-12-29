import { z } from 'zod';

/** How strict the phishing checks on incoming mail are, mildest first. */
export const MAIL_PROTECTION_LEVELS = ['relaxed', 'standard', 'strict'] as const;

export const mailSecuritySettingsSchema = z.object({
  phishingProtection: z.enum(MAIL_PROTECTION_LEVELS),
});

export type MailProtectionLevel = (typeof MAIL_PROTECTION_LEVELS)[number];
export type MailSecuritySettings = z.infer<typeof mailSecuritySettingsSchema>;
