import type { Regional } from './regional';

export const weldbooksPeppol = {
  settings: {
    description:
      'Stuur facturen rechtstreeks naar de boekhouding van je klanten en ontvang facturen van leveranciers als conceptaankoopfactuur. Peppol is het netwerk dat bedrijven en overheden in Europa hiervoor gebruiken.',
    missing: { registration_number: 'Ondernemingsnummer of btw-nummer' },
    draftBills: 'Maak van elke ontvangen e-factuur een conceptaankoopfactuur',
    draftBillsHint: 'De factuur staat ook bij Documenten. Er wordt niets geboekt totdat je de aankoopfactuur goedkeurt.',
  },
  invoice: {
    noId: 'Vul het Peppol-ID, ondernemingsnummer of btw-nummer van de klant in om via Peppol te versturen.',
    problems: { seller_registration: 'Het ondernemingsnummer van je bedrijf' },
  },
  contact: { hint: 'Alleen nodig als het afwijkt van het ondernemings- of btw-nummer. Bijvoorbeeld 0208:0123456789.' },
} satisfies Regional<'weldbooksPeppol'>;
