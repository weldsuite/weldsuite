// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs)
// and WeldMail's records in a WeldHost zone (ADR MAIL-019;
// rust/modules/mail/src/routes/mail_domains/weldhost.rs)
// and the check of a DNS record (rust/crates/host-domain/src/record_check.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "Enter a record name such as www, or @ for the domain itself.": "Introduce un nombre de registro como www, o @ para el propio dominio.",
  "A records need an IPv4 address, such as 203.0.113.7.": "Un registro A necesita una dirección IPv4, como 203.0.113.7.",
  "AAAA records need an IPv6 address, such as 2001:db8::1.": "Un registro AAAA necesita una dirección IPv6, como 2001:db8::1.",
  "{0} records need a hostname, such as mail.example.com.": "Un registro {0} necesita un nombre de host, como mail.example.com.",
  "SRV records need a priority, weight, port and hostname, such as 10 5 5060 sip.example.com.": "Un registro SRV necesita prioridad, peso, puerto y nombre de host, como 10 5 5060 sip.example.com.",
  "CAA records need a flag, a tag and a value, such as 0 issue letsencrypt.org.": "Un registro CAA necesita un indicador, una etiqueta y un valor, como 0 issue letsencrypt.org.",
  "All domains in the cart must use the same currency": "Todos los dominios del carrito deben usar la misma moneda",
  "Buying domains is not available on this install": "La compra de dominios no está disponible en esta instalación",
  "Domain {0} is not available for registration": "El dominio {0} no está disponible para registrarse",
  "Failed to initiate checkout": "No se pudo iniciar el pago",
  "Failed to publish the domain's DNS records": "No se pudieron publicar los registros DNS del dominio",
  "Failed to renew domain": "No se pudo renovar el dominio",
  "No price available for .{0}": "No hay precio disponible para .{0}",
  "No renewal price available for this TLD": "No hay precio de renovación disponible para esta extensión",
  "Nothing to charge for these domains": "No hay nada que cobrar por estos dominios",
  "Provide at least one domain": "Indica al menos un dominio",
  "Renewal is only supported for Realtime Register domains": "La renovación solo está disponible para dominios de Realtime Register",
  "The renewal was paid, but the registrar didn't accept it. Contact support.": "La renovación se ha pagado, pero el registrador no la ha aceptado. Ponte en contacto con soporte.",
  "This order was already sent to checkout": "Este pedido ya se envió al pago",
  "WeldHost doesn't manage the DNS of {0}. Add the records where its DNS is managed.": "WeldHost no gestiona el DNS de {0}. Añade los registros donde se gestiona su DNS.",
  "You can register up to {0} domains at a time": "Puedes registrar hasta {0} dominios a la vez",
  "The price has changed. Check the new total before you pay.": "El precio ha cambiado. Revisa el nuevo total antes de pagar.",
  "Failed to fetch the renewal price": "No se pudo obtener el precio de renovación",
  "Email on your own domain isn't included in plans for private use. Use a WeldMail address instead.": "El correo en tu propio dominio no está incluido en los planes para uso privado. Usa una dirección de WeldMail en su lugar.",
};
