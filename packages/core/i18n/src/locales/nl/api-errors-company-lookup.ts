// The company lookup's API error messages (KvK and VIES, rust/modules/crm/src/company_lookup.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Failed to check the VAT number": "Btw-nummer controleren mislukt",
  "Failed to look up the KvK registration": "KvK-inschrijving opzoeken mislukt",
  "Failed to search the KvK register": "Zoeken in het KvK-register mislukt",
  "Give a 12-digit branch number.": "Geef een vestigingsnummer van 12 cijfers.",
  "Give a VAT number.": "Geef een btw-nummer.",
  "Give an 8-digit KvK number.": "Geef een KvK-nummer van 8 cijfers.",
  "KvK registration": "KvK-inschrijving",
  "The KvK lookup is not set up on this install.": "Opzoeken in de KvK is op deze installatie niet ingesteld.",
  "The register can't be reached right now. Fill in the details by hand.":
    "Het register is nu niet bereikbaar. Vul de gegevens zelf in.",
  "KvK company details are switched off. Fill them in by hand.":
    "KvK-bedrijfsgegevens zijn uitgeschakeld. Vul ze zelf in.",
  "This workspace has used today's company lookups. Fill in the details by hand, or try again tomorrow.":
    "Deze werkruimte heeft de bedrijfsopzoekingen van vandaag opgebruikt. Vul de gegevens zelf in, of probeer het morgen opnieuw.",
};
