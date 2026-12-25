/**
 * The API's error messages in Spanish, by the English message the server writes:
 * extras on a plan (`rust/modules/core-billing/src/extras.rs`). Exported by
 * `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Your payment method was refused. Update it on the billing page, then order the extra again.":
    "Tu método de pago fue rechazado. Actualízalo en la página de facturación y vuelve a pedir el extra.",
  "Your extras changed in the meantime. Reload the page and try again.":
    "Tus extras han cambiado mientras tanto. Vuelve a cargar la página e inténtalo de nuevo.",
  "You can add extras once your trial is over and the plan's first payment is made.":
    "Puedes añadir extras cuando termine tu periodo de prueba y se haya hecho el primer pago del plan.",
  "Your plan is set to end. Keep the plan first, then add extras.":
    "Tu plan está programado para terminar. Primero conserva el plan y luego añade extras.",
  "The {0} plan doesn't offer this extra.":
    "El plan {0} no ofrece este extra.",
  "A payment is outstanding. Pay it first, then change your extras.":
    "Hay un pago pendiente. Págalo primero y luego cambia tus extras.",
  "You can add at most {0} of this extra to your plan.":
    "Puedes añadir como máximo {0} de este extra a tu plan.",
  "A payment method is required before adding extras":
    "Se necesita un método de pago antes de añadir extras",
  "Another order of this extra is still being paid. Wait a moment, then try again.":
    "Otro pedido de este extra todavía se está pagando. Espera un momento e inténtalo de nuevo.",
  "You have {0} active members and need these extra places. Remove members first.":
    "Tienes {0} miembros activos y necesitas estas plazas adicionales. Elimina miembros primero.",
  "Invalid extra":
    "Extra no válido",
};
