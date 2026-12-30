import type { Regional } from './regional';

export const host = {
  adminPricing: {
    backfillAlreadyComplete: 'Aankoopprijzen komen al overeen met Realtime Register — {fetched} TLD’s op de prijslijst',
    markupDialogDescription: 'Komt bovenop de aankoopprijs en wordt naar boven afgerond op hele euro’s. WeldHost-zoeken en afrekenen gebruiken deze klantprijs.',
  },
  adminPhonePricing: {
    cardDescription: 'Aankoopprijs + marge voor WeldDesk-nummeraankoop',
    description: 'Hoofdcatalogus voor zoeken en afrekenen van telefoonnummers. De klantprijs is Telnyx-aankoop plus de marge die je hier zet. Nummers worden pas bij Telnyx besteld nadat Stripe-betaling is gelukt.',
    emptyCatalog: 'Nog geen landencatalogus. Seed aankooprijen vanuit Telnyx, stel een standaardmarge in om live prijzen op te hogen, of voeg een landrij toe.',
    columnWholesale: 'Aankoop',
    confirmDescription: 'Dit haalt Telnyx-aankoopprijzen per maand op voor de landen in de aankoopflow (local, toll-free en mobile waar Telnyx dekking heeft) en schrijft ze naar de hoofdcatalogus. Bestaande marge wordt niet overschreven. Nieuwe rijen kopiëren de standaardmarge.',
    seedNoSamples: 'Telnyx gaf geen aankoopprijzen terug voor de aankoop-landen. Controleer TELNYX_API_KEY en voorraadtoegang, en probeer opnieuw.',
    markupDialogDescription: 'Komt bovenop de Telnyx-aankoopprijs. Zoeken, afrekenen en Stripe gebruiken deze klantprijs. De standaardmarge geldt voor landen zonder catalogusrij.',
    wholesaleDialogTitle: 'Aankoopprijs instellen',
    wholesaleDialogDescription: 'Zelf ingestelde maandelijkse aankoopprijs in de catalogus. Opslag komt er bovenop.',
    wholesaleLabel: 'Aankoop ({currency}) / mnd',
    wholesaleSaved: 'Aankoopprijs bijgewerkt',
  },
  domainDetail: {
    billing: 'Facturatie',
  },
} satisfies Regional<'host'>;
