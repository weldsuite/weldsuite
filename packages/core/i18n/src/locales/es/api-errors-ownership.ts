// API error messages about who owns a domain or an address, and request sizes
// (rust/crates/host-domain/src/domain_fields.rs, rust/crates/kit/src/body.rs),
// merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  "A domain's name can't be changed. Add the other domain instead.":
    'El nombre de un dominio no se puede cambiar. Añade el otro dominio en su lugar.',
  "The transfer's domain name doesn't match the selected domain":
    'El nombre de dominio de la transferencia no coincide con el dominio seleccionado',
  "Your workspace doesn't receive email on {0}. Add the domain under Settings › WeldMail › Domains first.":
    'Tu espacio de trabajo no recibe correo en {0}. Añade primero el dominio en Configuración › WeldMail › Dominios.',
  'Another workspace already receives all mail for {0}':
    'Otro espacio de trabajo ya recibe todo el correo de {0}',
  'Request body too large': 'El cuerpo de la solicitud es demasiado grande',
};
