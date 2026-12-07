/**
 * Les pages de WeldBound pour les destinataires (apps/web/bound-portal) : désinscription, préférences
 * d’e-mail et confirmation du double opt-in.
 */
import type { boundPortal as en } from '../en/bound-portal';

export const boundPortal: typeof en = {
  meta: {
    title: 'Préférences d’e-mail',
    unsubscribeTitle: 'Se désinscrire · {workspace}',
    preferencesTitle: 'Préférences d’e-mail · {workspace}',
    confirmTitle: 'Confirmez votre inscription',
  },

  notFound: {
    title: 'Page introuvable',
    body: 'Il n’y a rien ici. Ouvrez le lien de l’e-mail que vous avez reçu.',
  },

  invalid: {
    title: 'Ce lien ne fonctionne plus',
    body: 'Ouvrez le lien d’un e-mail plus récent de l’expéditeur.',
  },

  error: {
    title: 'Une erreur s’est produite',
    body: 'Nous n’avons pas pu charger cette page. Vérifiez votre connexion et réessayez.',
    retry: 'Réessayer',
  },

  rateLimited: 'Trop de tentatives. Patientez une minute et réessayez.',

  unsubscribe: {
    title: 'Se désinscrire',
    intro: 'Vous recevez les e-mails de {workspace} à l’adresse {email}.',
    topicIntro: 'Cet e-mail vous a été envoyé dans le cadre de {topic}.',
    topicButton: 'Me désinscrire de {topic}',
    allButton: 'Me désinscrire de tout',
    reasonLegend: 'Pourquoi vous désinscrivez-vous ? (facultatif)',
    reasons: {
      tooMany: 'Je reçois trop d’e-mails',
      notRelevant: 'Les e-mails ne me concernent pas',
      neverSignedUp: 'Je ne me suis jamais inscrit à ces e-mails',
      other: 'Une autre raison',
    },
    detailsLabel: 'Souhaitez-vous ajouter quelque chose ? (facultatif)',
    working: 'Désinscription en cours…',
    failed: 'Nous n’avons pas pu vous désinscrire. Réessayez.',
    doneTopicTitle: 'Vous êtes désinscrit de {topic}',
    doneTopicBody: '{workspace} n’enverra plus d’e-mails {topic} à {email}. Un e-mail déjà en route peut encore arriver.',
    doneAllTitle: 'Vous êtes désinscrit',
    doneAllBody: '{workspace} n’enverra plus d’e-mails marketing à {email}. Un e-mail déjà en route peut encore arriver.',
    preferencesLink: 'Gérer vos préférences d’e-mail',
  },

  preferences: {
    title: 'Préférences d’e-mail',
    intro: 'Choisissez les e-mails que {workspace} envoie à {email}.',
    legend: 'Sujets',
    empty: 'Il n’y a aucun sujet à choisir.',
    save: 'Enregistrer les préférences',
    saving: 'Enregistrement…',
    saved: 'Vos préférences sont enregistrées.',
    failed: 'Nous n’avons pas pu enregistrer vos préférences. Réessayez.',
    unsubscribeAll: 'Me désinscrire de tout',
    unsubscribedAll: 'Vous êtes désinscrit de tout. Réactivez un sujet et enregistrez pour le recevoir à nouveau.',
  },

  confirm: {
    working: 'Confirmation de votre inscription…',
    noScript: 'Sélectionnez le bouton pour confirmer votre inscription.',
    submit: 'Confirmer mon inscription',
    confirmedTitle: 'Votre inscription est confirmée',
    confirmedBody: 'Merci. Vous recevrez les e-mails de {workspace} à cette adresse.',
    confirmedGeneric: 'Merci. Vous recevrez les e-mails auxquels vous vous êtes inscrit.',
    topicsLabel: 'Vous êtes inscrit à :',
    expiredTitle: 'Ce lien a expiré',
    expiredBody: 'Les liens de confirmation sont valables 7 jours. Inscrivez-vous à nouveau pour en recevoir un nouveau.',
    invalidTitle: 'Ce lien ne fonctionne pas',
    invalidBody: 'Ce lien de confirmation n’est pas valide. Vérifiez que vous avez ouvert le lien complet de l’e-mail.',
    failed: 'Nous n’avons pas pu confirmer votre inscription. Réessayez.',
  },
};
