/**
 * Le portail de signature WeldSign (apps/web/sign-portal), en français.
 *
 * Tout ce que lit un signataire. Une valeur s’écrit `{sender}` (les noms restent
 * en anglais) et un nombre est un groupe de pluriels dont chaque forme garde
 * `{count}`. Le signataire est vouvoyé.
 */
import type { signPortal as en } from '../en/sign-portal';

export const signPortal: typeof en = {
  metaTitle: 'Signer un document',
  metaDescription: 'Consultez et signez le document qui vous a été envoyé.',
  home: {
    title: 'Signer un document',
    body: 'Ouvrez le lien contenu dans l’e-mail que vous avez reçu pour consulter et signer le document.',
  },
  poweredBy: 'Signatures électroniques par WeldSign',
  language: 'Langue',
  loading: 'Chargement',

  opening: {
    title: 'Ouverture de votre document',
  },
  notFound: {
    title: 'Ce lien ne fonctionne pas',
    body: 'Le lien n’est pas valide ou n’est plus actif. Demandez-en un nouveau à la personne qui vous l’a envoyé.',
  },
  error: {
    title: 'Une erreur s’est produite',
    body: 'Nous n’avons pas pu charger votre document. Vérifiez votre connexion et réessayez.',
    retry: 'Réessayer',
    generic: 'Une erreur s’est produite. Veuillez réessayer.',
    network: 'Nous n’avons pas pu joindre le serveur. Vérifiez votre connexion et réessayez.',
  },

  code: {
    emailTitle: 'Saisissez votre code',
    emailBody: 'Nous avons envoyé un code à {hint}. Saisissez-le pour ouvrir le document.',
    emailBodyNoHint: 'Nous avons envoyé un code à votre adresse e-mail. Saisissez-le pour ouvrir le document.',
    accessTitle: 'Saisissez le code d’accès',
    accessBody: 'L’expéditeur a partagé un code d’accès avec vous. Saisissez-le pour ouvrir le document.',
    label: 'Code',
    submit: 'Continuer',
    verifying: 'Vérification',
    resend: 'Envoyer un nouveau code',
    resent: 'Nous vous avons envoyé un nouveau code.',
    wrongCode: 'Ce code n’est pas correct.',
    wrongCodeAttemptsLeft: {
      one: 'Ce code n’est pas correct. Il vous reste {count} tentative.',
      other: 'Ce code n’est pas correct. Il vous reste {count} tentatives.',
    },
    locked: 'Trop de tentatives erronées. Demandez à l’expéditeur de vous envoyer un nouveau lien.',
    tooManyResends: 'Vous avez demandé un code à l’instant. Patientez une minute et réessayez.',
  },

  closed: {
    expired: {
      title: 'Cette demande a expiré',
      body: 'Le délai pour signer ce document est dépassé. Demandez à l’expéditeur de vous le renvoyer.',
    },
    voided: {
      title: 'Cette demande a été annulée',
      body: 'L’expéditeur a annulé cette demande, le document ne peut donc plus être signé.',
    },
    declined: {
      title: 'Cette demande a été refusée',
      body: 'Un signataire a refusé de signer, le document ne peut donc plus être signé.',
    },
    youDeclined: {
      title: 'Vous avez refusé de signer',
      body: 'Nous en avons informé l’expéditeur. Vous pouvez fermer cette page.',
    },
  },

  consent: {
    title: 'Avant de signer',
    intro: '{sender} vous a demandé de consulter et de signer « {title} ».',
    introNoSender: 'Il vous a été demandé de consulter et de signer « {title} ».',
    disclosureTitle: 'Documents et signatures électroniques',
    disclosure: [
      'En sélectionnant « J’accepte », vous acceptez de consulter et de signer ce document par voie électronique.',
      'Votre signature électronique a la même force obligatoire qu’une signature manuscrite.',
      'Vous pouvez télécharger une copie du document signé une fois que tout le monde a signé.',
      'Vous pouvez demander à l’expéditeur un exemplaire papier à tout moment.',
      'Vous n’avez pas l’obligation d’accepter. Vous pouvez refuser de signer à la place.',
    ],
    agree: 'J’accepte',
    agreeing: 'Enregistrement',
    decline: 'Refuser de signer',
    review: 'Consulter le document',
  },

  /** Signatures électroniques avancées et qualifiées (eIDAS) : le signataire prouve son identité auprès d’un prestataire de services de confiance. */
  eidas: {
    levelTitle: {
      aes: 'Signature électronique avancée',
      qes: 'Signature électronique qualifiée',
    },
    levelBody: {
      aes: 'Ce document nécessite une signature électronique avancée. Elle est liée à vous seul et révèle toute modification ultérieure du document.',
      qes: 'Ce document nécessite une signature électronique qualifiée. Dans l’UE, elle a la même valeur juridique qu’une signature manuscrite.',
    },
    confirmWith:
      'Vous confirmerez votre identité auprès de {provider}. Gardez votre passeport ou votre carte d’identité à portée de main : vous pourriez avoir à le ou la scanner avec votre téléphone.',
    confirmWithoutProvider:
      'Vous confirmerez votre identité auprès d’un prestataire de services de confiance. Gardez votre passeport ou votre carte d’identité à portée de main : vous pourriez avoir à le ou la scanner avec votre téléphone.',
    finish: 'Continuer vers {provider}',
    finishNoProvider: 'Continuer vers la vérification d’identité',
    finishing: 'Ouverture',
    unavailable: 'La signature avec certificat n’est pas disponible pour le moment. Réessayez plus tard ou contactez l’expéditeur.',
    returnedFailed: 'La signature avec {provider} n’a pas abouti. Vous pouvez réessayer ou refuser de signer.',
    returnedFailedNoProvider: 'La signature n’a pas abouti. Vous pouvez réessayer ou refuser de signer.',
    returnedCancelled: 'Vous vous êtes arrêté avant de signer. Vous pouvez réessayer ou refuser de signer.',
    signedWith: {
      aes: 'Signé avec une signature électronique avancée',
      qes: 'Signé avec une signature électronique qualifiée',
    },
    evidence: 'Télécharger le rapport de preuve',
  },

  sign: {
    from: 'De la part de {sender}',
    page: 'Page {page} sur {total}',
    pdfLoading: 'Chargement du document',
    pdfFailed: 'Nous n’avons pas pu afficher ce document.',
    pdfRetry: 'Réessayer',
    fieldsLeft: {
      one: '{count} champ obligatoire restant',
      other: '{count} champs obligatoires restants',
    },
    allDone: 'Tous les champs obligatoires sont remplis',
    next: 'Champ suivant',
    start: 'Commencer',
    finish: 'Terminer',
    finishing: 'Finalisation',
    menu: 'Plus d’options',
    decline: 'Refuser de signer',
    finishFailed: 'Nous n’avons pas pu terminer la signature. Vérifiez vos champs et réessayez.',
    finishPending: 'Votre signature est enregistrée, mais nous n’avons pas encore pu finaliser la demande. Sélectionnez à nouveau Terminer dans un instant.',
    sessionExpired: 'Votre session a expiré. Ouvrez à nouveau le lien si le problème persiste.',
    signHere: 'Signez ici',
    initialHere: 'Paraphe',
    signatureField: 'Champ de signature',
    initialsField: 'Champ de paraphe',
    changeSignature: 'Modifier la signature',
    changeInitials: 'Modifier le paraphe',
    textField: 'Champ de texte',
    checkboxField: 'Case à cocher',
    autoField: 'Rempli automatiquement',
    required: 'obligatoire',
  },

  adopt: {
    signatureTitle: 'Adoptez votre signature',
    initialsTitle: 'Adoptez votre paraphe',
    description: 'Elle sera utilisée pour chaque champ de ce type dans le document.',
    tabDraw: 'Dessiner',
    tabType: 'Saisir',
    tabUpload: 'Importer',
    drawLabel: 'Dessinez ici avec votre doigt ou votre souris',
    drawArea: 'Zone de dessin',
    clear: 'Effacer',
    typeLabel: 'Votre nom',
    typeLabelInitials: 'Vos initiales',
    typePreview: 'Aperçu',
    uploadChoose: 'Choisir une image',
    uploadReplace: 'Choisir une autre image',
    uploadHint: 'Utilisez une photo ou un scan de votre signature sur papier blanc. PNG ou JPG.',
    uploadInvalid: 'Ce fichier n’est pas une image que nous pouvons lire.',
    uploadTooBig: 'Cette image est trop volumineuse. Choisissez-en une de moins de 8 Mo.',
    empty: 'Ajoutez d’abord votre signature.',
    emptyInitials: 'Ajoutez d’abord votre paraphe.',
    tooLarge: 'Cette signature est trop détaillée. Effacez-la et essayez-en une plus simple.',
    confirm: 'Adopter et utiliser',
    cancel: 'Annuler',
    close: 'Fermer',
  },

  decline: {
    title: 'Refuser de signer',
    body: 'L’expéditeur sera informé que vous avez refusé et pourquoi. Cette action est irréversible.',
    reasonLabel: 'Motif',
    reasonPlaceholder: 'Expliquez à l’expéditeur pourquoi vous ne signez pas',
    reasonRequired: 'Saisissez un motif.',
    submit: 'Refuser',
    submitting: 'Refus en cours',
    cancel: 'Retour',
    failed: 'Nous n’avons pas pu envoyer votre réponse. Veuillez réessayer.',
  },

  result: {
    signedTitle: 'Vous avez signé',
    signedBody: 'Merci. Nous vous enverrons le document signé par e-mail lorsque tout le monde aura signé.',
    notYetTitle: 'Ce n’est pas encore votre tour',
    notYetBody: 'D’autres personnes doivent signer d’abord. Nous vous enverrons un e-mail lorsque ce sera votre tour.',
    completedTitle: 'Tout le monde a signé',
    completedBody: 'Le document est complet. Téléchargez ci-dessous votre copie signée.',
    download: 'Télécharger le PDF signé',
    sentBy: 'Envoyé par {sender}',
  },
};
