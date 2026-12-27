/** WeldMail's "remind me if nobody replies" (`/api/mail-follow-ups`). */
export const apiErrors: Record<string, string> = {
  "A reminder can only be set on mail you sent": "Vous ne pouvez définir un rappel que sur un e-mail que vous avez envoyé",
  "Failed to read the reminder": "Échec de la récupération du rappel",
  "Failed to remove the reminder": "Échec de la suppression du rappel",
  "Failed to set the reminder": "Échec de la définition du rappel",
  "Reminder": "Rappel",
  "Reminder time must be after the email is sent": "L'heure du rappel doit être postérieure à l'envoi de l'e-mail",
  "Reminder time must be in the future": "L'heure du rappel doit être dans le futur",
  "Reminder time must be within a year": "L'heure du rappel doit être dans l'année qui vient",
};
