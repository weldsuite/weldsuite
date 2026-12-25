/**
 * The API's error messages in Dutch, by the English message the server writes:
 * extras on a plan (`rust/modules/core-billing/src/extras.rs`). Exported by
 * `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Your payment method was refused. Update it on the billing page, then order the extra again.":
    "Je betaalmethode is geweigerd. Werk die bij op de factureringspagina en bestel de extra daarna opnieuw.",
  "Your extras changed in the meantime. Reload the page and try again.":
    "Je extra's zijn intussen gewijzigd. Laad de pagina opnieuw en probeer het nog eens.",
  "You can add extras once your trial is over and the plan's first payment is made.":
    "Je kunt extra's toevoegen zodra je proefperiode voorbij is en de eerste betaling van het abonnement is gedaan.",
  "Your plan is set to end. Keep the plan first, then add extras.":
    "Je abonnement staat op het punt te stoppen. Houd eerst het abonnement aan en voeg daarna extra's toe.",
  "The {0} plan doesn't offer this extra.":
    "Het {0}-abonnement heeft deze extra niet.",
  "A payment is outstanding. Pay it first, then change your extras.":
    "Er staat een betaling open. Betaal die eerst en wijzig daarna je extra's.",
  "You can add at most {0} of this extra to your plan.":
    "Je kunt hoogstens {0} van deze extra aan je abonnement toevoegen.",
  "A payment method is required before adding extras":
    "Er is een betaalmethode nodig voordat je extra's toevoegt",
  "Another order of this extra is still being paid. Wait a moment, then try again.":
    "Een andere bestelling van deze extra wordt nog betaald. Wacht even en probeer het dan opnieuw.",
  "You have {0} active members and need these extra places. Remove members first.":
    "Je hebt {0} actieve leden en hebt deze extra plaatsen nodig. Verwijder eerst leden.",
  "Invalid extra":
    "Ongeldige extra",
};
