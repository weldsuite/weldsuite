/**
 * WeldSign-ondertekenportaal (apps/web/sign-portal), in het Nederlands.
 *
 * Alles wat een ondertekenaar leest. Een waarde staat erin als `{sender}` (de
 * namen blijven Engels), een aantal is een meervoudsgroep waarvan elke vorm
 * `{count}` houdt. Informeel: "je".
 */
import type { signPortal as en } from '../en/sign-portal';

export const signPortal: typeof en = {
  metaTitle: 'Document ondertekenen',
  metaDescription: 'Bekijk en onderteken het document dat naar je is gestuurd.',
  home: {
    title: 'Document ondertekenen',
    body: 'Open de link in de e-mail die je hebt ontvangen om het document te bekijken en te ondertekenen.',
  },
  poweredBy: 'Elektronische handtekeningen via WeldSign',
  language: 'Taal',
  loading: 'Laden',

  opening: {
    title: 'Je document wordt geopend',
  },
  notFound: {
    title: 'Deze link werkt niet',
    body: 'De link is niet geldig of niet meer actief. Vraag degene die hem naar je stuurde om een nieuwe.',
  },
  error: {
    title: 'Er ging iets mis',
    body: 'We konden je document niet laden. Controleer je verbinding en probeer het opnieuw.',
    retry: 'Opnieuw proberen',
    generic: 'Er ging iets mis. Probeer het opnieuw.',
    network: 'We konden de server niet bereiken. Controleer je verbinding en probeer het opnieuw.',
  },

  code: {
    emailTitle: 'Vul je code in',
    emailBody: 'We hebben een code gestuurd naar {hint}. Vul die in om het document te openen.',
    emailBodyNoHint: 'We hebben een code naar je e-mailadres gestuurd. Vul die in om het document te openen.',
    accessTitle: 'Vul de toegangscode in',
    accessBody: 'De afzender heeft een toegangscode met je gedeeld. Vul die in om het document te openen.',
    label: 'Code',
    submit: 'Doorgaan',
    verifying: 'Controleren',
    resend: 'Stuur een nieuwe code',
    resent: 'We hebben je een nieuwe code gestuurd.',
    wrongCode: 'Die code klopt niet.',
    wrongCodeAttemptsLeft: {
      one: 'Die code klopt niet. Je hebt nog {count} poging.',
      other: 'Die code klopt niet. Je hebt nog {count} pogingen.',
    },
    locked: 'Te veel foute pogingen. Vraag de afzender om je een nieuwe link te sturen.',
    tooManyResends: 'Je hebt zojuist al een code aangevraagd. Wacht een minuut en probeer het opnieuw.',
  },

  closed: {
    expired: {
      title: 'Dit verzoek is verlopen',
      body: 'De tijd om dit document te ondertekenen is voorbij. Vraag de afzender om het opnieuw te sturen.',
    },
    voided: {
      title: 'Dit verzoek is ingetrokken',
      body: 'De afzender heeft dit verzoek ingetrokken, dus het document kan niet meer worden ondertekend.',
    },
    declined: {
      title: 'Dit verzoek is geweigerd',
      body: 'Een ondertekenaar heeft geweigerd te ondertekenen, dus het document kan niet meer worden ondertekend.',
    },
    youDeclined: {
      title: 'Je hebt geweigerd te ondertekenen',
      body: 'We hebben de afzender op de hoogte gebracht. Je kunt deze pagina sluiten.',
    },
  },

  consent: {
    title: 'Voordat je ondertekent',
    intro: '{sender} vraagt je om "{title}" te bekijken en te ondertekenen.',
    introNoSender: 'Je wordt gevraagd om "{title}" te bekijken en te ondertekenen.',
    disclosureTitle: 'Elektronische documenten en handtekeningen',
    disclosure: [
      'Door op "Ik ga akkoord" te klikken ga je ermee akkoord dit document elektronisch te bekijken en te ondertekenen.',
      'Je elektronische handtekening is even bindend als een handgeschreven handtekening.',
      'Je kunt een kopie van het ondertekende document downloaden zodra iedereen heeft ondertekend.',
      'Je kunt de afzender op elk moment om een papieren exemplaar vragen.',
      'Je hoeft niet akkoord te gaan. Je kunt ook weigeren te ondertekenen.',
    ],
    agree: 'Ik ga akkoord',
    agreeing: 'Opslaan',
    decline: 'Weigeren te ondertekenen',
    review: 'Bekijk het document',
  },

  /** Geavanceerde en gekwalificeerde elektronische handtekeningen (eIDAS): de ondertekenaar bewijst wie hij is bij een vertrouwensdienstverlener. */
  eidas: {
    levelTitle: {
      aes: 'Geavanceerde elektronische handtekening',
      qes: 'Gekwalificeerde elektronische handtekening',
    },
    levelBody: {
      aes: 'Dit document vraagt een geavanceerde elektronische handtekening. Die is alleen aan jou gekoppeld en laat zien als het document daarna verandert.',
      qes: 'Dit document vraagt een gekwalificeerde elektronische handtekening. In de EU heeft die dezelfde juridische kracht als een handgeschreven handtekening.',
    },
    confirmWith:
      'Je bevestigt wie je bent bij {provider}. Houd je paspoort of identiteitskaart bij de hand: misschien moet je die met je telefoon scannen.',
    confirmWithoutProvider:
      'Je bevestigt wie je bent bij een vertrouwensdienstverlener. Houd je paspoort of identiteitskaart bij de hand: misschien moet je die met je telefoon scannen.',
    finish: 'Verder naar {provider}',
    finishNoProvider: 'Verder naar de identiteitscontrole',
    finishing: 'Openen',
    unavailable: 'Ondertekenen met een certificaat is nu niet mogelijk. Probeer het later opnieuw of vraag het de afzender.',
    returnedFailed: 'Ondertekenen met {provider} is niet gelukt. Je kunt het opnieuw proberen of weigeren te ondertekenen.',
    returnedFailedNoProvider: 'Ondertekenen is niet gelukt. Je kunt het opnieuw proberen of weigeren te ondertekenen.',
    returnedCancelled: 'Je bent gestopt voordat je had ondertekend. Je kunt het opnieuw proberen of weigeren te ondertekenen.',
    signedWith: {
      aes: 'Ondertekend met een geavanceerde elektronische handtekening',
      qes: 'Ondertekend met een gekwalificeerde elektronische handtekening',
    },
    evidence: 'Bewijsrapport downloaden',
  },

  sign: {
    from: 'Van {sender}',
    page: 'Pagina {page} van {total}',
    pdfLoading: 'Document laden',
    pdfFailed: 'We konden dit document niet tonen.',
    pdfRetry: 'Opnieuw proberen',
    fieldsLeft: {
      one: 'Nog {count} verplicht veld',
      other: 'Nog {count} verplichte velden',
    },
    allDone: 'Alle verplichte velden zijn ingevuld',
    next: 'Volgend veld',
    start: 'Start',
    finish: 'Afronden',
    finishing: 'Afronden',
    menu: 'Meer opties',
    decline: 'Weigeren te ondertekenen',
    finishFailed: 'We konden het ondertekenen niet afronden. Controleer je velden en probeer het opnieuw.',
    finishPending: 'Je handtekening is opgeslagen, maar we konden het verzoek nog niet afronden. Kies zo nog een keer Afronden.',
    sessionExpired: 'Je sessie is verlopen. Open de link opnieuw als dit blijft gebeuren.',
    signHere: 'Teken hier',
    initialHere: 'Paraaf',
    signatureField: 'Handtekeningveld',
    initialsField: 'Paraafveld',
    changeSignature: 'Handtekening wijzigen',
    changeInitials: 'Paraaf wijzigen',
    textField: 'Tekstveld',
    checkboxField: 'Selectievakje',
    autoField: 'Wordt automatisch ingevuld',
    required: 'verplicht',
  },

  adopt: {
    signatureTitle: 'Kies je handtekening',
    initialsTitle: 'Kies je paraaf',
    description: 'Deze wordt gebruikt voor elk veld van dit soort in het document.',
    tabDraw: 'Tekenen',
    tabType: 'Typen',
    tabUpload: 'Uploaden',
    drawLabel: 'Teken hier met je vinger of muis',
    drawArea: 'Tekenvlak',
    clear: 'Wissen',
    typeLabel: 'Je naam',
    typeLabelInitials: 'Je initialen',
    typePreview: 'Voorbeeld',
    uploadChoose: 'Kies een afbeelding',
    uploadReplace: 'Kies een andere afbeelding',
    uploadHint: 'Gebruik een foto of scan van je handtekening op wit papier. PNG of JPG.',
    uploadInvalid: 'Dat bestand is geen afbeelding die we kunnen lezen.',
    uploadTooBig: 'Die afbeelding is te groot. Kies er een van minder dan 8 MB.',
    empty: 'Zet eerst je handtekening.',
    emptyInitials: 'Zet eerst je paraaf.',
    tooLarge: 'Die handtekening is te gedetailleerd. Wis hem en probeer een eenvoudigere.',
    confirm: 'Kiezen en gebruiken',
    cancel: 'Annuleren',
    close: 'Sluiten',
  },

  decline: {
    title: 'Weigeren te ondertekenen',
    body: 'De afzender krijgt te horen dat je hebt geweigerd en waarom. Dit kan niet ongedaan worden gemaakt.',
    reasonLabel: 'Reden',
    reasonPlaceholder: 'Vertel de afzender waarom je niet ondertekent',
    reasonRequired: 'Vul een reden in.',
    submit: 'Weigeren',
    submitting: 'Weigeren',
    cancel: 'Terug',
    failed: 'We konden je antwoord niet versturen. Probeer het opnieuw.',
  },

  result: {
    signedTitle: 'Je hebt ondertekend',
    signedBody: 'Bedankt. We mailen je het ondertekende document zodra iedereen heeft ondertekend.',
    notYetTitle: 'Je bent nog niet aan de beurt',
    notYetBody: 'Anderen moeten eerst ondertekenen. We mailen je zodra je aan de beurt bent.',
    completedTitle: 'Iedereen heeft ondertekend',
    completedBody: 'Het document is compleet. Download hieronder je ondertekende kopie.',
    download: 'Ondertekende PDF downloaden',
    sentBy: 'Verstuurd door {sender}',
  },
};
