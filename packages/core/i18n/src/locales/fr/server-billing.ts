/** French text the server writes for billing. See `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} {month} {y}',
  inboxes: 'Boîtes de réception WeldReach',
  inboxRestOfMonth: 'Boîte de réception WeldReach, reste du mois',
  phoneNumber: 'Numéro de téléphone {number}',
  phoneNumberRestOfMonth: 'Numéro de téléphone {number}, reste du mois',
  /** The text message with the code that proves a phone. Only letters of the GSM alphabet: any other makes it cost more. It starts with the code. */
  freeCode: '{code} est votre code WeldSuite. Il est valable 10 minutes.',
  phoneNumberSetup: 'Numéro de téléphone {number}, frais de mise en service',
  domain: {
    registration: 'Enregistrement de domaine : {domain} (1 an)',
    renewal: 'Renouvellement de domaine : {domain} (1 an)',
    renewalNeeded: {
      title: 'Renouvelez {domain} avant le {date}',
      noPaymentMethod:
        'Le renouvellement automatique n’a pas pu débiter {domain} : aucun moyen de paiement n’est enregistré. Renouvelez-le maintenant depuis WeldHost pour qu’il n’expire pas le {date}.',
      refused:
        'Le prélèvement pour le renouvellement de {domain} n’a pas abouti. Vérifiez le moyen de paiement dans Facturation, puis renouvelez-le depuis WeldHost avant le {date}.',
    },
    /** The in-app warning that a connected host name's certificate isn't renewing. */
    certificate: {
      failingTitle: 'Le certificat SSL de {host} ne se renouvelle pas',
      failing:
        'Le certificat SSL gratuit de {host} expire le {date} et WeldSuite ne peut pas le renouveler. Vérifiez que son DNS pointe toujours vers WeldSuite ; le renouvellement sera alors retenté automatiquement.',
      expiredTitle: 'Le certificat SSL de {host} a expiré',
      expired:
        'Les visiteurs de {host} voient maintenant un avertissement de sécurité : son certificat SSL a expiré le {date} et WeldSuite ne peut pas le renouveler. Vérifiez que son DNS pointe toujours vers WeldSuite ; un nouveau certificat suivra alors automatiquement.',
    },
  },
  plan: {
    description: '{plan}, {seats}, {cycle}',
    flatDescription: '{plan}, {cycle}',
    seats: {
      one: '{count} siège',
      other: '{count} sièges',
    },
    cycle: {
      monthly: 'mensuel',
      yearly: 'annuel',
    },
  },
  trialCredit: 'Déjà payé au début de l’essai',
  proration: {
    seatChange: '{plan} : de {from} à {to} sièges, reste de la période',
    upgrade: 'Passage à {plan} ({seats} sièges), reste de la période',
    flatUpgrade: 'Passage à {plan}, reste de la période',
  },
  extras: {
    member: 'Membre supplémentaire',
    storage100: '100 Go de stockage supplémentaire',
    storage500: '500 Go de stockage supplémentaire',
    several: '{count} × {extra}',
    restOfMonth: '{extra}, reste du mois',
  },
  invoiceNote: 'Payé via Mollie ({payment}). Espace de travail : {workspace}.',
  storefrontFees: {
    line: 'Frais de transaction de la boutique en ligne',
    lineLessReturned: 'Frais de transaction de la boutique en ligne, moins {returned} rendus sur les remboursements',
  },
};
