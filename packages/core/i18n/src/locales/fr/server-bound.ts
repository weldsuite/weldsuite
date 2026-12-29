/** WeldBound text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  confirmEmail: {
    subject: 'Confirmez votre inscription',
    intro: 'Confirmez que vous souhaitez recevoir des e-mails de {sender}.',
    topics: 'Vous vous inscrivez à :',
    button: "Confirmer l'inscription",
    ignore:
      "Si vous n'êtes pas à l'origine de cette demande, ignorez ce message. Vous ne serez pas inscrit.",
    expires: 'Ce lien est valable 7 jours.',
  },
  checks: {
    topicMissing: 'Choisissez le thème de cette campagne',
    topicGone: 'Le thème n’existe plus',
    topicArchived: 'Le thème est archivé : choisissez-en un autre',
    audienceNoTopic: 'Choisissez un thème pour voir qui recevra la campagne',
    audienceEmpty: 'Personne ne recevrait cette campagne',
    subjectMissing: 'Rédigez un objet',
    senderMissing: 'Indiquez l’adresse de l’expéditeur dans la campagne ou dans les paramètres',
    senderInvalid: 'L’adresse de l’expéditeur n’est pas une adresse e-mail valide',
    domainMissing:
      'Le domaine de l’expéditeur n’est pas configuré : ajoutez-le et vérifiez-le dans les paramètres d’envoi',
    domainUnverified:
      'Le domaine de l’expéditeur n’est pas encore vérifié : publiez ses enregistrements DNS',
    domainNoDkim: 'Le domaine de l’expéditeur n’a pas encore d’enregistrement DKIM',
    domainNotEnabled:
      'Le domaine de l’expéditeur n’est pas activé pour les campagnes : activez-le dans les paramètres d’envoi',
    dmarcMissing:
      'Le domaine de l’expéditeur a besoin d’un enregistrement DMARC : Gmail et Yahoo l’exigent pour les envois en masse',
    addressMissing:
      'Ajoutez votre adresse postale dans les paramètres : chaque campagne l’affiche en pied de page',
    contentMissing: 'La campagne n’a pas encore de contenu',
    contentNotDocument: 'Le contenu n’est pas un document valide',
    contentInvalid: 'Le contenu n’est pas valide : {detail}',
    contentRender: 'Le contenu ne peut pas être généré : {detail}',
    contentPlaceholder:
      'Le message contient encore une image provisoire : remplacez-la par la vôtre',
    mergeNoContent: 'Il n’y a aucun contenu à vérifier',
    sizeNoContent: 'Il n’y a aucun contenu à mesurer',
    sizeTooBig: 'Le message pèse {size} Ko ; Gmail tronque les messages de plus de 102 Ko',
    poolNotSetUp: 'L’envoi n’est pas configuré sur cette installation',
    poolOff: 'L’envoi est désactivé pour le moment',
    linkDomainMissing: 'Le domaine des liens n’est pas configuré sur cette installation',
    policySuspended: 'L’envoi est suspendu pour cet espace de travail : contactez le support',
    policyPaused: 'L’envoi est en pause pour cet espace de travail : contactez le support',
    policyRestricted:
      'L’envoi est limité à {limit} destinataires tant que l’espace de travail est en cours d’examen',
    quotaLow: 'Le quota de ce mois n’a plus que {left} e-mails, moins que l’audience',
    quotaUsedUp: 'Le quota de ce mois est épuisé',
    creditsLow:
      'Le quota de ce mois et vos crédits couvrent encore {left} e-mails, moins que l’audience : rechargez vos crédits pour envoyer',
    mergeSubject: 'Objet : {problem}',
    mergePreheader: 'Texte d’aperçu : {problem}',
    mergeBody: 'Contenu : {problem}',
    mergeEmpty: 'Balise de fusion vide : {{ }}',
    mergeOnlyTags:
      "Seules les {{ balises de fusion }} sont prises en charge ; retirez le '{%' ou le '{#' du texte",
    mergeNotClosed: "Une balise de fusion n’est pas fermée : chaque '{{' a besoin de son '}}'",
    mergeTemplate: 'Modèle non valide : {kind}',
    mergeInvalidTag: 'Balise de fusion non valide {tag} : {kind}',
    mergeUnsupportedTag:
      'Balise de fusion non prise en charge {tag} : utilisez une variable comme contact.first_name, avec des filtres si besoin',
    mergeUnknownTag: 'Balise de fusion inconnue {tag}',
    mergeUnsupportedFilter: 'Filtre non pris en charge dans {tag} : {filter}',
    mergeUnknownFilter: "Filtre inconnu '{name}' dans {tag}",
    mergeFilterArgs:
      'Argument de filtre non pris en charge dans {tag} : seuls le texte, les nombres et true/false sont autorisés',
    mergeRender: 'Le message n’a pas pu être personnalisé : {detail}',
  },
  pause: {
    manual: 'Mise en pause par un membre de l’équipe',
    quota: 'Le quota d’envoi de ce mois est épuisé',
    credits:
      'Le quota d’envoi de ce mois est épuisé et il ne reste plus de crédits : rechargez vos crédits, puis reprenez la campagne',
    sender:
      'Le domaine de l’expéditeur n’est plus prêt pour les campagnes : vérifiez-le dans les paramètres d’envoi, puis reprenez',
    autoHardBounce: 'Trop de rebonds permanents : {rate} % des e-mails ont rebondi définitivement',
    autoComplaint: 'Trop de plaintes : {rate} % des e-mails distribués ont été signalés comme spam',
  },
  failure: {
    noMessage: 'La campagne n’a pas de message généré',
    noSender: 'La campagne n’a pas d’adresse d’expéditeur',
    personalize: 'Le message n’a pas pu être personnalisé : {detail}',
    audience: 'L’audience n’a pas pu être déterminée : {detail}',
  },
};
