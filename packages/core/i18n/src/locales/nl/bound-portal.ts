/**
 * De pagina's van WeldBound voor ontvangers (apps/web/bound-portal): afmelden, e-mailvoorkeuren en de
 * bevestiging van een dubbele opt-in.
 */
import type { boundPortal as en } from '../en/bound-portal';

export const boundPortal: typeof en = {
  meta: {
    title: 'E-mailvoorkeuren',
    unsubscribeTitle: 'Afmelden · {workspace}',
    preferencesTitle: 'E-mailvoorkeuren · {workspace}',
    confirmTitle: 'Bevestig je inschrijving',
  },

  notFound: {
    title: 'Pagina niet gevonden',
    body: 'Hier is niets te zien. Open de link in de e-mail die je hebt ontvangen.',
  },

  invalid: {
    title: 'Deze link werkt niet meer',
    body: 'Open de link in een recentere e-mail van de afzender.',
  },

  error: {
    title: 'Er ging iets mis',
    body: 'We konden deze pagina niet laden. Controleer je verbinding en probeer het opnieuw.',
    retry: 'Opnieuw proberen',
  },

  rateLimited: 'Te veel pogingen. Wacht een minuut en probeer het opnieuw.',

  unsubscribe: {
    title: 'Afmelden',
    intro: 'Je ontvangt e-mails van {workspace} op {email}.',
    topicIntro: 'Deze e-mail is naar je verstuurd als onderdeel van {topic}.',
    topicButton: 'Afmelden voor {topic}',
    allButton: 'Afmelden voor alles',
    reasonLegend: 'Waarom meld je je af? (optioneel)',
    reasons: {
      tooMany: 'Ik krijg te veel e-mails',
      notRelevant: 'De e-mails zijn niet relevant voor mij',
      neverSignedUp: 'Ik heb me nooit aangemeld voor deze e-mails',
      other: 'Een andere reden',
    },
    detailsLabel: 'Wil je nog iets toevoegen? (optioneel)',
    working: 'Bezig met afmelden…',
    failed: 'We konden je niet afmelden. Probeer het opnieuw.',
    doneTopicTitle: 'Je bent afgemeld voor {topic}',
    doneTopicBody: '{workspace} stuurt geen {topic}-e-mails meer naar {email}. Een e-mail die al onderweg was, kan nog binnenkomen.',
    doneAllTitle: 'Je bent afgemeld',
    doneAllBody: '{workspace} stuurt geen marketingmails meer naar {email}. Een e-mail die al onderweg was, kan nog binnenkomen.',
    preferencesLink: 'Je e-mailvoorkeuren beheren',
  },

  preferences: {
    title: 'E-mailvoorkeuren',
    intro: 'Kies welke e-mails {workspace} naar {email} stuurt.',
    legend: 'Onderwerpen',
    empty: 'Er zijn geen onderwerpen om uit te kiezen.',
    save: 'Voorkeuren opslaan',
    saving: 'Bezig met opslaan…',
    saved: 'Je voorkeuren zijn opgeslagen.',
    failed: 'We konden je voorkeuren niet opslaan. Probeer het opnieuw.',
    unsubscribeAll: 'Afmelden voor alles',
    unsubscribedAll: 'Je bent afgemeld voor alles. Zet een onderwerp weer aan en sla op om het weer te ontvangen.',
  },

  confirm: {
    working: 'Je inschrijving wordt bevestigd…',
    noScript: 'Kies de knop om je inschrijving te bevestigen.',
    submit: 'Mijn inschrijving bevestigen',
    confirmedTitle: 'Je inschrijving is bevestigd',
    confirmedBody: 'Bedankt. Je ontvangt e-mails van {workspace} op dit adres.',
    confirmedGeneric: 'Bedankt. Je ontvangt de e-mails waarvoor je je hebt aangemeld.',
    topicsLabel: 'Je bent ingeschreven voor:',
    expiredTitle: 'Deze link is verlopen',
    expiredBody: 'Bevestigingslinks werken 7 dagen. Meld je opnieuw aan om een nieuwe te ontvangen.',
    invalidTitle: 'Deze link werkt niet',
    invalidBody: 'Deze bevestigingslink is niet geldig. Controleer of je de hele link uit de e-mail hebt geopend.',
    failed: 'We konden je inschrijving niet bevestigen. Probeer het opnieuw.',
  },
};
