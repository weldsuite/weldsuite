// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs)
// and WeldMail's records in a WeldHost zone (ADR MAIL-019;
// rust/modules/mail/src/routes/mail_domains/weldhost.rs)
// and the check of a DNS record (rust/crates/host-domain/src/record_check.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Enter a record name such as www, or @ for the domain itself.": "Saisissez un nom d’enregistrement comme www, ou @ pour le domaine lui-même.",
  "A records need an IPv4 address, such as 203.0.113.7.": "Un enregistrement A nécessite une adresse IPv4, comme 203.0.113.7.",
  "AAAA records need an IPv6 address, such as 2001:db8::1.": "Un enregistrement AAAA nécessite une adresse IPv6, comme 2001:db8::1.",
  "{0} records need a hostname, such as mail.example.com.": "Un enregistrement {0} nécessite un nom d’hôte, comme mail.example.com.",
  "SRV records need a priority, weight, port and hostname, such as 10 5 5060 sip.example.com.": "Un enregistrement SRV nécessite une priorité, un poids, un port et un nom d’hôte, comme 10 5 5060 sip.example.com.",
  "CAA records need a flag, a tag and a value, such as 0 issue letsencrypt.org.": "Un enregistrement CAA nécessite un indicateur, une étiquette et une valeur, comme 0 issue letsencrypt.org.",
  "All domains in the cart must use the same currency": "Tous les domaines du panier doivent utiliser la même devise",
  "Buying domains is not available on this install": "L’achat de domaines n’est pas disponible sur cette installation",
  "Domain {0} is not available for registration": "Le domaine {0} n’est pas disponible à l’enregistrement",
  "Failed to initiate checkout": "Impossible de lancer le paiement",
  "Failed to publish the domain's DNS records": "Impossible de publier les enregistrements DNS du domaine",
  "Failed to renew domain": "Impossible de renouveler le domaine",
  "No price available for .{0}": "Aucun prix disponible pour .{0}",
  "No renewal price available for this TLD": "Aucun prix de renouvellement disponible pour cette extension",
  "Nothing to charge for these domains": "Rien à facturer pour ces domaines",
  "Provide at least one domain": "Indiquez au moins un domaine",
  "Renewal is only supported for Realtime Register domains": "Le renouvellement n’est possible que pour les domaines chez Realtime Register",
  "The renewal was paid, but the registrar didn't accept it. Contact support.": "Le renouvellement a été payé, mais le registraire ne l’a pas accepté. Contactez le support.",
  "This order was already sent to checkout": "Cette commande a déjà été envoyée au paiement",
  "WeldHost doesn't manage the DNS of {0}. Add the records where its DNS is managed.": "WeldHost ne gère pas le DNS de {0}. Ajoutez les enregistrements là où son DNS est géré.",
  "You can register up to {0} domains at a time": "Vous pouvez enregistrer jusqu’à {0} domaines à la fois",
  "The price has changed. Check the new total before you pay.": "Le prix a changé. Vérifiez le nouveau total avant de payer.",
  "Failed to fetch the renewal price": "Impossible de récupérer le prix de renouvellement",
  "Email on your own domain isn't included in plans for private use. Use a WeldMail address instead.": "Les e-mails sur votre propre domaine ne sont pas inclus dans les offres pour un usage privé. Utilisez plutôt une adresse WeldMail.",
};
