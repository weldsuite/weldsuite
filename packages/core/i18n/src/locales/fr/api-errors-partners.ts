// The partner portal's API error messages (rust/modules/core-onboarding/src/partner/ and
// rust/modules/core-billing/src/resale.rs), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  'A phone number has at most 40 characters.':
    'Un numéro de téléphone comporte au maximum 40 caractères.',
  'A user costs at most {0} a month.':
    'Un utilisateur coûte au maximum {0} par mois.',
  'Choose who collects the money from your customers first.':
    'Choisissez d’abord qui encaisse l’argent de vos clients.',
  'Choose who collects.':
    'Choisissez qui encaisse.',
  'Enter a company name of at most 255 characters.':
    'Saisissez un nom d’entreprise de 255 caractères au maximum.',
  'Enter a name of at most 255 characters.':
    'Saisissez un nom de 255 caractères au maximum.',
  'Enter at least 1 user.':
    'Saisissez au moins 1 utilisateur.',
  "Payments aren't available right now.":
    'Les paiements ne sont pas disponibles pour le moment.',
  'The invitation was just sent. Try again in a minute.':
    'L’invitation vient d’être envoyée. Réessayez dans une minute.',
  'The owner has already joined.':
    'Le propriétaire a déjà rejoint l’espace de travail.',
  'The workspace is still being made. The invitation goes out once it is ready.':
    'L’espace de travail est en cours de création. L’invitation partira dès qu’il sera prêt.',
  'There is no owner to invite.':
    'Il n’y a pas de propriétaire à inviter.',
  "This isn't a valid IBAN.":
    'Cet IBAN n’est pas valide.',
  "This isn't a valid email address.":
    'Cette adresse e-mail n’est pas valide.',
  'This partner account is suspended. Contact WeldSuite.':
    'Ce compte partenaire est suspendu. Contactez WeldSuite.',
  "This plan can't be changed right now. Contact WeldSuite.":
    'Cette offre ne peut pas être modifiée pour le moment. Contactez WeldSuite.',
  "This plan can't be sold. Pick another one.":
    'Cette offre ne peut pas être vendue. Choisissez-en une autre.',
  'This plan has at most {0} users, and your customer has more.':
    'Cette offre comprend au maximum {0} utilisateurs et votre client en a davantage.',
  'This request already has a workspace.':
    'Cette demande a déjà un espace de travail.',
  "This request can't be read: {0}":
    'Cette requête est illisible : {0}',
  "WeldSuite can't collect payments on this install.":
    'WeldSuite ne peut pas encaisser de paiements sur cette installation.',
  "WeldSuite collects from this customer, so you can't pause them. They can cancel in their own settings.":
    'WeldSuite encaisse les paiements de ce client, vous ne pouvez donc pas le mettre en pause. Il peut résilier dans ses propres paramètres.',
  'X-Partner-Id is required':
    'X-Partner-Id est requis',
  'You already have customers. Ask WeldSuite to change who collects from them.':
    'Vous avez déjà des clients. Demandez à WeldSuite de changer qui encaisse leurs paiements.',
  "You don't belong to this partner.":
    'Vous ne faites pas partie de ce partenaire.',
  'You just made a workspace for {0}.':
    'Vous venez de créer un espace de travail pour {0}.',
  'Your customer adds and removes users in their own settings.':
    'Votre client ajoute et supprime des utilisateurs dans ses propres paramètres.',
  'Your customer already changed their plan from the next payment. Try again after it.':
    'Votre client a déjà modifié son offre à partir du prochain paiement. Réessayez ensuite.',
  "Your customer cancelled their plan, so it can't be changed.":
    'Votre client a résilié son offre, elle ne peut donc pas être modifiée.',
  'Your customer has a payment outstanding. Change this once it is paid.':
    'Votre client a un paiement en attente. Modifiez ceci une fois qu’il est réglé.',
  "Your role in this partner doesn't allow this. Ask an owner.":
    'Votre rôle chez ce partenaire ne le permet pas. Demandez à un propriétaire.',
  '{0} arranges this plan for you, billed by the month. Contact them to change it.':
    '{0} gère cette offre pour vous, avec un paiement mensuel. Contactez-les pour la modifier.',
  '{0} costs at least {1} per user.':
    '{0} coûte au minimum {1} par utilisateur.',
  '{0} has at most {1} users.':
    '{0} comprend au maximum {1} utilisateurs.',
  'Add credits by the thousand, at most 10,000 at a time.':
    'Ajoutez les crédits par milliers, 10 000 au maximum à la fois.',
  'You added the most extra credits a partner can in 30 days. Contact WeldSuite for more.':
    'Vous avez ajouté le maximum de crédits supplémentaires qu’un partenaire peut ajouter en 30 jours. Contactez WeldSuite pour en ajouter plus.',
  "Your next payout doesn't cover these credits yet. Add them once your customers have paid.":
    'Votre prochain versement ne couvre pas encore ces crédits. Ajoutez-les une fois que vos clients auront payé.',
  'Idempotency-Key is required':
    'Idempotency-Key est obligatoire',
};
