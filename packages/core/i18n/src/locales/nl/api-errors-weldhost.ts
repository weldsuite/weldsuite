// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs)
// and WeldMail's records in a WeldHost zone (ADR MAIL-019;
// rust/modules/mail/src/routes/mail_domains/weldhost.rs)
// and the check of a DNS record (rust/crates/host-domain/src/record_check.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Enter a record name such as www, or @ for the domain itself.": "Vul een recordnaam in zoals www, of @ voor het domein zelf.",
  "A records need an IPv4 address, such as 203.0.113.7.": "Een A-record heeft een IPv4-adres nodig, zoals 203.0.113.7.",
  "AAAA records need an IPv6 address, such as 2001:db8::1.": "Een AAAA-record heeft een IPv6-adres nodig, zoals 2001:db8::1.",
  "{0} records need a hostname, such as mail.example.com.": "Een {0}-record heeft een hostnaam nodig, zoals mail.example.com.",
  "SRV records need a priority, weight, port and hostname, such as 10 5 5060 sip.example.com.": "Een SRV-record heeft een prioriteit, gewicht, poort en hostnaam nodig, zoals 10 5 5060 sip.example.com.",
  "CAA records need a flag, a tag and a value, such as 0 issue letsencrypt.org.": "Een CAA-record heeft een vlag, een tag en een waarde nodig, zoals 0 issue letsencrypt.org.",
  "All domains in the cart must use the same currency": "Alle domeinen in de winkelwagen moeten dezelfde valuta hebben",
  "Buying domains is not available on this install": "Domeinen kopen is op deze installatie niet beschikbaar",
  "Domain {0} is not available for registration": "Domein {0} is niet beschikbaar voor registratie",
  "Failed to initiate checkout": "Afrekenen starten mislukt",
  "Failed to publish the domain's DNS records": "DNS-records van het domein publiceren mislukt",
  "Failed to renew domain": "Domein verlengen mislukt",
  "No price available for .{0}": "Geen prijs beschikbaar voor .{0}",
  "No renewal price available for this TLD": "Geen verlengingsprijs beschikbaar voor deze extensie",
  "Nothing to charge for these domains": "Er valt voor deze domeinen niets af te rekenen",
  "Provide at least one domain": "Geef minstens één domein op",
  "Renewal is only supported for Realtime Register domains": "Verlengen kan alleen voor domeinen bij Realtime Register",
  "The renewal was paid, but the registrar didn't accept it. Contact support.": "De verlenging is betaald, maar de registrar heeft hem niet geaccepteerd. Neem contact op met support.",
  "This order was already sent to checkout": "Deze bestelling is al naar de betaalpagina gestuurd",
  "WeldHost doesn't manage the DNS of {0}. Add the records where its DNS is managed.": "WeldHost beheert de DNS van {0} niet. Voeg de records toe waar de DNS wordt beheerd.",
  "You can register up to {0} domains at a time": "Je kunt maximaal {0} domeinen tegelijk registreren",
  "The price has changed. Check the new total before you pay.": "De prijs is gewijzigd. Controleer het nieuwe totaal voordat je betaalt.",
  "Failed to fetch the renewal price": "Verlengingsprijs ophalen mislukt",
  "Email on your own domain isn't included in plans for private use. Use a WeldMail address instead.": "E-mail op je eigen domein zit niet in de abonnementen voor privégebruik. Gebruik in plaats daarvan een WeldMail-adres.",
};
