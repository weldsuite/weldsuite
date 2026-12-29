/** WeldBound text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  confirmEmail: {
    subject: 'Bevestig je inschrijving',
    intro: 'Bevestig dat je e-mails van {sender} wilt ontvangen.',
    topics: 'Je schrijft je in voor:',
    button: 'Inschrijving bevestigen',
    ignore: 'Heb je dit niet aangevraagd? Negeer dan dit bericht. Je wordt niet ingeschreven.',
    expires: 'Deze link werkt 7 dagen.',
  },
  checks: {
    topicMissing: 'Kies het onderwerp waar deze campagne over gaat',
    topicGone: 'Het onderwerp bestaat niet meer',
    topicArchived: 'Het onderwerp is gearchiveerd: kies een ander',
    audienceNoTopic: 'Kies een onderwerp om te zien wie de campagne ontvangt',
    audienceEmpty: 'Niemand zou deze campagne ontvangen',
    subjectMissing: 'Schrijf een onderwerpregel',
    senderMissing: 'Stel het afzenderadres in bij de campagne of in de instellingen',
    senderInvalid: 'Het afzenderadres is geen geldig e-mailadres',
    domainMissing:
      'Het domein van de afzender is niet ingesteld: voeg het toe en verifieer het in de verzendinstellingen',
    domainUnverified: 'Het domein van de afzender is nog niet geverifieerd: publiceer de DNS-records',
    domainNoDkim: 'Het domein van de afzender heeft nog geen DKIM-record',
    domainNotEnabled:
      'Het domein van de afzender is niet ingeschakeld voor campagnes: schakel het in bij de verzendinstellingen',
    dmarcMissing:
      'Het domein van de afzender heeft een DMARC-record nodig: Gmail en Yahoo eisen er een voor bulkmail',
    addressMissing:
      'Voeg je postadres toe in de instellingen: elke campagne toont het in de voettekst',
    contentMissing: 'De campagne heeft nog geen inhoud',
    contentNotDocument: 'De inhoud is geen geldig document',
    contentInvalid: 'De inhoud is niet geldig: {detail}',
    contentRender: 'De inhoud kan niet worden weergegeven: {detail}',
    contentPlaceholder: 'Het bericht bevat nog een plaatshouderafbeelding: vervang die door je eigen afbeelding',
    mergeNoContent: 'Er is geen inhoud om te controleren',
    sizeNoContent: 'Er is geen inhoud om te meten',
    sizeTooBig: 'Het bericht is {size} KB; Gmail knipt berichten af boven 102 KB',
    poolNotSetUp: 'Verzenden is niet ingesteld op deze installatie',
    poolOff: 'Verzenden is voorlopig uitgeschakeld',
    linkDomainMissing: 'Het linkdomein is niet ingesteld op deze installatie',
    policySuspended: 'Verzenden is opgeschort voor deze werkruimte: neem contact op met support',
    policyPaused: 'Verzenden is gepauzeerd voor deze werkruimte: neem contact op met support',
    policyRestricted:
      'Verzenden is beperkt tot {limit} ontvangers zolang de werkruimte wordt beoordeeld',
    quotaLow: 'Je maandruimte heeft nog {left} e-mails over, minder dan de doelgroep',
    quotaUsedUp: 'Je maandruimte is op',
    creditsLow:
      'Je maandruimte en je credits zijn genoeg voor nog {left} e-mails, minder dan de doelgroep: koop credits bij om te verzenden',
    mergeSubject: 'Onderwerpregel: {problem}',
    mergePreheader: 'Voorbeeldtekst: {problem}',
    mergeBody: 'Inhoud: {problem}',
    mergeEmpty: 'Leeg samenvoegveld: {{ }}',
    mergeOnlyTags:
      "Alleen {{ samenvoegvelden }} worden ondersteund; verwijder de '{%' of '{#' uit de tekst",
    mergeNotClosed: "Een samenvoegveld is niet gesloten: elke '{{' heeft een bijbehorende '}}' nodig",
    mergeTemplate: 'Ongeldige sjabloon: {kind}',
    mergeInvalidTag: 'Ongeldig samenvoegveld {tag}: {kind}',
    mergeUnsupportedTag:
      'Niet-ondersteund samenvoegveld {tag}: gebruik een variabele zoals contact.first_name, eventueel met filters',
    mergeUnknownTag: 'Onbekend samenvoegveld {tag}',
    mergeUnsupportedFilter: 'Niet-ondersteund filter in {tag}: {filter}',
    mergeUnknownFilter: "Onbekend filter '{name}' in {tag}",
    mergeFilterArgs:
      'Niet-ondersteund filterargument in {tag}: alleen tekst, getallen en true/false zijn toegestaan',
    mergeRender: 'Het bericht kon niet worden gepersonaliseerd: {detail}',
  },
  pause: {
    manual: 'Gepauzeerd door een teamlid',
    quota: 'De verzendruimte van deze maand is op',
    credits:
      'De verzendruimte van deze maand is op en er zijn geen credits meer: koop credits bij en hervat de campagne',
    sender:
      'Het domein van de afzender is niet meer klaar voor campagnes: controleer het bij de verzendinstellingen en hervat daarna',
    autoHardBounce: 'Te veel harde bounces: {rate}% van de e-mails kwam definitief niet aan',
    autoComplaint: 'Te veel klachten: {rate}% van de bezorgde e-mails is als spam gemarkeerd',
  },
  failure: {
    noMessage: 'De campagne heeft geen opgebouwd bericht',
    noSender: 'De campagne heeft geen afzenderadres',
    personalize: 'Het bericht kon niet worden gepersonaliseerd: {detail}',
    audience: 'De ontvangers konden niet worden bepaald: {detail}',
  },
};
