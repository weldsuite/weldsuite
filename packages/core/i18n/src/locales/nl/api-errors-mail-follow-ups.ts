/** WeldMail's "remind me if nobody replies" (`/api/mail-follow-ups`). */
export const apiErrors: Record<string, string> = {
  "A reminder can only be set on mail you sent": "Je kunt alleen een herinnering instellen op e-mail die je hebt verstuurd",
  "Failed to read the reminder": "Herinnering ophalen mislukt",
  "Failed to remove the reminder": "Herinnering verwijderen mislukt",
  "Failed to set the reminder": "Herinnering instellen mislukt",
  "Reminder": "Herinnering",
  "Reminder time must be after the email is sent": "Het tijdstip van de herinnering moet na het versturen van de e-mail liggen",
  "Reminder time must be in the future": "Het tijdstip van de herinnering moet in de toekomst liggen",
  "Reminder time must be within a year": "Het tijdstip van de herinnering moet binnen een jaar liggen",
};
