/** WeldMail's "remind me if nobody replies" (`/api/mail-follow-ups`). */
export const apiErrors: Record<string, string> = {
  "A reminder can only be set on mail you sent": "Solo puedes establecer un recordatorio en un correo que hayas enviado",
  "Failed to read the reminder": "No se ha podido obtener el recordatorio",
  "Failed to remove the reminder": "No se ha podido quitar el recordatorio",
  "Failed to set the reminder": "No se ha podido establecer el recordatorio",
  "Reminder": "Recordatorio",
  "Reminder time must be after the email is sent": "La hora del recordatorio debe ser posterior al envío del correo",
  "Reminder time must be in the future": "La hora del recordatorio debe estar en el futuro",
  "Reminder time must be within a year": "La hora del recordatorio debe estar dentro de un año",
};
