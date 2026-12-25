/**
 * The API's error messages in French, by the English message the server writes:
 * extras on a plan (`rust/modules/core-billing/src/extras.rs`). Exported by
 * `pnpm rust:i18n`.
 */
export const apiErrors: Record<string, string> = {
  "Your payment method was refused. Update it on the billing page, then order the extra again.":
    "Votre moyen de paiement a été refusé. Mettez-le à jour sur la page de facturation, puis commandez à nouveau l'option.",
  "Your extras changed in the meantime. Reload the page and try again.":
    "Vos options ont changé entre-temps. Rechargez la page et réessayez.",
  "You can add extras once your trial is over and the plan's first payment is made.":
    "Vous pourrez ajouter des options une fois votre période d'essai terminée et le premier paiement de l'offre effectué.",
  "Your plan is set to end. Keep the plan first, then add extras.":
    "Votre offre est sur le point de se terminer. Conservez d'abord l'offre, puis ajoutez des options.",
  "The {0} plan doesn't offer this extra.":
    "L'offre {0} ne propose pas cette option.",
  "A payment is outstanding. Pay it first, then change your extras.":
    "Un paiement est en attente. Réglez-le d'abord, puis modifiez vos options.",
  "You can add at most {0} of this extra to your plan.":
    "Vous pouvez ajouter au maximum {0} unités de cette option à votre offre.",
  "A payment method is required before adding extras":
    "Un moyen de paiement est requis avant d'ajouter des options",
  "Another order of this extra is still being paid. Wait a moment, then try again.":
    "Une autre commande de cette option est encore en cours de paiement. Attendez un instant, puis réessayez.",
  "You have {0} active members and need these extra places. Remove members first.":
    "Vous avez {0} membres actifs et avez besoin de ces places supplémentaires. Retirez d'abord des membres.",
  "Invalid extra":
    "Option non valide",
};
