// The company lookup's API error messages (KvK and VIES, rust/modules/crm/src/company_lookup.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Failed to check the VAT number": "Impossible de vérifier le numéro de TVA",
  "Failed to look up the KvK registration": "Impossible de consulter l'immatriculation à la KvK",
  "Failed to search the KvK register": "Impossible de rechercher dans le registre de la KvK",
  "Give a 12-digit branch number.": "Indiquez un numéro d'établissement à 12 chiffres.",
  "Give a VAT number.": "Indiquez un numéro de TVA.",
  "Give an 8-digit KvK number.": "Indiquez un numéro KvK à 8 chiffres.",
  "KvK registration": "Immatriculation à la KvK",
  "The KvK lookup is not set up on this install.": "La recherche KvK n'est pas configurée sur cette installation.",
  "The register can't be reached right now. Fill in the details by hand.":
    "Le registre est injoignable pour le moment. Saisissez les informations à la main.",
  "KvK company details are switched off. Fill them in by hand.":
    "Les données d'entreprise de la KvK sont désactivées. Saisissez-les à la main.",
  "This workspace has used today's company lookups. Fill in the details by hand, or try again tomorrow.":
    "Cet espace de travail a utilisé les recherches d'entreprises du jour. Saisissez les informations à la main ou réessayez demain.",
};
