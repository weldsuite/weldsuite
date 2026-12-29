// The new-workspace trial's API error messages (ADR BILL-020: rust/modules/core-billing/src/trial.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "This workspace can't start a trial. Choose a plan to subscribe to instead.":
    "Cet espace de travail ne peut pas démarrer d'essai. Choisissez plutôt une offre à laquelle vous abonner.",
  "This workspace can't start on the Free plan. Choose another plan instead.":
    "Cet espace de travail ne peut pas démarrer avec l'offre Free. Choisissez une autre offre.",
  "You already have a workspace on the Free plan. Choose another plan for this one.":
    "Vous avez déjà un espace de travail avec l'offre Free. Choisissez une autre offre pour celui-ci.",
  "Give the country as its two-letter ISO code, such as NL.":
    'Indiquez le pays par son code ISO à deux lettres, par exemple NL.',
  "Plans for private use are not available yet.":
    'Les offres pour un usage privé ne sont pas encore disponibles.',
  "The withdrawal period of this plan is over. You can still cancel the plan.":
    'Le délai de rétractation de cette offre est terminé. Vous pouvez toujours résilier l’offre.',
  "This plan can't be stopped before the period you paid for ends. Cancel it to stop it from renewing.":
    'Cette offre ne peut pas être arrêtée avant la fin de la période payée. Résiliez-la pour qu’elle ne soit pas renouvelée.',
  "Say whether the person you invite is 16 or older.":
    'Indiquez si la personne que vous invitez a 16 ans ou plus.',
  "Only their parent or guardian can invite someone younger than 16.":
    'Seul son parent ou tuteur peut inviter une personne de moins de 16 ans.',
  "Invite people from Settings › Team Members.":
    'Invitez des personnes depuis Paramètres › Membres de l’équipe.',
  "Enter a mobile number from the Netherlands, Belgium, Germany, France or Spain.":
    "Saisissez un numéro de mobile des Pays-Bas, de Belgique, d’Allemagne, de France ou d’Espagne.",
  "Too many codes were sent. Try again tomorrow.":
    "Trop de codes ont été envoyés. Réessayez demain.",
  "We can't send a code right now. Try again later.":
    "Nous ne pouvons pas envoyer de code pour le moment. Réessayez plus tard.",
  "That code isn't right. Check the message and try again.":
    "Ce code n’est pas correct. Vérifiez le message et réessayez.",
  "That code no longer works. Ask for a new one.":
    "Ce code ne fonctionne plus. Demandez-en un nouveau.",
  "Confirm your mobile number to start on the Free plan.":
    "Confirmez votre numéro de mobile pour commencer avec l’offre Free.",
  "This number was already used for a Free workspace. Use another number or choose a paid plan.":
    "Ce numéro a déjà servi pour un espace de travail Free. Utilisez un autre numéro ou choisissez une offre payante.",
};
