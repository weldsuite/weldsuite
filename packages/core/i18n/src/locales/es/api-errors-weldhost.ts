// WeldHost's domain checkout and renewal through Mollie (ADR HOST-009;
// rust/modules/host/src/domains/purchase.rs, rust/modules/core-billing/src/domains.rs)
// and WeldMail's records in a WeldHost zone (ADR MAIL-019;
// rust/modules/mail/src/routes/mail_domains/weldhost.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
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
  "Failed to price the domains": "No se pudieron calcular los precios de los dominios",
};
