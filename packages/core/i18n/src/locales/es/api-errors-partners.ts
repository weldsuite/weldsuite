// The partner portal's API error messages (rust/modules/core-onboarding/src/partner/ and
// rust/modules/core-billing/src/resale.rs), merged with the other api-errors*.ts by scripts/rust-i18n.ts.
export const apiErrors: Record<string, string> = {
  'A phone number has at most 40 characters.':
    'Un número de teléfono tiene como máximo 40 caracteres.',
  'A user costs at most {0} a month.':
    'Un usuario cuesta como máximo {0} al mes.',
  'Choose who collects the money from your customers first.':
    'Elige primero quién cobra a tus clientes.',
  'Choose who collects.':
    'Elige quién cobra.',
  'Enter a company name of at most 255 characters.':
    'Introduce un nombre de empresa de 255 caracteres como máximo.',
  'Enter a name of at most 255 characters.':
    'Introduce un nombre de 255 caracteres como máximo.',
  'Enter at least 1 user.':
    'Introduce al menos 1 usuario.',
  "Payments aren't available right now.":
    'Los pagos no están disponibles en este momento.',
  'The invitation was just sent. Try again in a minute.':
    'La invitación se acaba de enviar. Inténtalo de nuevo en un minuto.',
  'The owner has already joined.':
    'El propietario ya se ha unido.',
  'The workspace is still being made. The invitation goes out once it is ready.':
    'El espacio de trabajo aún se está creando. La invitación se enviará cuando esté listo.',
  'There is no owner to invite.':
    'No hay ningún propietario al que invitar.',
  "This isn't a valid IBAN.":
    'Este IBAN no es válido.',
  "This isn't a valid email address.":
    'Esta dirección de correo electrónico no es válida.',
  'This partner account is suspended. Contact WeldSuite.':
    'Esta cuenta de partner está suspendida. Contacta con WeldSuite.',
  "This plan can't be changed right now. Contact WeldSuite.":
    'Este plan no se puede cambiar en este momento. Contacta con WeldSuite.',
  "This plan can't be sold. Pick another one.":
    'Este plan no se puede vender. Elige otro.',
  'This plan has at most {0} users, and your customer has more.':
    'Este plan tiene como máximo {0} usuarios y tu cliente tiene más.',
  'This request already has a workspace.':
    'Esta solicitud ya tiene un espacio de trabajo.',
  "This request can't be read: {0}":
    'No se puede leer esta solicitud: {0}',
  "WeldSuite can't collect payments on this install.":
    'WeldSuite no puede cobrar pagos en esta instalación.',
  "WeldSuite collects from this customer, so you can't pause them. They can cancel in their own settings.":
    'WeldSuite cobra a este cliente, así que no puedes pausarlo. El cliente puede cancelar en sus propios ajustes.',
  'X-Partner-Id is required':
    'X-Partner-Id es obligatorio',
  'You already have customers. Ask WeldSuite to change who collects from them.':
    'Ya tienes clientes. Pide a WeldSuite que cambie quién les cobra.',
  "You don't belong to this partner.":
    'No perteneces a este partner.',
  'You just made a workspace for {0}.':
    'Acabas de crear un espacio de trabajo para {0}.',
  'Your customer adds and removes users in their own settings.':
    'Tu cliente añade y elimina usuarios en sus propios ajustes.',
  'Your customer already changed their plan from the next payment. Try again after it.':
    'Tu cliente ya ha cambiado su plan a partir del próximo pago. Inténtalo de nuevo después.',
  "Your customer cancelled their plan, so it can't be changed.":
    'Tu cliente ha cancelado su plan, así que no se puede cambiar.',
  'Your customer has a payment outstanding. Change this once it is paid.':
    'Tu cliente tiene un pago pendiente. Cambia esto cuando esté pagado.',
  "Your role in this partner doesn't allow this. Ask an owner.":
    'Tu rol en este partner no lo permite. Pídeselo a un propietario.',
  '{0} arranges this plan for you, billed by the month. Contact them to change it.':
    '{0} gestiona este plan por ti, con pago mensual. Contacta con ellos para cambiarlo.',
  '{0} costs at least {1} per user.':
    '{0} cuesta como mínimo {1} por usuario.',
  '{0} has at most {1} users.':
    '{0} tiene como máximo {1} usuarios.',
  'Add credits by the thousand, at most 10,000 at a time.':
    'Añade créditos de mil en mil, como máximo 10.000 cada vez.',
  'You added the most extra credits a partner can in 30 days. Contact WeldSuite for more.':
    'Has añadido el máximo de créditos adicionales que un partner puede añadir en 30 días. Contacta con WeldSuite para añadir más.',
  "Your next payout doesn't cover these credits yet. Add them once your customers have paid.":
    'Tu próximo pago aún no cubre estos créditos. Añádelos cuando tus clientes hayan pagado.',
  'Idempotency-Key is required':
    'Idempotency-Key es obligatorio',
};
