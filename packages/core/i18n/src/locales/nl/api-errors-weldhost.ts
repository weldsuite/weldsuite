// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "All domains in the cart must use the same currency": "Alle domeinen in de winkelwagen moeten dezelfde valuta hebben",
  "Buying domains is not available on this install": "Domeinen kopen is op deze installatie niet beschikbaar",
  "Domain {0} is not available for registration": "Domein {0} is niet beschikbaar voor registratie",
  "Failed to initiate checkout": "Afrekenen starten mislukt",
  "Failed to renew domain": "Domein verlengen mislukt",
  "No price available for .{0}": "Geen prijs beschikbaar voor .{0}",
  "No renewal price available for this TLD": "Geen verlengingsprijs beschikbaar voor deze extensie",
  "Nothing to charge for these domains": "Er valt voor deze domeinen niets af te rekenen",
  "Provide at least one domain": "Geef minstens één domein op",
  "Renewal is only supported for Realtime Register domains": "Verlengen kan alleen voor domeinen bij Realtime Register",
  "The renewal was paid, but the registrar didn't accept it. Contact support.": "De verlenging is betaald, maar de registrar heeft hem niet geaccepteerd. Neem contact op met support.",
  "This order was already sent to checkout": "Deze bestelling is al naar de betaalpagina gestuurd",
  "You can register up to {0} domains at a time": "Je kunt maximaal {0} domeinen tegelijk registreren",
};
