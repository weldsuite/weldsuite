// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "All domains in the cart must use the same currency": "Tous les domaines du panier doivent utiliser la même devise",
  "Buying domains is not available on this install": "L’achat de domaines n’est pas disponible sur cette installation",
  "Domain {0} is not available for registration": "Le domaine {0} n’est pas disponible à l’enregistrement",
  "Failed to initiate checkout": "Impossible de lancer le paiement",
  "Failed to renew domain": "Impossible de renouveler le domaine",
  "No price available for .{0}": "Aucun prix disponible pour .{0}",
  "No renewal price available for this TLD": "Aucun prix de renouvellement disponible pour cette extension",
  "Nothing to charge for these domains": "Rien à facturer pour ces domaines",
  "Provide at least one domain": "Indiquez au moins un domaine",
  "Renewal is only supported for Realtime Register domains": "Le renouvellement n’est possible que pour les domaines chez Realtime Register",
  "The renewal was paid, but the registrar didn't accept it. Contact support.": "Le renouvellement a été payé, mais le registraire ne l’a pas accepté. Contactez le support.",
  "This order was already sent to checkout": "Cette commande a déjà été envoyée au paiement",
  "You can register up to {0} domains at a time": "Vous pouvez enregistrer jusqu’à {0} domaines à la fois",
};
